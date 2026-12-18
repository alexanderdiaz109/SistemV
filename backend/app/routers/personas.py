from __future__ import annotations

from uuid import UUID

import psycopg
from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from ..auth import SessionUser, get_db_manager, require_permiso
from ..db import DatabaseManager, map_pg_error
from ..schemas import (
    CancelacionArcoRequest,
    EtiquetaAfinidad,
    EtiquetaUpdate,
    PersonaDetalleOut,
    PersonaResumenOut,
)

router = APIRouter(prefix="/personas", tags=["personas"])


def _sin_politica(user: SessionUser, row: dict) -> dict:
    """En Gobierno no se expone afinidad ni partido de nadie, aunque hubiera datos guardados."""
    if not user.es_gobierno:
        return row
    return {**row, "etiqueta": "sin_etiqueta", "partido_afin": None, "afinidad": 0}


@router.get("", response_model=list[PersonaResumenOut])
async def listar_personas(
    q: str | None = Query(default=None, max_length=120),
    seccion: int | None = Query(default=None, ge=1, le=9999),
    etiqueta: EtiquetaAfinidad | str | None = Query(default=None),
    user: SessionUser = Depends(require_permiso("personas")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[PersonaResumenOut]:
    clauses = ["p.eliminada_en IS NULL"]
    params: list[object] = []

    if q:
        clauses.append("p.nombre_completo ILIKE %s")
        params.append(f"%{q.strip()}%")
    if seccion is not None:
        clauses.append("s.numero = %s")
        params.append(seccion)
    # En Gobierno no hay etiquetas de afinidad: el filtro se ignora.
    if user.es_gobierno:
        pass
    elif etiqueta == "sin_etiqueta":
        clauses.append("et.id IS NULL")
    elif etiqueta is not None:
        clauses.append("et.etiqueta = %s::ops.etiqueta_afinidad")
        params.append(etiqueta)

    sql = f"""
        SELECT p.id,
               p.nombre_completo AS nombre,
               p.clave_elector_ult4 AS clave_ult4,
               m.nombre AS municipio,
               s.numero AS seccion,
               coalesce(et.etiqueta::text, 'sin_etiqueta') AS etiqueta,
               pt.clave AS partido_afin,
               coalesce(af.eventos_asistidos, 0)::int AS eventos_asistidos,
               coalesce(af.afinidad, 0)::int AS afinidad
        FROM ops.personas p
        JOIN geo.secciones s ON s.id = p.seccion_id
        JOIN geo.municipios m ON m.id = s.municipio_id
        LEFT JOIN ops.etiquetas_persona et ON et.persona_id = p.id AND et.retirada_en IS NULL
        LEFT JOIN catalogo.partidos pt ON pt.id = et.partido_id
        LEFT JOIN ops.v_afinidad_persona af ON af.persona_id = p.id
        WHERE {' AND '.join(clauses)}
        ORDER BY coalesce(af.afinidad, 0) DESC, p.nombre_completo ASC
        LIMIT 500
    """
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(sql, params)
            rows = await cur.fetchall()
            return [PersonaResumenOut(**_sin_politica(user, r)) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/{persona_id}", response_model=PersonaDetalleOut)
async def obtener_persona(
    persona_id: UUID,
    user: SessionUser = Depends(require_permiso("personas")),
    db: DatabaseManager = Depends(get_db_manager),
) -> PersonaDetalleOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT p.id,
                       p.nombre_completo AS nombre,
                       p.clave_elector_ult4 AS clave_ult4,
                       m.nombre AS municipio,
                       s.numero AS seccion,
                       p.vigencia_anio,
                       coalesce(et.etiqueta::text, 'sin_etiqueta') AS etiqueta,
                       pt.clave AS partido_afin,
                       coalesce(af.eventos_asistidos, 0)::int AS eventos_asistidos,
                       coalesce(af.afinidad, 0)::int AS afinidad
                FROM ops.personas p
                JOIN geo.secciones s ON s.id = p.seccion_id
                JOIN geo.municipios m ON m.id = s.municipio_id
                LEFT JOIN ops.etiquetas_persona et ON et.persona_id = p.id AND et.retirada_en IS NULL
                LEFT JOIN catalogo.partidos pt ON pt.id = et.partido_id
                LEFT JOIN ops.v_afinidad_persona af ON af.persona_id = p.id
                WHERE p.id = %s AND p.eliminada_en IS NULL
                """,
                (persona_id,),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "La persona no existe."},
                )
            await cur.execute(
                """
                SELECT e.id, e.nombre, e.fecha, e.valor::text AS valor
                FROM ops.asistencias a
                JOIN ops.eventos e ON e.id = a.evento_id
                WHERE a.persona_id = %s
                ORDER BY e.fecha DESC, a.capturado_en DESC
                """,
                (persona_id,),
            )
            ev_rows = await cur.fetchall()
            asistencias = [r["id"] for r in ev_rows]
            return PersonaDetalleOut(**_sin_politica(user, row), asistencias=asistencias, eventos=ev_rows)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.put("/{persona_id}/etiqueta", status_code=status.HTTP_204_NO_CONTENT)
async def etiquetar_persona(
    persona_id: UUID,
    body: EtiquetaUpdate,
    user: SessionUser = Depends(require_permiso("etiquetar")),
    db: DatabaseManager = Depends(get_db_manager),
) -> None:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                "SELECT 1 FROM ops.personas WHERE id = %s AND eliminada_en IS NULL",
                (persona_id,),
            )
            if await cur.fetchone() is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "La persona no existe."},
                )

            partido_id: int | None = None
            if body.partido_clave:
                await cur.execute("SELECT id FROM catalogo.partidos WHERE clave = %s", (body.partido_clave.strip(),))
                pt = await cur.fetchone()
                if pt is None:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail={"codigo": "partido_invalido", "mensaje": f"Partido '{body.partido_clave}' no encontrado."},
                    )
                partido_id = pt["id"]

            await cur.execute(
                "UPDATE ops.etiquetas_persona SET retirada_en = now() WHERE persona_id = %s AND retirada_en IS NULL",
                (persona_id,),
            )
            await cur.execute(
                """
                INSERT INTO ops.etiquetas_persona (
                    organizacion_id, persona_id, etiqueta, partido_id, base_legal, nota, asignada_por
                )
                VALUES (%s, %s, %s::ops.etiqueta_afinidad, %s, %s, %s, %s)
                """,
                (
                    user.organizacion_id,
                    persona_id,
                    body.etiqueta,
                    partido_id,
                    body.base_legal.strip(),
                    body.nota.strip() if body.nota else None,
                    user.usuario_id,
                ),
            )
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.delete("/{persona_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancelar_persona(
    persona_id: UUID,
    body: CancelacionArcoRequest = Body(...),
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> None:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute("SELECT ops.cancelar_persona(%s, %s)", (persona_id, body.motivo.strip()))
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
