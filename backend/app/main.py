from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import Settings, get_settings
from .crypto import CipherService
from .db import DatabaseManager
from .ratelimit import LoginLimiter
from .routers import auth, eventos, mapa, panel, personas, sync, usuarios


def create_app(settings: Settings | None = None, db_manager: DatabaseManager | None = None) -> FastAPI:
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        manager = db_manager or DatabaseManager(cfg)
        app.state.db = manager
        app.state.limiter = LoginLimiter(cfg.login_max_fallos, cfg.login_ventana_min * 60, cfg.login_bloqueo_min * 60)
        app.state.cipher = CipherService(cfg.aes_key_b64, cfg.hmac_pepper_b64, cfg.aes_key_version)
        if db_manager is None:
            await manager.open()
        try:
            yield
        finally:
            if db_manager is None:
                await manager.close()

    app = FastAPI(title=cfg.app_name, version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.exception_handler(HTTPException)
    async def _http_exc_handler(_request: Request, exc: HTTPException) -> JSONResponse:
        if isinstance(exc.detail, dict) and "codigo" in exc.detail and "mensaje" in exc.detail:
            return JSONResponse(status_code=exc.status_code, content=exc.detail, headers=exc.headers)
        return JSONResponse(
            status_code=exc.status_code,
            content={"codigo": f"http_{exc.status_code}", "mensaje": str(exc.detail)},
            headers=exc.headers,
        )

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "env": cfg.app_env}

    prefix = cfg.api_prefix
    app.include_router(auth.router, prefix=prefix)
    app.include_router(eventos.router, prefix=prefix)
    app.include_router(personas.router, prefix=prefix)
    app.include_router(mapa.router, prefix=prefix)
    app.include_router(panel.router, prefix=prefix)
    app.include_router(usuarios.router, prefix=prefix)
    app.include_router(sync.router, prefix=prefix)

    return app


app = create_app()
