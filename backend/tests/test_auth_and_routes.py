from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timezone
from uuid import uuid4

from fastapi.testclient import TestClient

from app.auth import create_access_token, hash_password
from app.config import Settings
from app.main import create_app


class _FakeCursor:
    def __init__(self, state: dict) -> None:
        self._state = state
        self._next_row: dict | None = None
        self._next_rows: list[dict] = []

    async def execute(self, sql: str, params=None) -> None:
        self._state["calls"].append((sql.strip(), params))
        s = sql.strip()
        if s.startswith("SELECT * FROM app.autenticar_por_correo"):
            self._next_row = self._state.get("auth_user")
        elif s.startswith("SELECT ops.registrar_asistencia"):
            if self._state.get("raise_exc") is not None:
                raise self._state["raise_exc"]
            self._next_row = {"asistencia_id": self._state["asistencia_id"]}
        elif s.startswith("SELECT e.id, e.nombre"):
            self._next_rows = self._state.get("eventos", [])
            self._next_row = self._state.get("evento")
        elif s.startswith("SELECT id, nombre FROM geo.municipios"):
            self._next_row = {"id": 1, "nombre": "Mérida"}
        elif s.startswith("INSERT INTO ops.eventos"):
            self._next_row = self._state.get("evento_creado")
        else:
            self._next_row = None
            self._next_rows = []

    async def fetchone(self):
        return self._next_row

    async def fetchall(self):
        return self._next_rows


class _FakeDbManager:
    def __init__(self, state: dict) -> None:
        self._state = state

    @asynccontextmanager
    async def anon_tx(self, workspace):
        self._state["workspaces"].append(("anon", workspace))
        yield _FakeCursor(self._state)

    @asynccontextmanager
    async def tx_context(self, workspace, organizacion_id, usuario_id, rol):
        self._state["workspaces"].append(("ctx", workspace, organizacion_id, usuario_id, rol))
        yield _FakeCursor(self._state)


def _make_app(state: dict):
    settings = Settings(app_env="dev")
    db = _FakeDbManager(state)
    return create_app(settings=settings, db_manager=db), settings


def test_health_and_login_flow() -> None:
    user_id = uuid4()
    org_id = uuid4()
    state = {
        "calls": [],
        "workspaces": [],
        "auth_user": {
            "id": user_id,
            "organizacion_id": org_id,
            "nombre": "Admin Demo",
            "correo": "admin@ejemplo.mx",
            "rol": "admin",
            "activo": True,
            "password_hash": hash_password("Demo1234!"),
        },
        "asistencia_id": uuid4(),
    }
    app, _ = _make_app(state)
    with TestClient(app) as client:
        r_health = client.get("/health")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"

        r_bad = client.post("/api/v1/auth/login", json={"correo": "admin@ejemplo.mx", "password": "wrong", "workspace": "campana"})
        assert r_bad.status_code == 401
        assert r_bad.json()["codigo"] == "credenciales_invalidas"

        r_ok = client.post("/api/v1/auth/login", json={"correo": "admin@ejemplo.mx", "password": "Demo1234!", "workspace": "gobierno"})
        assert r_ok.status_code == 200
        tok = r_ok.json()["access_token"]
        assert ("anon", "gobierno") in state["workspaces"]

        r_yo = client.get("/api/v1/yo", headers={"Authorization": f"Bearer {tok}"})
        assert r_yo.status_code == 200
        assert r_yo.json()["workspace"] == "gobierno"
        assert "usuarios" in r_yo.json()["permisos"]


def test_capturista_rbac_and_encrypted_asistencia() -> None:
    user_id = str(uuid4())
    org_id = str(uuid4())
    asistencia_id = uuid4()
    state = {"calls": [], "workspaces": [], "asistencia_id": asistencia_id}
    app, settings = _make_app(state)
    tok = create_access_token(
        usuario_id=user_id,
        organizacion_id=org_id,
        rol="capturista",
        workspace="campana",
        nombre="Capturista 01",
        correo="cap01@ejemplo.mx",
        settings=settings,
    )
    headers = {"Authorization": f"Bearer {tok}"}

    with TestClient(app) as client:
        # Capturista bloqueado en rutas administrativas/directorio
        assert client.get("/api/v1/personas", headers=headers).status_code == 403
        assert client.get("/api/v1/usuarios", headers=headers).status_code == 403
        assert client.get("/api/v1/panel/resumen", headers=headers).status_code == 403
        assert client.post(
            "/api/v1/eventos",
            headers=headers,
            json={
                "nombre": "Mitin",
                "fecha": "2027-01-01",
                "hora": "18:00:00",
                "lugar": "Parque",
                "valor": "alto",
                "aforo": 100,
            },
        ).status_code == 403

        # Capturista sí puede registrar asistencia; clave y CURP viajan cifradas
        anio_vigente = datetime.now(timezone.utc).year + 2
        evento_id = uuid4()
        op_id = uuid4()
        r_cap = client.post(
            f"/api/v1/eventos/{evento_id}/asistencias",
            headers=headers,
            json={
                "nombre": "Ana Canul Pech",
                "clave_elector": "CNPCHA85010131H310",
                "curp": "CAPA850101MYNLRR09",
                "seccion": 101,
                "vigencia": anio_vigente,
                "metodo_consentimiento": "aviso_en_app",
                "metodo_captura": "manual",
                "op_id": str(op_id),
            },
        )
        assert r_cap.status_code == 201
        assert r_cap.json()["asistencia_id"] == str(asistencia_id)

        reg_calls = [c for c in state["calls"] if c[0].startswith("SELECT ops.registrar_asistencia")]
        assert len(reg_calls) == 1
        params = reg_calls[0][1]
        # params[2] es clave_cifrada (bytes), params[3] es clave_hash (bytes), params[4] es ult4
        assert isinstance(params[2], bytes)
        assert b"CNPCHA85010131H310" not in params[2]
        assert isinstance(params[3], bytes) and len(params[3]) == 32
        assert params[4] == "H310"
        assert isinstance(params[5], bytes)
        assert b"CAPA850101MYNLRR09" not in params[5]


