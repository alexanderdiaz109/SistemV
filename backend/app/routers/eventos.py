from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..auth import SessionUser, get_cipher, get_db_manager, require_permiso
from ..config import Settings, get_settings
from ..crypto import CipherService
from ..db import DatabaseManager, map_pg_error
from ..schemas import (
    AsistenciaCreate,
    AsistenciaCreateResponse,
    AsistenciaRegistradaOut,
    EventoCreate,
    EventoOut,
    EventoUpdate,
    ValorEvento,
)

router = APIRouter(prefix="/eventos", tags=["eventos"])


async def registrar_asistencia_en_cursor(
    cur: psycopg.AsyncCursor,
    *,
    evento_id: UUID,
    body: AsistenciaCreate,
    cipher: CipherService,
    settings: Settings,
) -> UUID:
    """Helper compartido entre POST /eventos/{id}/asistencias y POST /sync."""
    clave_norm = body.clave_elector
    curp_norm = body.curp
    clave_cifrada, ver = cipher.encrypt_text(clave_norm)
    curp_cifrada, _ = cipher.encrypt_text(curp_norm)
    clave_hash = cipher.blind_hash(clave_norm)
    curp_hash = cipher.blind_hash(curp_norm)
    capturado_en = body.capturado_en or datetime.now(timezone.utc)
    aviso_id = body.aviso_id or settings.aviso_privacidad_id_default

    await cur.execute(
        """
        SELECT ops.registrar_asistencia(
            %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
            %s::ops.metodo_consentimiento, %s::ops.metodo_captura,
            %s, %s, %s
        ) AS asistencia_id
        """,
        (
            evento_id,
            body.nombre.strip(),
            clave_cifrada,
            clave_hash,
            clave_norm[-4:],
            curp_cifrada,
            curp_hash,
            ver,
            body.seccion,
            body.vigencia,
            aviso_id,
            body.metodo_consentimiento,
            body.metodo_captura,
            capturado_en,
            body.op_id,
            body.dispositivo_id,
        ),
    )
    row = await cur.fetchone()
    return row["asistencia_id"]


