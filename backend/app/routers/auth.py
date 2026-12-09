from __future__ import annotations

from datetime import datetime, timedelta, timezone

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..auth import (
    SessionUser,
    create_access_token,
    create_refresh_token,
    get_current_user,
    get_db_manager,
    hash_password,
    verify_password,
)
from ..config import Settings, get_settings
from ..crypto import hash_refresh_token
from ..db import DatabaseManager, map_pg_error
from ..schemas import CambiarPasswordRequest, LoginRequest, LogoutRequest, RefreshRequest, TokenResponse, YoResponse

router = APIRouter(tags=["auth"])

# Hash de relleno: se verifica cuando el correo no existe, para que responder tarde lo mismo
# y no revelar qué correos están registrados.
_HASH_RELLENO = hash_password("relleno-para-igualar-tiempos")


def _ip_cliente(request: Request, settings: Settings) -> str:
    if settings.trust_proxy_headers:
        xff = request.headers.get("x-forwarded-for")
        if xff:
            return xff.split(",")[0].strip()
    return request.client.host if request.client else "desconocida"


@router.post("/auth/login", response_model=TokenResponse)
async def login(
    body: LoginRequest,
    request: Request,
    db: DatabaseManager = Depends(get_db_manager),
    settings: Settings = Depends(get_settings),
) -> TokenResponse:
    limiter = request.app.state.limiter
    clave = limiter.clave(body.correo, _ip_cliente(request, settings))
    espera = limiter.segundos_bloqueo(clave)
    if espera:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"codigo": "demasiados_intentos", "mensaje": f"Demasiados intentos. Espera {max(1, espera // 60 + (1 if espera % 60 else 0))} min e inténtalo de nuevo."},
            headers={"Retry-After": str(espera)},
        )
    try:
        async with db.anon_tx(body.workspace) as cur:
            await cur.execute("SELECT * FROM app.autenticar_por_correo(%s)", (body.correo.strip(),))
            row = await cur.fetchone()
            ok = verify_password(body.password, row["password_hash"] if row else _HASH_RELLENO)
            if row is None or not row["activo"] or not ok:
                limiter.registrar_fallo(clave)
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail={"codigo": "credenciales_invalidas", "mensaje": "Correo o contraseña incorrectos."},
                )

            raw_refresh = create_refresh_token()
            expira_en = datetime.now(timezone.utc) + timedelta(days=settings.jwt_refresh_days)
            await cur.execute(
                "SELECT app.guardar_refresh_token(%s, %s, %s)",
                (row["id"], hash_refresh_token(raw_refresh), expira_en),
            )
            await cur.execute("SELECT app.registrar_ultimo_acceso(%s)", (row["id"],))
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc

    limiter.registrar_exito(clave)
    access = create_access_token(
        usuario_id=str(row["id"]),
        organizacion_id=str(row["organizacion_id"]),
        rol=row["rol"],
        workspace=body.workspace,
        nombre=row["nombre"],
        correo=row["correo"],
        settings=settings,
    )
    return TokenResponse(
        access_token=access,
        refresh_token=raw_refresh,
        expires_in=settings.jwt_access_minutes * 60,
    )


@router.post("/auth/refresh", response_model=TokenResponse)
async def refresh(
    body: RefreshRequest,
    db: DatabaseManager = Depends(get_db_manager),
    settings: Settings = Depends(get_settings),
) -> TokenResponse:
    try:
        async with db.anon_tx(body.workspace) as cur:
            await cur.execute(
                "SELECT usuario_id FROM app.consumir_refresh_token(%s)",
                (hash_refresh_token(body.refresh_token),),
            )
            consumed = await cur.fetchone()
            if consumed is None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail={"codigo": "refresh_invalido", "mensaje": "Refresh token inválido o expirado."},
                )

            await cur.execute("SELECT * FROM app.obtener_usuario_sesion(%s)", (consumed["usuario_id"],))
            user_row = await cur.fetchone()
            if user_row is None or not user_row["activo"]:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail={"codigo": "usuario_inactivo", "mensaje": "La cuenta no está activa."},
                )

            new_refresh = create_refresh_token()
            expira_en = datetime.now(timezone.utc) + timedelta(days=settings.jwt_refresh_days)
            await cur.execute(
                "SELECT app.guardar_refresh_token(%s, %s, %s)",
                (user_row["id"], hash_refresh_token(new_refresh), expira_en),
            )
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc

    access = create_access_token(
        usuario_id=str(user_row["id"]),
        organizacion_id=str(user_row["organizacion_id"]),
        rol=user_row["rol"],
        workspace=body.workspace,
        nombre=user_row["nombre"],
        correo=user_row["correo"],
        settings=settings,
    )
    return TokenResponse(
        access_token=access,
        refresh_token=new_refresh,
        expires_in=settings.jwt_access_minutes * 60,
    )


@router.post("/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    body: LogoutRequest,
    db: DatabaseManager = Depends(get_db_manager),
) -> None:
    try:
        async with db.anon_tx(body.workspace) as cur:
            await cur.execute("SELECT app.revocar_refresh_token(%s)", (hash_refresh_token(body.refresh_token),))
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc


@router.get("/yo", response_model=YoResponse)
async def yo(user: SessionUser = Depends(get_current_user)) -> YoResponse:
    return YoResponse(
        id=user.usuario_id,
        organizacion_id=user.organizacion_id,
        nombre=user.nombre,
        correo=user.correo,
        rol=user.rol,
        workspace=user.workspace,
        permisos=list(user.permisos),
    )


@router.post("/auth/cambiar-password", status_code=status.HTTP_204_NO_CONTENT)
async def cambiar_password(
    body: CambiarPasswordRequest,
    user: SessionUser = Depends(get_current_user),
    db: DatabaseManager = Depends(get_db_manager),
) -> None:
    if body.password_actual == body.password_nueva:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "password_igual", "mensaje": "La contraseña nueva debe ser distinta a la actual."},
        )
    try:
        async with db.tx_context(user.workspace, user.organizacion_id, user.usuario_id, user.rol) as cur:
            await cur.execute("SELECT password_hash FROM app.autenticar_por_correo(%s)", (user.correo,))
            row = await cur.fetchone()
            if row is None or not verify_password(body.password_actual, row["password_hash"]):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail={"codigo": "password_actual_incorrecta", "mensaje": "La contraseña actual es incorrecta."},
                )
            await cur.execute("SELECT app.cambiar_mi_password(%s)", (hash_password(body.password_nueva),))
    except psycopg.Error as exc:
        raise map_pg_error(exc) from exc
