from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import psycopg
from fastapi import HTTPException, status
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import Settings, Workspace


def map_pg_error(exc: psycopg.Error) -> HTTPException:
    """Mapea SQLSTATE de PostgreSQL a códigos HTTP definidos en docs/DOCUMENTACION.md §9."""
    sqlstate = getattr(exc, "sqlstate", None) or ""
    msg = str(exc.diag.message_primary) if getattr(exc, "diag", None) and exc.diag.message_primary else str(exc)

    if sqlstate == "23505":
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"codigo": "duplicado", "mensaje": "El registro ya existe (duplicado en el evento u organización)."},
        )
    if sqlstate == "23514":
        lowered = msg.lower()
        if "día del evento" in lowered or "captura solo es válida" in lowered:
            return HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"codigo": "fuera_de_dia", "mensaje": msg},
            )
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "regla_negocio", "mensaje": msg},
        )
    if sqlstate == "42501":
        return HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"codigo": "sin_permiso", "mensaje": msg or "No tienes permiso para realizar esta acción."},
        )
    if sqlstate == "P0002":
        return HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"codigo": "no_encontrado", "mensaje": msg or "El recurso solicitado no existe."},
        )
    if sqlstate == "23503":
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"codigo": "referencia_invalida", "mensaje": msg or "Referencia inválida en catálogo."},
        )
    if sqlstate == "28000":
        return HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"codigo": "sesion_invalida", "mensaje": msg or "Sesión no válida."},
        )
    return HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail={"codigo": "error_bd", "mensaje": "Error interno al procesar la operación."},
    )


class DatabaseManager:
    """Administra pools separados para 'campana' y 'gobierno' (nunca comparten conexión ni datos)."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._pools: dict[Workspace, AsyncConnectionPool] = {}

    async def open(self) -> None:
        for ws in ("campana", "gobierno"):
            pool = AsyncConnectionPool(
                conninfo=self._settings.db_url_for(ws),
                min_size=self._settings.db_pool_min,
                max_size=self._settings.db_pool_max,
                open=False,
                kwargs={"row_factory": dict_row},
            )
            await pool.open()
            self._pools[ws] = pool

    async def close(self) -> None:
        for pool in self._pools.values():
            await pool.close()
        self._pools.clear()

    def _get_pool(self, workspace: Workspace) -> AsyncConnectionPool:
        pool = self._pools.get(workspace)
        if pool is None:
            raise RuntimeError(f"Pool para espacio '{workspace}' no inicializado.")
        return pool

    @asynccontextmanager
    async def anon_tx(self, workspace: Workspace) -> AsyncIterator[psycopg.AsyncCursor]:
        """Transacción sin contexto de inquilino (para login/refresh mediante SECURITY DEFINER)."""
        pool = self._get_pool(workspace)
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    yield cur

    @asynccontextmanager
    async def tx_context(
        self,
        workspace: Workspace,
        organizacion_id: str,
        usuario_id: str,
        rol: str,
    ) -> AsyncIterator[psycopg.AsyncCursor]:
        """Transacción con variables locales de sesión para RLS (is_local=true)."""
        pool = self._get_pool(workspace)
        async with pool.connection() as conn:
            async with conn.transaction():
                async with conn.cursor() as cur:
                    await cur.execute(
                        "SELECT set_config('app.organizacion_id', %s, true), "
                        "set_config('app.usuario_id', %s, true), "
                        "set_config('app.rol', %s, true)",
                        (organizacion_id, usuario_id, rol),
                    )
                    # El token vale 15 min; aquí se confirma contra la base que la cuenta sigue activa
                    # y que el rol no cambió. Si cambió, el cliente renueva la sesión y recibe el rol nuevo.
                    await cur.execute("SELECT activo, rol::text AS rol FROM app.usuarios WHERE id = %s", (usuario_id,))
                    fila = await cur.fetchone()
                    if fila is None or not fila["activo"]:
                        raise HTTPException(
                            status_code=status.HTTP_401_UNAUTHORIZED,
                            detail={"codigo": "usuario_inactivo", "mensaje": "La cuenta ya no está activa."},
                        )
                    if fila["rol"] != rol:
                        raise HTTPException(
                            status_code=status.HTTP_401_UNAUTHORIZED,
                            detail={"codigo": "token_obsoleto", "mensaje": "Tus permisos cambiaron; vuelve a iniciar sesión."},
                        )
                    yield cur
