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
        elif s.startswith("SELECT id FROM app.avisos_privacidad"):
            self._next_row = self._state.get("aviso", {"id": 1})
        elif s.startswith("SELECT ops.registrar_asistencia"):
            if self._state.get("raise_exc") is not None:
                raise self._state["raise_exc"]
            self._next_row = {"asistencia_id": self._state["asistencia_id"]}
        elif s.startswith("SELECT id, municipio_id FROM geo.secciones"):
            self._next_row = {"id": 10, "municipio_id": 1}
        elif s.startswith("SELECT id FROM geo.municipios"):
            self._next_row = {"id": 1}
        elif s.startswith("INSERT INTO ops.eventos"):
            self._next_row = {"id": self._state["evento_id"]}
        elif s.startswith("UPDATE ops.eventos"):
            self._next_row = {"id": self._state["evento_id"]}
        elif s.startswith("SELECT e.id, e.nombre"):
            self._next_rows = self._state.get("eventos", [])
            self._next_row = self._state.get("evento")
        elif s.startswith("SELECT d.id, d.usuario_id"):
            self._next_rows = self._state.get("dispositivos", [])
        elif s.startswith("INSERT INTO app.dispositivos"):
            self._next_row = self._state.get("dispositivo_creado")
        elif s.startswith("SELECT nombre FROM app.usuarios"):
            self._next_row = {"nombre": "Capturista 01"}
        elif s.startswith("UPDATE app.dispositivos"):
            self._next_row = {"id": params[0]}
        elif s.startswith("UPDATE ops.alertas"):
            self._next_row = self._state.get("alerta_atendida")
        elif s.startswith("SELECT r.numero"):
            self._next_rows = self._state.get("geojson_rows", [])
        elif s.startswith("SELECT id FROM geo.secciones WHERE numero"):
            self._next_row = {"id": 10}
        elif s.startswith("INSERT INTO ops.visitas_seccion") and "RETURNING" in s:
            self._next_row = {"id": self._state["visita_id"], "fecha": "2026-12-07", "fuente": "recorrido"}
        elif s.startswith("SELECT password_hash FROM app.autenticar_por_correo"):
            self._next_row = {"password_hash": self._state["auth_user"]["password_hash"]}
        elif s.startswith("SELECT clave, valor::float"):
            self._next_rows = [{"clave": "afinidad_escala", "valor": 6.0}, {"clave": "zona_margen_pts", "valor": 10.0}]
        elif s.startswith("SELECT valor::text AS clave"):
            self._next_rows = [{"clave": "alto", "peso": 3.0}, {"clave": "medio", "peso": 2.0}, {"clave": "bajo", "peso": 1.0}]
        elif s.startswith("SELECT numero FROM geo.secciones"):
            self._next_rows = [{"numero": 456}, {"numero": 898}]
        elif s.startswith("SELECT id, ocurrido_en"):
            self._next_rows = self._state.get("bitacora", [])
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
        assert client.get("/api/v1/personas", headers=headers).status_code == 403
        assert client.get("/api/v1/usuarios", headers=headers).status_code == 403
        assert client.get("/api/v1/dispositivos", headers=headers).status_code == 403
        assert client.get("/api/v1/panel/resumen", headers=headers).status_code == 403
        # Sin permiso de mapa, pero sí puede bajar los números de sección para validar la lectura de la INE.
        assert client.get("/api/v1/secciones", headers=headers).status_code == 403
        r_cat = client.get("/api/v1/catalogo/secciones", headers=headers)
        assert r_cat.status_code == 200 and r_cat.json() == [456, 898]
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

        # Sin aviso de privacidad vigente no se registra a nadie, con un mensaje claro (antes: error de llave foránea).
        state["aviso"] = None
        r_sin_aviso = client.post(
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
                "op_id": str(uuid4()),
            },
        )
        assert r_sin_aviso.status_code == 409
        assert "aviso de privacidad" in str(r_sin_aviso.json())
        state["aviso"] = {"id": 1}

        reg_calls = [c for c in state["calls"] if c[0].startswith("SELECT ops.registrar_asistencia")]
        assert len(reg_calls) == 1
        params = reg_calls[0][1]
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
                if params[14] == op_fail:
                    raise _FakePgError("23505", "duplicate key")
                self._next_row = {"asistencia_id": self._state["asistencia_id"]}
            elif s.startswith("SELECT id FROM app.avisos_privacidad"):
                self._next_row = {"id": 1}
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