@router.get("", response_model=list[EventoOut])
async def listar_eventos(
    desde: date | None = Query(default=None),
    hasta: date | None = Query(default=None),
    valor: ValorEvento | None = Query(default=None),
    user: SessionUser = Depends(require_permiso("eventos:capturar")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[EventoOut]:
    clauses = ["TRUE"]
    params: list[object] = []
    if desde is not None:
        clauses.append("e.fecha >= %s")
        params.append(desde)
    if hasta is not None:
        clauses.append("e.fecha <= %s")
        params.append(hasta)
    if valor is not None:
        clauses.append("e.valor = %s::ops.valor_evento")
        params.append(valor)

    sql = f"""
        SELECT e.id, e.nombre, e.tipo, e.fecha, e.hora, e.lugar,
               e.municipio_id, m.nombre AS municipio, e.seccion_id,
               e.valor::text AS valor, e.aforo,
               coalesce(v.asistentes, 0)::int AS asistentes,
               e.cancelado_en
        FROM ops.eventos e
        LEFT JOIN geo.municipios m ON m.id = e.municipio_id
        LEFT JOIN ops.v_aforo_evento v ON v.evento_id = e.id
        WHERE {' AND '.join(clauses)}
        ORDER BY e.fecha DESC, e.hora ASC
    """
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(sql, params)
            rows = await cur.fetchall()
            return [EventoOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/{evento_id}", response_model=EventoOut)
async def obtener_evento(
    evento_id: UUID,
    user: SessionUser = Depends(require_permiso("eventos:capturar")),
    db: DatabaseManager = Depends(get_db_manager),
) -> EventoOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT e.id, e.nombre, e.tipo, e.fecha, e.hora, e.lugar,
                       e.municipio_id, m.nombre AS municipio, e.seccion_id,
                       e.valor::text AS valor, e.aforo,
                       coalesce(v.asistentes, 0)::int AS asistentes,
                       e.cancelado_en
                FROM ops.eventos e
                LEFT JOIN geo.municipios m ON m.id = e.municipio_id
                LEFT JOIN ops.v_aforo_evento v ON v.evento_id = e.id
                WHERE e.id = %s
                """,
                (evento_id,),
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "El evento no existe."},
                )
            return EventoOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("", response_model=EventoOut, status_code=status.HTTP_201_CREATED)
async def crear_evento(
    body: EventoCreate,
    user: SessionUser = Depends(require_permiso("eventos:crear")),
    db: DatabaseManager = Depends(get_db_manager),
) -> EventoOut:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            municipio_id = body.municipio_id
            municipio_nombre = body.municipio.strip() if body.municipio else None
            if municipio_id is None and municipio_nombre:
                await cur.execute(
                    "SELECT id, nombre FROM geo.municipios WHERE nombre ILIKE %s LIMIT 1",
                    (municipio_nombre,),
                )
                muni_row = await cur.fetchone()
                if muni_row is not None:
                    municipio_id = muni_row["id"]
                    municipio_nombre = muni_row["nombre"]

            await cur.execute(
                """
                INSERT INTO ops.eventos (
                    organizacion_id, nombre, tipo, fecha, hora, lugar,
                    municipio_id, seccion_id, valor, aforo, creado_por
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::ops.valor_evento, %s, %s)
                RETURNING id, nombre, tipo, fecha, hora, lugar, municipio_id,
                          seccion_id, valor::text AS valor, aforo, cancelado_en
                """,
                (
                    user.organizacion_id,
                    body.nombre.strip(),
                    body.tipo,
                    body.fecha,
                    body.hora,
                    body.lugar.strip(),
                    municipio_id,
                    body.seccion_id,
                    body.valor,
                    body.aforo,
                    user.usuario_id,
                ),
            )
            row = await cur.fetchone()
            return EventoOut(**row, municipio=municipio_nombre, asistentes=0)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.patch("/{evento_id}", response_model=EventoOut)
async def actualizar_evento(
    evento_id: UUID,
    body: EventoUpdate,
    user: SessionUser = Depends(require_permiso("eventos:crear")),
    db: DatabaseManager = Depends(get_db_manager),
) -> EventoOut:
    updates: list[str] = []
    params: list[object] = []

    field_map = {
        "nombre": "nombre = %s",
        "tipo": "tipo = %s",
        "fecha": "fecha = %s",
        "hora": "hora = %s",
        "lugar": "lugar = %s",
        "municipio_id": "municipio_id = %s",
        "seccion_id": "seccion_id = %s",
        "aforo": "aforo = %s",
    }
    data = body.model_dump(exclude_unset=True)
    for key, expr in field_map.items():
        if key in data:
            updates.append(expr)
            val = data[key]
            params.append(val.strip() if isinstance(val, str) else val)
    if "valor" in data and data["valor"] is not None:
        updates.append("valor = %s::ops.valor_evento")
        params.append(data["valor"])
    if data.get("cancelar") is True:
        updates.append("cancelado_en = coalesce(cancelado_en, now())")
    elif data.get("cancelar") is False:
        updates.append("cancelado_en = NULL")

    if not updates:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "sin_cambios", "mensaje": "No se enviaron campos para actualizar."},
        )

    params.append(evento_id)
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                f"""
                UPDATE ops.eventos
                   SET {', '.join(updates)}
                 WHERE id = %s
                RETURNING id, nombre, tipo, fecha, hora, lugar, municipio_id,
                          seccion_id, valor::text AS valor, aforo, cancelado_en
                """,
                params,
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "El evento no existe."},
                )
            return EventoOut(**row, asistentes=0)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/{evento_id}/asistencias", response_model=list[AsistenciaRegistradaOut])
async def listar_asistencias_evento(
    evento_id: UUID,
    user: SessionUser = Depends(require_permiso("eventos:capturar")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[AsistenciaRegistradaOut]:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute("SELECT * FROM ops.listar_registrados_evento(%s)", (evento_id,))
            rows = await cur.fetchall()
            return [AsistenciaRegistradaOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("/{evento_id}/asistencias", response_model=AsistenciaCreateResponse, status_code=status.HTTP_201_CREATED)
async def registrar_asistencia_evento(
    evento_id: UUID,
    body: AsistenciaCreate,
    user: SessionUser = Depends(require_permiso("eventos:capturar")),
    db: DatabaseManager = Depends(get_db_manager),
    cipher: CipherService = Depends(get_cipher),
    settings: Settings = Depends(get_settings),
) -> AsistenciaCreateResponse:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            asist_id = await registrar_asistencia_en_cursor(
                cur, evento_id=evento_id, body=body, cipher=cipher, settings=settings
            )
            return AsistenciaCreateResponse(asistencia_id=asist_id)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
