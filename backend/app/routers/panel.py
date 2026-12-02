from __future__ import annotations

from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..auth import SessionUser, get_db_manager, require_permiso
from ..db import DatabaseManager, map_pg_error
from ..schemas import AlertaOut, PanelResumenOut, SerieDiaOut

router = APIRouter(tags=["panel"])


@router.get("/panel/resumen", response_model=PanelResumenOut)
async def panel_resumen(
    user: SessionUser = Depends(require_permiso("dashboard")),
    db: DatabaseManager = Depends(get_db_manager),
) -> PanelResumenOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT
                  (SELECT count(*)::int FROM ops.eventos WHERE cancelado_en IS NULL) AS total_eventos,
                  (SELECT count(*)::int FROM ops.eventos WHERE cancelado_en IS NULL AND fecha = app.hoy_local()) AS eventos_hoy,
                  (SELECT count(*)::int FROM ops.asistencias) AS total_asistencias,
                  (SELECT count(*)::int FROM ops.personas WHERE eliminada_en IS NULL) AS total_personas,
                  (SELECT count(*)::int FROM ops.alertas WHERE atendida_en IS NULL) AS alertas_pendientes
                """
            )
            row = await cur.fetchone()
            return PanelResumenOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/panel/serie", response_model=list[SerieDiaOut])
async def panel_serie(
    dias: int = Query(default=14, ge=1, le=90),
    user: SessionUser = Depends(require_permiso("dashboard")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[SerieDiaOut]:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                WITH dias AS (
                  SELECT generate_series(
                    app.hoy_local() - (%s - 1),
                    app.hoy_local(),
                    interval '1 day'
                  )::date AS fecha
                )
                SELECT d.fecha, coalesce(v.total, 0)::int AS total
                FROM dias d
                LEFT JOIN ops.v_registros_por_dia v ON v.fecha = d.fecha
                ORDER BY d.fecha ASC
                """,
                (dias,),
            )
            rows = await cur.fetchall()
            return [SerieDiaOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/alertas", response_model=list[AlertaOut])
async def listar_alertas(
    solo_pendientes: bool = Query(default=False),
    user: SessionUser = Depends(require_permiso("dashboard")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[AlertaOut]:
    where = "WHERE atendida_en IS NULL" if solo_pendientes else ""
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                f"""
                SELECT id, evento_id, persona_id, tipo::text AS tipo, nivel::text AS nivel,
                       mensaje, creada_en, atendida_en
                FROM ops.alertas
                {where}
                ORDER BY creada_en DESC
                LIMIT 200
                """
            )
            rows = await cur.fetchall()
            return [AlertaOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("/alertas/{alerta_id}/atender", response_model=AlertaOut)
async def atender_alerta(
    alerta_id: UUID,
    user: SessionUser = Depends(require_permiso("dashboard")),
    db: DatabaseManager = Depends(get_db_manager),
) -> AlertaOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                UPDATE ops.alertas
                   SET atendida_por = coalesce(atendida_por, %s),
                       atendida_en  = coalesce(atendida_en, now())
                 WHERE id = %s
                RETURNING id, evento_id, persona_id, tipo::text AS tipo, nivel::text AS nivel,
                          mensaje, creada_en, atendida_en
                """,
                (user.usuario_id, alerta_id),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "La alerta no existe."},
                )
            return AlertaOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