def test_admin_eventos_dispositivos_arco_alertas_y_geojson() -> None:
    user_id = str(uuid4())
    org_id = str(uuid4())
    ev_id = uuid4()
    disp_id = uuid4()
    alerta_id = uuid4()
    persona_id = uuid4()
    now = datetime.now(timezone.utc)

    ev_row = {
        "id": ev_id,
        "nombre": "Mitin Mérida",
        "tipo": "Mitin",
        "fecha": "2027-02-01",
        "hora": "18:00:00",
        "lugar": "Parque",
        "municipio_id": 1,
        "municipio": "Mérida",
        "seccion_id": 10,
        "seccion": 101,
        "valor": "alto",
        "aforo": 300,
        "asistentes": 12,
        "cancelado_en": None,
    }
    disp_row = {
        "id": disp_id,
        "usuario_id": user_id,
        "usuario_nombre": "Capturista 01",
        "nombre": "Moto G Cap 01",
        "registrado_en": now,
        "ultimo_uso": None,
        "revocado_en": None,
    }
    state = {
        "calls": [],
        "workspaces": [],
        "evento_id": ev_id,
        "visita_id": uuid4(),
        "evento": ev_row,
        "dispositivos": [disp_row],
        "dispositivo_creado": {k: v for k, v in disp_row.items() if k != "usuario_nombre"},
        "alerta_atendida": {
            "id": alerta_id,
            "evento_id": ev_id,
            "persona_id": persona_id,
            "tipo": "persona_etiquetada_presente",
            "nivel": "atencion",
            "mensaje": "Alerta atendida",
            "creada_en": now,
            "atendida_en": now,
        },
        "geojson_rows": [
            {
                "numero": 101,
                "municipio": "Mérida",
                "asistentes": 3,
                "visitada": True,
                "historico": "A",
                "margen": 4.5,
                "geometry": {"type": "Polygon", "coordinates": [[[-89.62, 20.97], [-89.61, 20.97], [-89.61, 20.98], [-89.62, 20.97]]]},
            }
        ],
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
                "seccion": 101,
                "valor": "alto",
                "aforo": 300,
            },
        )
        assert r_post.status_code == 201
        assert r_post.json()["seccion"] == 101

        r_patch = client.patch(f"/api/v1/eventos/{ev_id}", headers=headers, json={"aforo": 450, "cancelar": True})
        assert r_patch.status_code == 200

        r_get = client.get(f"/api/v1/eventos/{ev_id}", headers=headers)
        assert r_get.status_code == 200
        assert r_get.json()["asistentes"] == 12

        assert client.get("/api/v1/dispositivos", headers=headers).status_code == 200
        r_disp = client.post(
            "/api/v1/dispositivos",
            headers=headers,
            json={"usuario_id": user_id, "nombre": "Moto G Cap 01", "identificador_instalacion": "device-uuid-001"},
        )
        assert r_disp.status_code == 201
        assert r_disp.json()["usuario_nombre"] == "Capturista 01"
        assert client.delete(f"/api/v1/dispositivos/{disp_id}", headers=headers).status_code == 204

        r_arco = client.request("DELETE", f"/api/v1/personas/{persona_id}", headers=headers, json={"motivo": "Solicitud titular"})
        assert r_arco.status_code == 204

        r_alerta = client.post(f"/api/v1/alertas/{alerta_id}/atender", headers=headers)
        assert r_alerta.status_code == 200
        assert r_alerta.json()["atendida_en"] is not None

        r_geo = client.get("/api/v1/mapa/geojson?capa=asistentes", headers=headers)
        assert r_geo.status_code == 200
        assert r_geo.json()["type"] == "FeatureCollection"
        assert r_geo.json()["features"][0]["geometry"]["type"] == "Polygon"

        r_visita = client.post("/api/v1/secciones/101/visita", headers=headers, json={"fuente": "recorrido"})
        assert r_visita.status_code == 201
        assert r_visita.json()["seccion"] == 101
        assert r_visita.json()["fuente"] == "recorrido"

        visita_calls = [c for c in state["calls"] if c[0].startswith("INSERT INTO ops.visitas_seccion")]
        assert len(visita_calls) >= 2  # automática en evento + manual en /visita

        # Cambiar contraseña propia, configuración y bitácora
        state["auth_user"] = {"password_hash": hash_password("Demo1234!")}
        r_pw = client.post(
            "/api/v1/auth/cambiar-password",
            headers=headers,
            json={"password_actual": "Demo1234!", "password_nueva": "NuevaClave123!"},
        )
        assert r_pw.status_code == 204

        r_cfg_get = client.get("/api/v1/configuracion", headers=headers)
        assert r_cfg_get.status_code == 200
        assert r_cfg_get.json()["afinidad_escala"] == 6.0

        r_cfg_put = client.put(
            "/api/v1/configuracion",
            headers=headers,
            json={
                "afinidad_escala": 8,
                "zona_margen_pts": 12,
                "zona_asistentes": 25,
                "alerta_aforo_pct": 85,
                "peso_alto": 4,
                "peso_medio": 2,
                "peso_bajo": 1,
            },
        )
        assert r_cfg_put.status_code == 200
        assert r_cfg_put.json()["zona_asistentes"] == 25

        state["bitacora"] = [
            {
                "id": 1,
                "ocurrido_en": now,
                "usuario_id": user_id,
                "rol": "admin",
                "accion": "INSERT",
                "tabla": "ops.eventos",
                "registro_id": str(ev_id),
            }
        ]
        r_aud = client.get("/api/v1/auditoria", headers=headers)
        assert r_aud.status_code == 200
        assert r_aud.json()[0]["tabla"] == "ops.eventos"


