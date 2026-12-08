from __future__ import annotations

import pytest

from app.importar_datos import parse_resultados_csv, parse_secciones_geojson


def test_parse_secciones_geojson_normaliza_poligono_y_clave() -> None:
    fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"SECCION": "101", "MUNICIPIO": 50, "NOMBRE_MUN": "Mérida"},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[-89.62, 20.97], [-89.61, 20.97], [-89.61, 20.98], [-89.62, 20.97]]],
                },
            }
        ],
    }
    rows = parse_secciones_geojson(fc)
    assert len(rows) == 1
    assert rows[0].numero == 101
    assert rows[0].clave_inegi == "050"
    assert rows[0].municipio_nombre == "Mérida"
    assert '"MultiPolygon"' in rows[0].geometry_json


def test_parse_secciones_rechaza_seccion_fuera_de_rango() -> None:
    fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"SECCION": 99999, "MUNICIPIO": "050"},
                "geometry": {"type": "Polygon", "coordinates": [[]]},
            }
        ],
    }
    with pytest.raises(ValueError):
        parse_secciones_geojson(fc)


def test_parse_resultados_csv_valido() -> None:
    csv_txt = (
        "anio,tipo,fecha,fuente,seccion,partido_clave,partido_nombre,color_hex,votos,lista_nominal,votos_totales\n"
        "2024,ayuntamiento,2024-06-02,IEPAC,101,A,Partido A,#2563EB,450,1200,900\n"
        "2024,ayuntamiento,2024-06-02,IEPAC,101,B,Partido B,#EA580C,410,1200,900\n"
    )
    rows = parse_resultados_csv(csv_txt)
    assert len(rows) == 2
    assert rows[0].votos == 450
    assert rows[0].lista_nominal == 1200
    assert rows[1].partido_clave == "B"
