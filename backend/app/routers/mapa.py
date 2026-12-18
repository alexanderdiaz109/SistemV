from __future__ import annotations

from typing import Literal

import psycopg
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from ..auth import SessionUser, get_current_user, get_db_manager, require_permiso
from ..db import DatabaseManager, map_pg_error
from ..schemas import SeccionResumenOut, VisitaSeccionCreate, VisitaSeccionOut

router = APIRouter(tags=["mapa"])


def _sin_electoral(user: SessionUser, row: dict) -> dict:
    """En Gobierno no se exponen resultados electorales (ganador histórico ni margen)."""
    if not user.es_gobierno:
        return row
    return {**row, "historico": None, "margen": None}


@router.get("/catalogo/secciones", response_model=list[int])
async def numeros_de_seccion(
    user: SessionUser = Depends(get_current_user),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[int]:
    """Solo los números de sección del catálogo (público). La captura los usa para validar lo que lee
    de la credencial, así que basta con tener sesión: los capturistas no tienen permiso de mapa."""
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute("SELECT numero FROM geo.secciones ORDER BY numero")
            return [r["numero"] for r in await cur.fetchall()]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/secciones", response_model=list[SeccionResumenOut])
async def listar_secciones(
    user: SessionUser = Depends(require_permiso("mapa")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[SeccionResumenOut]:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT r.numero,
                       m.nombre AS municipio,
                       ST_Y(s.centroide) AS lat,
                       ST_X(s.centroide) AS lng,
                       r.asistentes,
                       r.visitada,
                       pt.clave AS historico,
                       r.margen_pts::float AS margen
                FROM ops.v_seccion_resumen r
                JOIN geo.secciones s ON s.id = r.seccion_id
                JOIN geo.municipios m ON m.id = r.municipio_id
                LEFT JOIN catalogo.partidos pt ON pt.id = r.ganador_id
                ORDER BY r.numero ASC
                """
            )
            rows = await cur.fetchall()
            return [SeccionResumenOut(**_sin_electoral(user, r)) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/secciones/{numero}", response_model=SeccionResumenOut)
async def obtener_seccion(
    numero: int,
    user: SessionUser = Depends(require_permiso("mapa")),
    db: DatabaseManager = Depends(get_db_manager),
) -> SeccionResumenOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT r.numero,
                       m.nombre AS municipio,
                       ST_Y(s.centroide) AS lat,
                       ST_X(s.centroide) AS lng,
                       r.asistentes,
                       r.visitada,
                       pt.clave AS historico,
                       r.margen_pts::float AS margen
                FROM ops.v_seccion_resumen r
                JOIN geo.secciones s ON s.id = r.seccion_id
                JOIN geo.municipios m ON m.id = r.municipio_id
                LEFT JOIN catalogo.partidos pt ON pt.id = r.ganador_id
                WHERE r.numero = %s
                """,
                (numero,),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": f"La sección {numero} no existe."},
                )
            return SeccionResumenOut(**_sin_electoral(user, row))
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/mapa/geojson")
async def mapa_geojson(
    capa: Literal["asistentes", "margen", "cobertura"] = Query(default="asistentes"),
    user: SessionUser = Depends(require_permiso("mapa")),
    db: DatabaseManager = Depends(get_db_manager),
) -> dict:
    if user.es_gobierno and capa == "margen":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"codigo": "no_disponible", "mensaje": "Los resultados electorales no están disponibles en el espacio Gobierno."},
        )
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT r.numero,
                       m.nombre AS municipio,
                       r.asistentes,
                       r.visitada,
                       pt.clave AS historico,
                       r.margen_pts::float AS margen,
                       ST_AsGeoJSON(coalesce(s.geom, s.centroide))::json AS geometry
                FROM ops.v_seccion_resumen r
                JOIN geo.secciones s ON s.id = r.seccion_id
                JOIN geo.municipios m ON m.id = r.municipio_id
                LEFT JOIN catalogo.partidos pt ON pt.id = r.ganador_id
                WHERE coalesce(s.geom, s.centroide) IS NOT NULL
                ORDER BY r.numero ASC
                """
            )
            rows = await cur.fetchall()
            features = [
                {
                    "type": "Feature",
                    "geometry": r["geometry"],
                    "properties": {
                        "numero": r["numero"],
                        "municipio": r["municipio"],
                        "asistentes": r["asistentes"],
                        "visitada": r["visitada"],
                        "historico": None if user.es_gobierno else r["historico"],
                        "margen": None if user.es_gobierno else r["margen"],
                        "capa": capa,
                    },
                }
                for r in rows
            ]
            return {"type": "FeatureCollection", "features": features}
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("/secciones/{numero}/visita", response_model=VisitaSeccionOut, status_code=status.HTTP_201_CREATED)
async def registrar_visita_seccion(
    numero: int,
    body: VisitaSeccionCreate = Body(default_factory=VisitaSeccionCreate),
    user: SessionUser = Depends(require_permiso("eventos:crear")),
    db: DatabaseManager = Depends(get_db_manager),
) -> VisitaSeccionOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute("SELECT id FROM geo.secciones WHERE numero = %s", (numero,))
            sec = await cur.fetchone()
            if sec is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": f"La sección {numero} no existe."},
                )
            await cur.execute(
                """
                INSERT INTO ops.visitas_seccion (organizacion_id, seccion_id, fecha, fuente, registrada_por)
                VALUES (%s, %s, coalesce(%s, app.hoy_local()), %s, %s)
                ON CONFLICT (organizacion_id, seccion_id, fecha)
                  DO UPDATE SET fuente = EXCLUDED.fuente, registrada_por = EXCLUDED.registrada_por
                RETURNING id, fecha, fuente
                """,
                (user.organizacion_id, sec["id"], body.fecha, body.fuente, user.usuario_id),
            )
            row = await cur.fetchone()
            return VisitaSeccionOut(id=row["id"], seccion=numero, fecha=row["fecha"], fuente=row["fuente"])
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