def test_sync_batch_handles_partial_failures() -> None:
    from tests.test_db_errors import _FakePgError

    user_id = str(uuid4())
    org_id = str(uuid4())
    asistencia_id = uuid4()
    op_ok = uuid4()
    op_fail = uuid4()

    class _SyncCursor(_FakeCursor):
        async def execute(self, sql: str, params=None) -> None:
            self._state["calls"].append((sql.strip(), params))
            s = sql.strip()
            if s.startswith("SELECT ops.registrar_asistencia"):
                # params[14] es p_op_id
                if params[14] == op_fail:
                    raise _FakePgError("23505", "duplicate key")
                self._next_row = {"asistencia_id": self._state["asistencia_id"]}
            else:
                self._next_row = None

    class _SyncDb(_FakeDbManager):
        @asynccontextmanager
        async def tx_context(self, workspace, organizacion_id, usuario_id, rol):
            self._state["workspaces"].append(("ctx", workspace, organizacion_id, usuario_id, rol))
            yield _SyncCursor(self._state)

    state = {"calls": [], "workspaces": [], "asistencia_id": asistencia_id}
    settings = Settings(app_env="dev")
    app = create_app(settings=settings, db_manager=_SyncDb(state))
    tok = create_access_token(
        usuario_id=user_id,
        organizacion_id=org_id,
        rol="capturista",
        workspace="campana",
        nombre="Capturista 01",
        correo="cap01@ejemplo.mx",
        settings=settings,
    )
    anio_vigente = datetime.now(timezone.utc).year + 2
    evento_id = str(uuid4())
    payload = {
        "operaciones": [
            {
                "evento_id": evento_id,
                "registro": {
                    "nombre": "Luis Pech May",
                    "clave_elector": "PCMYLS85010131H310",
                    "curp": "PEML850101HYNLRR09",
                    "seccion": 101,
                    "vigencia": anio_vigente,
                    "op_id": str(op_ok),
                },
            },
            {
                "evento_id": evento_id,
                "registro": {
                    "nombre": "Ana Canul Pech",
                    "clave_elector": "CNPCHA85010131H310",
                    "curp": "CAPA850101MYNLRR09",
                    "seccion": 101,
                    "vigencia": anio_vigente,
                    "op_id": str(op_fail),
                },
            },
        ]
    }
    with TestClient(app) as client:
        r = client.post("/api/v1/sync", headers={"Authorization": f"Bearer {tok}"}, json=payload)
        assert r.status_code == 200
        res = r.json()
        assert len(res) == 2
        assert res[0]["ok"] is True and res[0]["asistencia_id"] == str(asistencia_id)
        assert res[1]["ok"] is False and res[1]["codigo_error"] == "duplicado"


def test_admin_crear_y_obtener_evento() -> None:
    user_id = str(uuid4())
    org_id = str(uuid4())
    ev_id = uuid4()
    ev_row = {
        "id": ev_id,
        "nombre": "Mitin Mérida",
        "tipo": "Mitin",
        "fecha": "2027-02-01",
        "hora": "18:00:00",
        "lugar": "Parque",
        "municipio_id": 1,
        "seccion_id": None,
        "valor": "alto",
        "aforo": 300,
        "cancelado_en": None,
    }
    state = {
        "calls": [],
        "workspaces": [],
        "asistencia_id": uuid4(),
        "evento_creado": ev_row,
        "evento": {**ev_row, "municipio": "Mérida", "asistentes": 12},
    }
    app, settings = _make_app(state)
    tok = create_access_token(
        usuario_id=user_id,
        organizacion_id=org_id,
        rol="admin",
        workspace="campana",
        nombre="Admin",
        correo="admin@ejemplo.mx",
        settings=settings,
    )
    headers = {"Authorization": f"Bearer {tok}"}
    with TestClient(app) as client:
        r_post = client.post(
            "/api/v1/eventos",
            headers=headers,
            json={
                "nombre": "Mitin Mérida",
                "tipo": "Mitin",
                "fecha": "2027-02-01",
                "hora": "18:00:00",
                "lugar": "Parque",
                "municipio": "Mérida",
                "valor": "alto",
                "aforo": 300,
            },
        )
        assert r_post.status_code == 201
        assert r_post.json()["municipio"] == "Mérida"

        r_get = client.get(f"/api/v1/eventos/{ev_id}", headers=headers)
        assert r_get.status_code == 200
        assert r_get.json()["asistentes"] == 12


