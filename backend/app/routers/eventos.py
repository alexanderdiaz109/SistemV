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

_EVENTO_SELECT = """
    SELECT e.id, e.nombre, e.tipo, e.fecha, e.hora, e.lugar,
           e.municipio_id, m.nombre AS municipio, e.seccion_id,
           s.numero AS seccion, e.valor::text AS valor, e.aforo,
           coalesce(v.asistentes, 0)::int AS asistentes,
           e.cancelado_en
    FROM ops.eventos e
    LEFT JOIN geo.municipios m ON m.id = e.municipio_id
    LEFT JOIN geo.secciones s ON s.id = e.seccion_id
    LEFT JOIN ops.v_aforo_evento v ON v.evento_id = e.id
"""


async def _resolver_ubicacion(
    cur: psycopg.AsyncCursor,
    *,
    municipio_id: int | None,
    municipio: str | None,
    seccion_id: int | None,
    seccion: int | None,
) -> tuple[int | None, int | None]:
    """Resuelve seccion_id y municipio_id a partir de número de sección o nombre de municipio."""
    resolved_sec = seccion_id
    resolved_muni = municipio_id

    if resolved_sec is None and seccion is not None:
        await cur.execute(
            "SELECT id, municipio_id FROM geo.secciones WHERE numero = %s LIMIT 1",
            (seccion,),
        )
        sec_row = await cur.fetchone()
        if sec_row is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"codigo": "seccion_invalida", "mensaje": f"La sección {seccion} no existe en el catálogo."},
            )
        resolved_sec = sec_row["id"]
        if resolved_muni is None:
            resolved_muni = sec_row["municipio_id"]

    if resolved_muni is None and municipio:
        await cur.execute(
            "SELECT id FROM geo.municipios WHERE nombre ILIKE %s LIMIT 1",
            (municipio.strip(),),
        )
        muni_row = await cur.fetchone()
        if muni_row is not None:
            resolved_muni = muni_row["id"]

    return resolved_muni, resolved_sec


async def _registrar_visita_evento(cur: psycopg.AsyncCursor, evento_id: UUID, usuario_id: str) -> None:
    """Registra la visita a la sección del evento en ops.visitas_seccion si ya es el día del evento."""
    await cur.execute(
        """
        INSERT INTO ops.visitas_seccion (organizacion_id, seccion_id, fecha, evento_id, fuente, registrada_por)
        SELECT organizacion_id, seccion_id, fecha, id, 'evento', %s
        FROM ops.eventos
        WHERE id = %s
          AND seccion_id IS NOT NULL
          AND cancelado_en IS NULL
          AND fecha <= app.hoy_local()
        ON CONFLICT (organizacion_id, seccion_id, fecha) DO NOTHING
        """,
        (usuario_id, evento_id),
    )


async def _aviso_vigente(cur: psycopg.AsyncCursor) -> int:
    """El aviso de privacidad vigente hoy (el más reciente). Sin aviso no se puede registrar a nadie."""
    await cur.execute(
        """
        SELECT id FROM app.avisos_privacidad
        WHERE vigente_desde <= current_date AND (vigente_hasta IS NULL OR vigente_hasta >= current_date)
        ORDER BY vigente_desde DESC, id DESC
        LIMIT 1
        """
    )
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "codigo": "sin_aviso_privacidad",
                "mensaje": "No hay un aviso de privacidad vigente registrado, así que no se puede registrar a nadie. "
                "El administrador debe darlo de alta (scripts/admin_tools.py registrar-aviso).",
            },
        )
    return row["id"]


# Alerta única 'aforo_cercano' por evento.
# - En psycopg cada "%s" del texto es un parámetro (también dentro de comentarios SQL), así que los % de
#   format() van escapados: "%%s" llega como %s y "%%%%" como %% (un % literal en format()).
SQL_ALERTA_AFORO = """
    INSERT INTO ops.alertas (organizacion_id, evento_id, tipo, nivel, mensaje)
    SELECT e.organizacion_id,
           e.id,
           'aforo_cercano'::ops.tipo_alerta,
           'info'::ops.nivel_alerta,
           format('%%s ya alcanzó el %%s%%%% de su aforo (%%s de %%s).', e.nombre, round(v.pct_aforo), v.asistentes, v.aforo)
    FROM ops.eventos e
    JOIN ops.v_aforo_evento v ON v.evento_id = e.id
    LEFT JOIN app.parametros p ON p.organizacion_id = e.organizacion_id AND p.clave = 'alerta_aforo_pct'
    WHERE e.id = %s
      AND v.pct_aforo >= coalesce(p.valor, 80)
      AND NOT EXISTS (
        SELECT 1 FROM ops.alertas a
        WHERE a.evento_id = e.id AND a.tipo = 'aforo_cercano'
      )
"""


async def _verificar_alerta_aforo(cur: psycopg.AsyncCursor, evento_id: UUID) -> None:
    """Genera una alerta única 'aforo_cercano' cuando un evento alcanza el % configurado."""
    await cur.execute(SQL_ALERTA_AFORO, (evento_id,))