def test_sql_alerta_aforo_tiene_un_solo_parametro() -> None:
    """Los % de format() deben ir escapados: si no, psycopg los toma como parámetros y todo registro da error 500."""
    import psycopg
    from psycopg._queries import PostgresQuery

    from app.routers.eventos import SQL_ALERTA_AFORO

    pq = PostgresQuery(psycopg.adapt.Transformer())
    pq.convert(SQL_ALERTA_AFORO, (uuid4(),))
    texto = pq.query.decode()
    assert "format('%s ya alcanzó el %s%% de su aforo (%s de %s).'" in texto
    assert "$1" in texto and "$2" not in texto


def test_gobierno_sin_afinidad_politica_ni_datos_electorales() -> None:
    """En Gobierno no existe el permiso de etiquetar ni la capa de resultados electorales."""
    state = {"calls": [], "workspaces": [], "asistencia_id": uuid4()}
    app, settings = _make_app(state)

    def token(ws: str) -> dict[str, str]:
        tok = create_access_token(
            usuario_id=str(uuid4()),
            organizacion_id=str(uuid4()),
            rol="admin",
            workspace=ws,
            nombre="Admin",
            correo="admin@ejemplo.mx",
            settings=settings,
        )
        return {"Authorization": f"Bearer {tok}"}

    gob, cam = token("gobierno"), token("campana")
    with TestClient(app) as client:
        assert "etiquetar" not in client.get("/api/v1/yo", headers=gob).json()["permisos"]
        assert "etiquetar" in client.get("/api/v1/yo", headers=cam).json()["permisos"]
        r = client.put(f"/api/v1/personas/{uuid4()}/etiqueta", headers=gob, json={"etiqueta": "propio"})
        assert r.status_code == 403
        r = client.get("/api/v1/mapa/geojson?capa=margen", headers=gob)
        assert r.status_code == 403 and "electorales" in str(r.json())


def test_gobierno_oculta_afinidad_y_margen_en_respuestas() -> None:
    from app.auth import SessionUser
    from app.routers.mapa import _sin_electoral
    from app.routers.personas import _sin_politica

    gob = SessionUser("u", "o", "admin", "gobierno", "Admin", "a@b.mx")
    cam = SessionUser("u", "o", "admin", "campana", "Admin", "a@b.mx")
    persona = {"etiqueta": "propio", "partido_afin": "A", "afinidad": 9, "nombre": "X"}
    assert _sin_politica(gob, persona) == {"etiqueta": "sin_etiqueta", "partido_afin": None, "afinidad": 0, "nombre": "X"}
    assert _sin_politica(cam, persona) == persona
    seccion = {"numero": 1, "historico": "A", "margen": 4.5}
    assert _sin_electoral(gob, seccion) == {"numero": 1, "historico": None, "margen": None}
    assert _sin_electoral(cam, seccion) == seccion
