from __future__ import annotations

import hashlib
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, status

from ..auth import SessionUser, get_db_manager, hash_password, require_permiso
from ..db import DatabaseManager, map_pg_error
from ..schemas import (
    DispositivoCreate,
    DispositivoOut,
    UsuarioCreate,
    UsuarioOut,
    UsuarioUpdate,
)

router = APIRouter(tags=["usuarios"])


@router.get("/usuarios", response_model=list[UsuarioOut])
async def listar_usuarios(
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[UsuarioOut]:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT id, nombre, correo::text AS correo, rol::text AS rol,
                       activo, mfa_habilitado, ultimo_acceso
                FROM app.usuarios
                ORDER BY creado_en ASC
                """
            )
            rows = await cur.fetchall()
            return [UsuarioOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("/usuarios", response_model=UsuarioOut, status_code=status.HTTP_201_CREATED)
async def crear_usuario(
    body: UsuarioCreate,
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> UsuarioOut:
    pw_hash = hash_password(body.password)
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol, creado_por)
                VALUES (%s, %s, %s, %s::app.rol_usuario, %s)
                RETURNING id, nombre, correo::text AS correo, rol::text AS rol,
                          activo, mfa_habilitado, ultimo_acceso
                """,
                (user.organizacion_id, body.nombre.strip(), body.correo.strip(), body.rol, user.usuario_id),
            )
            row = await cur.fetchone()
            await cur.execute("SELECT app.establecer_password(%s, %s)", (row["id"], pw_hash))
            return UsuarioOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.patch("/usuarios/{usuario_id}", response_model=UsuarioOut)
async def actualizar_usuario(
    usuario_id: UUID,
    body: UsuarioUpdate,
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> UsuarioOut:
    data = body.model_dump(exclude_unset=True)
    updates: list[str] = []
    params: list[object] = []

    if "nombre" in data and data["nombre"] is not None:
        updates.append("nombre = %s")
        params.append(data["nombre"].strip())
    if "rol" in data and data["rol"] is not None:
        updates.append("rol = %s::app.rol_usuario")
        params.append(data["rol"])
    if "activo" in data and data["activo"] is not None:
        updates.append("activo = %s")
        params.append(data["activo"])

    new_pw = data.get("password")
    if not updates and not new_pw:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "sin_cambios", "mensaje": "No se enviaron campos para actualizar."},
        )

    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            if updates:
                params.append(usuario_id)
                await cur.execute(
                    f"""
                    UPDATE app.usuarios
                       SET {', '.join(updates)}
                     WHERE id = %s
                    RETURNING id, nombre, correo::text AS correo, rol::text AS rol,
                              activo, mfa_habilitado, ultimo_acceso
                    """,
                    params,
                )
            else:
                await cur.execute(
                    """
                    SELECT id, nombre, correo::text AS correo, rol::text AS rol,
                           activo, mfa_habilitado, ultimo_acceso
                    FROM app.usuarios
                    WHERE id = %s
                    """,
                    (usuario_id,),
                )
            row = await cur.fetchone()
            if row is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "Usuario no encontrado."},
                )
            if new_pw:
                await cur.execute("SELECT app.establecer_password(%s, %s)", (usuario_id, hash_password(new_pw)))
            return UsuarioOut(**row)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/dispositivos", response_model=list[DispositivoOut])
async def listar_dispositivos(
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> list[DispositivoOut]:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                SELECT d.id, d.usuario_id, u.nombre AS usuario_nombre,
                       d.nombre, d.registrado_en, d.ultimo_uso, d.revocado_en
                FROM app.dispositivos d
                JOIN app.usuarios u ON u.id = d.usuario_id
                ORDER BY d.registrado_en DESC
                """
            )
            rows = await cur.fetchall()
            return [DispositivoOut(**r) for r in rows]
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.post("/dispositivos", response_model=DispositivoOut, status_code=status.HTTP_201_CREATED)
async def registrar_dispositivo(
    body: DispositivoCreate,
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> DispositivoOut:
    huella_hash = hashlib.sha256(body.identificador_instalacion.encode("utf-8")).digest()
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                INSERT INTO app.dispositivos (usuario_id, nombre, huella_hash)
                VALUES (%s, %s, %s)
                RETURNING id, usuario_id, nombre, registrado_en, ultimo_uso, revocado_en
                """,
                (body.usuario_id, body.nombre.strip(), huella_hash),
            )
            row = await cur.fetchone()
            await cur.execute("SELECT nombre FROM app.usuarios WHERE id = %s", (body.usuario_id,))
            u = await cur.fetchone()
            return DispositivoOut(**row, usuario_nombre=u["nombre"] if u else None)
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.delete("/dispositivos/{dispositivo_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revocar_dispositivo(
    dispositivo_id: UUID,
    user: SessionUser = Depends(require_permiso("usuarios")),
    db: DatabaseManager = Depends(get_db_manager),
) -> None:
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute(
                """
                UPDATE app.dispositivos
                   SET revocado_en = coalesce(revocado_en, now())
                 WHERE id = %s
                RETURNING id
                """,
                (dispositivo_id,),
            )
            if await cur.fetchone() is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail={"codigo": "no_encontrado", "mensaje": "Dispositivo no encontrado."},
                )
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