async def _fetch_evento_out(cur: psycopg.AsyncCursor, evento_id: UUID) -> EventoOut | None:
    await cur.execute(f"{_EVENTO_SELECT} WHERE e.id = %s", (evento_id,))
    row = await cur.fetchone()
    return EventoOut(**row) if row is not None else None


async def registrar_asistencia_en_cursor(
    cur: psycopg.AsyncCursor,
    *,
    evento_id: UUID,
    body: AsistenciaCreate,
    cipher: CipherService,
    settings: Settings,
    usuario_id: str | None = None,
) -> UUID:
    """Helper compartido entre POST /eventos/{id}/asistencias y POST /sync."""
    clave_norm = body.clave_elector
    curp_norm = body.curp
    clave_cifrada, ver = cipher.encrypt_text(clave_norm)
    curp_cifrada, _ = cipher.encrypt_text(curp_norm)
    clave_hash = cipher.blind_hash(clave_norm)
    curp_hash = cipher.blind_hash(curp_norm)
    capturado_en = body.capturado_en or datetime.now(timezone.utc)
    aviso_id = body.aviso_id or await _aviso_vigente(cur)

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
    if usuario_id is not None:
        await _registrar_visita_evento(cur, evento_id, usuario_id)
    await _verificar_alerta_aforo(cur, evento_id)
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

    sql = f"{_EVENTO_SELECT} WHERE {' AND '.join(clauses)} ORDER BY e.fecha DESC, e.hora ASC"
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
            evento = await _fetch_evento_out(cur, evento_id)
            if evento is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "El evento no existe."},
                )
            return evento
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
            municipio_id, seccion_id = await _resolver_ubicacion(
                cur,
                municipio_id=body.municipio_id,
                municipio=body.municipio,
                seccion_id=body.seccion_id,
                seccion=body.seccion,
            )
            await cur.execute(
                """
                INSERT INTO ops.eventos (
                    organizacion_id, nombre, tipo, fecha, hora, lugar,
                    municipio_id, seccion_id, valor, aforo, creado_por
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::ops.valor_evento, %s, %s)
                RETURNING id
                """,
                (
                    user.organizacion_id,
                    body.nombre.strip(),
                    body.tipo,
                    body.fecha,
                    body.hora,
                    body.lugar.strip(),
                    municipio_id,
                    seccion_id,
                    body.valor,
                    body.aforo,
                    user.usuario_id,
                ),
            )
            inserted = await cur.fetchone()
            await _registrar_visita_evento(cur, inserted["id"], user.usuario_id)
            evento = await _fetch_evento_out(cur, inserted["id"])
            assert evento is not None
            return evento
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.patch("/{evento_id}", response_model=EventoOut)
async def actualizar_evento(
    evento_id: UUID,
    body: EventoUpdate,
    user: SessionUser = Depends(require_permiso("eventos:crear")),
    db: DatabaseManager = Depends(get_db_manager),
) -> EventoOut:
    data = body.model_dump(exclude_unset=True)
    updates: list[str] = []
    params: list[object] = []

    field_map = {
        "nombre": "nombre = %s",
        "tipo": "tipo = %s",
        "fecha": "fecha = %s",
        "hora": "hora = %s",
        "lugar": "lugar = %s",
        "aforo": "aforo = %s",
    }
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

    wants_location = any(k in data for k in ("municipio_id", "municipio", "seccion_id", "seccion"))
    if not updates and not wants_location:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "sin_cambios", "mensaje": "No se enviaron campos para actualizar."},
        )

    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            if wants_location:
                muni_id, sec_id = await _resolver_ubicacion(
                    cur,
                    municipio_id=data.get("municipio_id"),
                    municipio=data.get("municipio"),
                    seccion_id=data.get("seccion_id"),
                    seccion=data.get("seccion"),
                )
                if "municipio_id" in data or "municipio" in data or sec_id is not None:
                    if muni_id is not None or "municipio_id" in data:
                        updates.append("municipio_id = %s")
                        params.append(muni_id)
                if "seccion_id" in data or "seccion" in data:
                    updates.append("seccion_id = %s")
                    params.append(sec_id)

            if not updates:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail={"codigo": "sin_cambios", "mensaje": "No se encontraron cambios válidos para actualizar."},
                )

            params.append(evento_id)
            await cur.execute(
                f"UPDATE ops.eventos SET {', '.join(updates)} WHERE id = %s RETURNING id",
                params,
            )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "El evento no existe."},
                )
            await _registrar_visita_evento(cur, evento_id, user.usuario_id)
            evento = await _fetch_evento_out(cur, evento_id)
            assert evento is not None
            return evento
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
                cur, evento_id=evento_id, body=body, cipher=cipher, settings=settings, usuario_id=user.usuario_id
            )
            return AsistenciaCreateResponse(asistencia_id=asist_id)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
