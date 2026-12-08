"""Importador CLI de cartografía INE (GeoJSON) y resultados electorales IEPAC/INE (CSV).

Uso:
  python -m app.importar_datos --workspace ambas --secciones ruta_secciones.geojson
  python -m app.importar_datos --workspace ambas --resultados ruta_resultados.csv
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from .config import get_settings


@dataclass(frozen=True)
class SeccionGeoRecord:
    numero: int
    clave_inegi: str
    municipio_nombre: str
    geometry_json: str


@dataclass(frozen=True)
class ResultadoCsvRecord:
    anio: int
    tipo: str
    fecha: str | None
    fuente: str | None
    seccion: int
    partido_clave: str
    partido_nombre: str
    color_hex: str | None
    votos: int
    lista_nominal: int | None
    votos_totales: int | None


def _pick_prop(props: dict[str, Any], candidates: tuple[str, ...]) -> Any:
    lower_map = {k.lower(): v for k, v in props.items()}
    for key in candidates:
        if key in props and props[key] not in (None, ""):
            return props[key]
        lk = key.lower()
        if lk in lower_map and lower_map[lk] not in (None, ""):
            return lower_map[lk]
    return None


def _normalize_multipolygon(geom: dict[str, Any]) -> dict[str, Any]:
    gtype = geom.get("type")
    coords = geom.get("coordinates")
    if gtype == "MultiPolygon":
        return {"type": "MultiPolygon", "coordinates": coords}
    if gtype == "Polygon":
        return {"type": "MultiPolygon", "coordinates": [coords]}
    raise ValueError(f"Geometría no soportada para sección electoral: {gtype!r}")


def parse_secciones_geojson(
    geojson_obj: dict[str, Any],
    *,
    prop_numero: str = "SECCION",
    prop_muni_clave: str = "MUNICIPIO",
    prop_muni_nombre: str = "NOMBRE_MUN",
) -> list[SeccionGeoRecord]:
    if geojson_obj.get("type") != "FeatureCollection":
        raise ValueError("El archivo GeoJSON debe ser un FeatureCollection.")

    records: list[SeccionGeoRecord] = []
    for idx, feat in enumerate(geojson_obj.get("features", [])):
        props = feat.get("properties") or {}
        geom = feat.get("geometry")
        if not geom:
            raise ValueError(f"Feature #{idx} sin geometría.")

        raw_num = _pick_prop(props, (prop_numero, "SECCION", "seccion", "numero", "SEC"))
        if raw_num is None:
            raise ValueError(f"Feature #{idx} sin número de sección.")
        numero = int(raw_num)
        if not (1 <= numero <= 9999):
            raise ValueError(f"Número de sección fuera de rango (1-9999): {numero}")

        raw_clave = _pick_prop(props, (prop_muni_clave, "MUNICIPIO", "clave_inegi", "CVE_MUN", "muni"))
        if raw_clave is None:
            raise ValueError(f"Sección {numero} sin clave de municipio.")
        clave_inegi = str(int(raw_clave)).zfill(3) if str(raw_clave).isdigit() else str(raw_clave).strip()[:3].zfill(3)

        raw_muni = _pick_prop(props, (prop_muni_nombre, "NOMBRE_MUN", "municipio", "NOM_MUN", "nombre_municipio"))
        municipio_nombre = str(raw_muni).strip() if raw_muni is not None else f"Municipio {clave_inegi}"

        norm_geom = _normalize_multipolygon(geom)
        records.append(
            SeccionGeoRecord(
                numero=numero,
                clave_inegi=clave_inegi,
                municipio_nombre=municipio_nombre,
                geometry_json=json.dumps(norm_geom, separators=(",", ":")),
            )
        )
    return records


def parse_resultados_csv(csv_text: str) -> list[ResultadoCsvRecord]:
    reader = csv.DictReader(io.StringIO(csv_text.lstrip("\ufeff")))
    required = {"anio", "tipo", "seccion", "partido_clave", "votos"}
    if not reader.fieldnames or not required.issubset({f.strip() for f in reader.fieldnames}):
        raise ValueError(f"El CSV debe incluir las columnas mínimas: {sorted(required)}")

    records: list[ResultadoCsvRecord] = []
    for row in reader:
        anio = int(row["anio"])
        seccion = int(row["seccion"])
        votos = int(row["votos"])
        if votos < 0:
            raise ValueError(f"Votos negativos en sección {seccion}.")
        clave = row["partido_clave"].strip()
        nombre = (row.get("partido_nombre") or f"Partido {clave}").strip()
        color = (row.get("color_hex") or "").strip() or None
        fecha = (row.get("fecha") or "").strip() or None
        fuente = (row.get("fuente") or "").strip() or None
        ln_raw = (row.get("lista_nominal") or "").strip()
        vt_raw = (row.get("votos_totales") or "").strip()
        records.append(
            ResultadoCsvRecord(
                anio=anio,
                tipo=row["tipo"].strip(),
                fecha=fecha,
                fuente=fuente,
                seccion=seccion,
                partido_clave=clave,
                partido_nombre=nombre,
                color_hex=color,
                votos=votos,
                lista_nominal=int(ln_raw) if ln_raw else None,
                votos_totales=int(vt_raw) if vt_raw else None,
            )
        )
    return records


def importar_secciones_en_conn(conn: psycopg.Connection, records: list[SeccionGeoRecord]) -> int:
    with conn.transaction():
        with conn.cursor() as cur:
            for r in records:
                cur.execute(
                    """
                    INSERT INTO geo.municipios (clave_inegi, nombre)
                    VALUES (%s, %s)
                    ON CONFLICT (clave_inegi) DO UPDATE SET nombre = EXCLUDED.nombre
                    RETURNING id
                    """,
                    (r.clave_inegi, r.municipio_nombre),
                )
                muni_id = cur.fetchone()[0]
                cur.execute(
                    """
                    INSERT INTO geo.secciones (numero, municipio_id, geom)
                    VALUES (%s, %s, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)))
                    ON CONFLICT (numero) DO UPDATE
                      SET municipio_id = EXCLUDED.municipio_id,
                          geom = EXCLUDED.geom
                    """,
                    (r.numero, muni_id, r.geometry_json),
                )
    return len(records)


def importar_resultados_en_conn(conn: psycopg.Connection, records: list[ResultadoCsvRecord]) -> int:
    if not records:
        return 0
    with conn.transaction():
        with conn.cursor() as cur:
            elecciones_cache: dict[tuple[int, str], int] = {}
            partidos_cache: dict[str, int] = {}
            secciones_cache: dict[int, int] = {}
            participacion_vista: set[tuple[int, int]] = set()

            for r in records:
                ekey = (r.anio, r.tipo)
                if ekey not in elecciones_cache:
                    cur.execute(
                        """
                        INSERT INTO electoral.elecciones (anio, tipo, fecha, fuente)
                        VALUES (%s, %s::electoral.tipo_eleccion, %s, %s)
                        ON CONFLICT (anio, tipo) DO UPDATE
                          SET fecha = coalesce(EXCLUDED.fecha, electoral.elecciones.fecha),
                              fuente = coalesce(EXCLUDED.fuente, electoral.elecciones.fuente)
                        RETURNING id
                        """,
                        (r.anio, r.tipo, r.fecha, r.fuente),
                    )
                    elecciones_cache[ekey] = cur.fetchone()[0]

                if r.partido_clave not in partidos_cache:
                    cur.execute(
                        """
                        INSERT INTO catalogo.partidos (clave, nombre, color_hex)
                        VALUES (%s, %s, %s)
                        ON CONFLICT (clave) DO UPDATE
                          SET nombre = EXCLUDED.nombre,
                              color_hex = coalesce(EXCLUDED.color_hex, catalogo.partidos.color_hex)
                        RETURNING id
                        """,
                        (r.partido_clave, r.partido_nombre, r.color_hex),
                    )
                    partidos_cache[r.partido_clave] = cur.fetchone()[0]

                if r.seccion not in secciones_cache:
                    cur.execute("SELECT id FROM geo.secciones WHERE numero = %s", (r.seccion,))
                    sec_row = cur.fetchone()
                    if sec_row is None:
                        raise ValueError(f"La sección {r.seccion} no existe en geo.secciones; impórtala primero.")
                    secciones_cache[r.seccion] = sec_row[0]

                eleccion_id = elecciones_cache[ekey]
                partido_id = partidos_cache[r.partido_clave]
                seccion_id = secciones_cache[r.seccion]

                cur.execute(
                    """
                    INSERT INTO electoral.resultados_seccion (eleccion_id, seccion_id, partido_id, votos)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (eleccion_id, seccion_id, partido_id) DO UPDATE
                      SET votos = EXCLUDED.votos
                    """,
                    (eleccion_id, seccion_id, partido_id, r.votos),
                )

                if (r.lista_nominal is not None or r.votos_totales is not None) and (eleccion_id, seccion_id) not in participacion_vista:
                    cur.execute(
                        """
                        INSERT INTO electoral.participacion_seccion (eleccion_id, seccion_id, lista_nominal, votos_totales)
                        VALUES (%s, %s, %s, %s)
                        ON CONFLICT (eleccion_id, seccion_id) DO UPDATE
                          SET lista_nominal = coalesce(EXCLUDED.lista_nominal, electoral.participacion_seccion.lista_nominal),
                              votos_totales = coalesce(EXCLUDED.votos_totales, electoral.participacion_seccion.votos_totales)
                        """,
                        (eleccion_id, seccion_id, r.lista_nominal, r.votos_totales),
                    )
                    participacion_vista.add((eleccion_id, seccion_id))

            cur.execute("REFRESH MATERIALIZED VIEW electoral.mv_ganador_seccion")
    return len(records)


def _target_urls(args: argparse.Namespace) -> list[tuple[str, str]]:
    settings = get_settings()
    campana = args.campana_url or os.getenv("MIGRATION_CAMPANA_URL") or settings.db_campana_url
    gobierno = args.gobierno_url or os.getenv("MIGRATION_GOBIERNO_URL") or settings.db_gobierno_url
    if args.workspace == "campana":
        return [("campana", campana)]
    if args.workspace == "gobierno":
        return [("gobierno", gobierno)]
    return [("campana", campana), ("gobierno", gobierno)]


def main() -> None:
    parser = argparse.ArgumentParser(description="Importador de secciones INE (GeoJSON) y resultados electorales (CSV).")
    parser.add_argument("--workspace", choices=("campana", "gobierno", "ambas"), default="ambas")
    parser.add_argument("--secciones", type=Path, help="Ruta a archivo GeoJSON con polígonos de secciones.")
    parser.add_argument("--resultados", type=Path, help="Ruta a archivo CSV con resultados electorales.")
    parser.add_argument("--prop-numero", default="SECCION")
    parser.add_argument("--prop-muni-clave", default="MUNICIPIO")
    parser.add_argument("--prop-muni-nombre", default="NOMBRE_MUN")
    parser.add_argument("--campana-url", default=None)
    parser.add_argument("--gobierno-url", default=None)
    args = parser.parse_args()

    if not args.secciones and not args.resultados:
        parser.error("Debes especificar al menos --secciones o --resultados.")

    sec_records: list[SeccionGeoRecord] = []
    if args.secciones:
        obj = json.loads(args.secciones.read_text(encoding="utf-8"))
        sec_records = parse_secciones_geojson(
            obj,
            prop_numero=args.prop_numero,
            prop_muni_clave=args.prop_muni_clave,
            prop_muni_nombre=args.prop_muni_nombre,
        )

    res_records: list[ResultadoCsvRecord] = []
    if args.resultados:
        res_records = parse_resultados_csv(args.resultados.read_text(encoding="utf-8"))

    for ws, url in _target_urls(args):
        with psycopg.connect(url) as conn:
            if sec_records:
                n_sec = importar_secciones_en_conn(conn, sec_records)
                print(f"[{ws}] Importadas {n_sec} secciones.")
            if res_records:
                n_res = importar_resultados_en_conn(conn, res_records)
                print(f"[{ws}] Importados {n_res} registros electorales y refrescada mv_ganador_seccion.")


if __name__ == "__main__":
    main()
