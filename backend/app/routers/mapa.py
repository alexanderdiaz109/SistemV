from __future__ import annotations

from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..auth import SessionUser, get_db_manager, require_permiso
from ..db import DatabaseManager, map_pg_error
from ..schemas import SeccionResumenOut

router = APIRouter(tags=["mapa"])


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
            return [SeccionResumenOut(**r) for r in rows]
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
            return SeccionResumenOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/mapa/geojson")
async def mapa_geojson(
    capa: Literal["asistentes", "margen", "cobertura"] = Query(default="asistentes"),
    user: SessionUser = Depends(require_permiso("mapa")),
    db: DatabaseManager = Depends(get_db_manager),
) -> dict:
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
                        "historico": r["historico"],
                        "margen": r["margen"],
                        "capa": capa,
                    },
                }
                for r in rows
            ]
            return {"type": "FeatureCollection", "features": features}
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
