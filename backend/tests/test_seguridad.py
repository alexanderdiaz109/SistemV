"""Pruebas de las medidas de seguridad: límite de intentos, configuración de prod y rol vigente."""
from __future__ import annotations

import asyncio
import os
from uuid import uuid4

import psycopg
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.auth import hash_password
from app.config import Settings
from app.db import DatabaseManager
from app.main import create_app
from app.ratelimit import LoginLimiter

from .test_auth_and_routes import _FakeDbManager


class _Reloj:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def test_limiter_bloquea_y_se_libera() -> None:
    reloj = _Reloj()
    lim = LoginLimiter(max_fallos=3, ventana_s=60, bloqueo_s=120, reloj=reloj)
    k = lim.clave("A@x.mx ", "1.2.3.4")
    assert k == lim.clave("a@x.mx", "1.2.3.4")
    for _ in range(2):
        lim.registrar_fallo(k)
    assert lim.segundos_bloqueo(k) == 0
    lim.registrar_fallo(k)
    assert 0 < lim.segundos_bloqueo(k) <= 121
    reloj.t += 121
    assert lim.segundos_bloqueo(k) == 0  # se libera solo


def test_limiter_ventana_y_exito() -> None:
    reloj = _Reloj()
    lim = LoginLimiter(max_fallos=3, ventana_s=60, bloqueo_s=120, reloj=reloj)
    k = lim.clave("a@x.mx", "ip")
    lim.registrar_fallo(k); lim.registrar_fallo(k)
    reloj.t += 61  # los fallos viejos salen de la ventana
    lim.registrar_fallo(k)
    assert lim.segundos_bloqueo(k) == 0
    lim.registrar_exito(k)
    lim.registrar_fallo(k); lim.registrar_fallo(k)
    assert lim.segundos_bloqueo(k) == 0


def _app(auth_user):
    state = {"calls": [], "workspaces": [], "auth_user": auth_user, "asistencia_id": uuid4()}
    return create_app(settings=Settings(app_env="dev", login_max_fallos=3), db_manager=_FakeDbManager(state))


def _usuario():
    return {"id": uuid4(), "organizacion_id": uuid4(), "nombre": "Admin", "correo": "admin@ejemplo.mx",
            "rol": "admin", "activo": True, "password_hash": hash_password("Demo1234!")}


def test_login_429_tras_fallos_y_no_revela_correos() -> None:
    with TestClient(_app(_usuario())) as c:
        mal = {"correo": "admin@ejemplo.mx", "password": "mala", "workspace": "campana"}
        assert [c.post("/api/v1/auth/login", json=mal).status_code for _ in range(3)] == [401, 401, 401]
        r = c.post("/api/v1/auth/login", json=mal)
        assert r.status_code == 429 and r.json()["codigo"] == "demasiados_intentos"
        assert int(r.headers["Retry-After"]) > 0
        # Bloqueado aunque la contraseña ya sea correcta
        bien = {**mal, "password": "Demo1234!"}
        assert c.post("/api/v1/auth/login", json=bien).status_code == 429
        # Otro correo no queda bloqueado
        assert c.post("/api/v1/auth/login", json={**bien, "correo": "otro@ejemplo.mx"}).status_code == 200


def test_login_correo_inexistente_responde_igual() -> None:
    with TestClient(_app(None)) as c:
        r = c.post("/api/v1/auth/login", json={"correo": "nadie@x.mx", "password": "x", "workspace": "campana"})
        assert r.status_code == 401 and r.json()["codigo"] == "credenciales_invalidas"


def test_login_exitoso_reinicia_contador() -> None:
    with TestClient(_app(_usuario())) as c:
        mal = {"correo": "admin@ejemplo.mx", "password": "mala", "workspace": "campana"}
        bien = {**mal, "password": "Demo1234!"}
        for _ in range(2):
            c.post("/api/v1/auth/login", json=mal)
        assert c.post("/api/v1/auth/login", json=bien).status_code == 200
        for _ in range(2):
            assert c.post("/api/v1/auth/login", json=mal).status_code == 401


def test_cors_no_permite_origen_ajeno() -> None:
    with TestClient(_app(None)) as c:
        r = c.options("/api/v1/auth/login", headers={"Origin": "https://malo.example", "Access-Control-Request-Method": "POST"})
        assert "access-control-allow-origin" not in r.headers


def test_prod_rechaza_valores_de_desarrollo() -> None:
    from app.config import Settings as S
    llaves = S.generate_dev_keys()
    ok = dict(app_env="prod", jwt_secret=llaves["JWT_SECRET"], aes_key_b64=llaves["AES_KEY_B64"],
              hmac_pepper_b64=llaves["HMAC_PEPPER_B64"],
              db_campana_url="postgresql://vot_app:Xk29@db.interno:5432/vot_campana",
              db_gobierno_url="postgresql://vot_app:Xk29@db.interno:5432/vot_gobierno",
              cors_origins=["https://app.midominio.mx"])
    S(**ok)  # válido
    with pytest.raises(ValueError):
        S(**{**ok, "db_campana_url": "postgresql://vot_app:vot_dev_pass@db.interno:5432/vot_campana"})
    with pytest.raises(ValueError):
        S(**{**ok, "cors_origins": ["http://localhost:5173"]})
    with pytest.raises(ValueError):
        S(**{**ok, "db_gobierno_url": "postgresql://vot_app:Xk29@localhost:5432/vot_gobierno"})


@pytest.mark.skipif(os.getenv("TEST_POSTGRES") != "1", reason="Requiere PostgreSQL (TEST_POSTGRES=1).")
def test_rol_y_estado_se_verifican_contra_la_base() -> None:
    admin_url = os.getenv("TEST_POSTGRES_ADMIN_URL", "postgresql://postgres:postgres_dev_only@localhost:5432/vot_campana")
    app_url = os.getenv("TEST_POSTGRES_APP_URL", "postgresql://vot_app:vot_dev_pass@localhost:5432/vot_campana")
    with psycopg.connect(admin_url, autocommit=True) as adm:
        usr, org = adm.execute("SELECT id, organizacion_id FROM app.usuarios WHERE rol='capturista' LIMIT 1").fetchone()

    async def intenta(rol: str) -> int | None:
        mgr = DatabaseManager(Settings(app_env="dev", db_campana_url=app_url, db_gobierno_url=app_url))
        await mgr.open()
        try:
            async with mgr.tx_context("campana", str(org), str(usr), rol):
                return None
        except HTTPException as e:
            return e.status_code
        finally:
            await mgr.close()

    try:
        assert asyncio.run(intenta("capturista")) is None            # rol vigente: pasa
        assert asyncio.run(intenta("admin")) == 401                  # rol del token no coincide con la base
        with psycopg.connect(admin_url, autocommit=True) as adm:
            adm.execute("UPDATE app.usuarios SET activo=false WHERE id=%s", (usr,))
        assert asyncio.run(intenta("capturista")) == 401             # cuenta desactivada: rechazada de inmediato
    finally:
        with psycopg.connect(admin_url, autocommit=True) as adm:
            adm.execute("UPDATE app.usuarios SET activo=true WHERE id=%s", (usr,))
