"""Pruebas de integración reales contra PostgreSQL 16 + PostGIS.

Se ejecutan cuando TEST_POSTGRES=1 (por ejemplo, tras `docker compose up -d`).
Validan RLS entre organizaciones, restricciones de rol, triggers, visitas_seccion,
cancelación ARCO y bitácora inmutable contra la base real.
"""
from __future__ import annotations

import os
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

import psycopg
import pytest

from app.config import Settings
from app.crypto import CipherService

RUN_PG_TESTS = os.getenv("TEST_POSTGRES") == "1"
ADMIN_DB_URL = os.getenv(
    "TEST_POSTGRES_ADMIN_URL",
    "postgresql://postgres:postgres_dev_only@localhost:5432/vot_campana",
)
APP_DB_URL = os.getenv(
    "TEST_POSTGRES_APP_URL",
    "postgresql://vot_app:vot_dev_pass@localhost:5432/vot_campana",
)

pytestmark = pytest.mark.skipif(
    not RUN_PG_TESTS,
    reason="Define TEST_POSTGRES=1 con Docker Postgres corriendo para ejecutar pruebas de integración reales.",
)


def _set_rls(cur: psycopg.Cursor, org_id: str, user_id: str, rol: str) -> None:
    cur.execute(
        "SELECT set_config('app.organizacion_id', %s, true), "
        "set_config('app.usuario_id', %s, true), "
        "set_config('app.rol', %s, true)",
        (org_id, user_id, rol),
    )


def test_rls_multi_org_triggers_arco_y_visitas() -> None:
    settings = Settings(app_env="dev")
    cipher = CipherService(settings.aes_key_b64, settings.hmac_pepper_b64)
    suffix = uuid4().hex[:8]

    # Prepara dos organizaciones aisladas y sus usuarios usando conexión propietaria
    with psycopg.connect(ADMIN_DB_URL) as admin_conn:
        with admin_conn.transaction():
            with admin_conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO app.organizaciones (nombre) VALUES (%s) RETURNING id",
                    (f"Org Test A {suffix}",),
                )
                org_a = str(cur.fetchone()[0])
                cur.execute(
                    "INSERT INTO app.organizaciones (nombre) VALUES (%s) RETURNING id",
                    (f"Org Test B {suffix}",),
                )
                org_b = str(cur.fetchone()[0])

                cur.execute(
                    "INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol) "
                    "VALUES (%s, 'Admin A', %s, 'admin') RETURNING id",
                    (org_a, f"admin_a_{suffix}@ejemplo.mx"),
                )
                usr_a_admin = str(cur.fetchone()[0])
                cur.execute(
                    "INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol) "
                    "VALUES (%s, 'Cap A', %s, 'capturista') RETURNING id",
                    (org_a, f"cap_a_{suffix}@ejemplo.mx"),
                )
                usr_a_cap = str(cur.fetchone()[0])
                cur.execute(
                    "INSERT INTO app.usuarios (organizacion_id, nombre, correo, rol) "
                    "VALUES (%s, 'Admin B', %s, 'admin') RETURNING id",
                    (org_b, f"admin_b_{suffix}@ejemplo.mx"),
                )
                usr_b_admin = str(cur.fetchone()[0])

                cur.execute("SELECT app.hoy_local()")
                hoy: date = cur.fetchone()[0]
                cur.execute("SELECT id, municipio_id FROM geo.secciones WHERE numero = 101 LIMIT 1")
                sec_id, muni_id = cur.fetchone()
                cur.execute("SELECT id FROM app.avisos_privacidad ORDER BY id ASC LIMIT 1")
                aviso_id = cur.fetchone()[0]

    # Ahora valida todo con el rol sin privilegios `vot_app` (NOBYPASSRLS)
    with psycopg.connect(APP_DB_URL) as app_conn:
        # 1) Capturista no puede crear evento ni leer personas
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with app_conn.transaction():
                with app_conn.cursor() as cur:
                    _set_rls(cur, org_a, usr_a_cap, "capturista")
                    cur.execute(
                        "INSERT INTO ops.eventos (organizacion_id, nombre, fecha, hora, lugar, valor, aforo, creado_por) "
                        "VALUES (%s, 'Ilegal', %s, '18:00', 'Parque', 'alto', 50, %s)",
                        (org_a, hoy, usr_a_cap),
                    )

        with app_conn.transaction():
            with app_conn.cursor() as cur:
                _set_rls(cur, org_a, usr_a_cap, "capturista")
                cur.execute("SELECT count(*) FROM ops.personas")
                assert cur.fetchone()[0] == 0

        # 2) Admin A no puede crear evento en fecha pasada
        with pytest.raises(psycopg.errors.CheckViolation):
            with app_conn.transaction():
                with app_conn.cursor() as cur:
                    _set_rls(cur, org_a, usr_a_admin, "admin")
                    cur.execute(
                        "INSERT INTO ops.eventos (organizacion_id, nombre, fecha, hora, lugar, valor, aforo, creado_por) "
                        "VALUES (%s, 'Pasado', %s, '18:00', 'Parque', 'alto', 50, %s)",
                        (org_a, hoy - timedelta(days=1), usr_a_admin),
                    )

        # 3) Admin A crea evento de hoy en sección 101; Admin B no lo ve
        with app_conn.transaction():
            with app_conn.cursor() as cur:
                _set_rls(cur, org_a, usr_a_admin, "admin")
                cur.execute(
                    "INSERT INTO ops.eventos (organizacion_id, nombre, fecha, hora, lugar, municipio_id, seccion_id, valor, aforo, creado_por) "
                    "VALUES (%s, 'Mitin Real', %s, '18:00', 'Centro', %s, %s, 'alto', 200, %s) RETURNING id",
                    (org_a, hoy, muni_id, sec_id, usr_a_admin),
                )
                ev_a = str(cur.fetchone()[0])

        with app_conn.transaction():
            with app_conn.cursor() as cur:
                _set_rls(cur, org_b, usr_b_admin, "admin")
                cur.execute("SELECT count(*) FROM ops.eventos WHERE id = %s", (ev_a,))
                assert cur.fetchone()[0] == 0

        # 4) Capturista A registra asistente vía SECURITY DEFINER + duplicado rechazado + visitas_seccion + ARCO
        num_3 = 100 + (int(suffix, 16) % 900)
        clave = f"TSTXYZ85010131H{num_3}"
        curp = "TXYZ850101HYNLRR09"
        clave_ct, ver = cipher.encrypt_text(clave)
        curp_ct, _ = cipher.encrypt_text(curp)

        with app_conn.transaction():
            with app_conn.cursor() as cur:
                _set_rls(cur, org_a, usr_a_cap, "capturista")
                cur.execute(
                    "SELECT ops.registrar_asistencia(%s, 'Persona Prueba', %s, %s, %s, %s, %s, %s, 101, %s, %s, 'aviso_en_app', 'manual', %s, %s, NULL)",
                    (
                        ev_a,
                        clave_ct,
                        cipher.blind_hash(clave),
                        clave[-4:],
                        curp_ct,
                        cipher.blind_hash(curp),
                        ver,
                        hoy.year + 2,
                        aviso_id,
                        datetime.now(timezone.utc),
                        uuid4(),
                    ),
                )
                asist_id = cur.fetchone()[0]
                assert asist_id is not None
                cur.execute(
                    "INSERT INTO ops.visitas_seccion (organizacion_id, seccion_id, fecha, evento_id, fuente, registrada_por) "
                    "VALUES (%s, %s, %s, %s, 'evento', %s) ON CONFLICT DO NOTHING",
                    (org_a, sec_id, hoy, ev_a, usr_a_cap),
                )

        # Duplicado en el mismo evento: rechazado (antes de la cancelación ARCO)
        with pytest.raises(psycopg.errors.UniqueViolation):
            with app_conn.transaction():
                with app_conn.cursor() as cur:
                    _set_rls(cur, org_a, usr_a_cap, "capturista")
                    cur.execute(
                        "SELECT ops.registrar_asistencia(%s, 'Persona Prueba', %s, %s, %s, %s, %s, %s, 101, %s, %s, 'aviso_en_app', 'manual', %s, %s, NULL)",
                        (
                            ev_a,
                            clave_ct,
                            cipher.blind_hash(clave),
                            clave[-4:],
                            curp_ct,
                            cipher.blind_hash(curp),
                            ver,
                            hoy.year + 2,
                            aviso_id,
                            datetime.now(timezone.utc),
                            uuid4(),
                        ),
                    )

        with app_conn.transaction():
            with app_conn.cursor() as cur:
                _set_rls(cur, org_a, usr_a_admin, "admin")
                cur.execute("SELECT visitada FROM ops.v_seccion_resumen WHERE numero = 101")
                assert cur.fetchone()[0] is True
                cur.execute("SELECT id FROM ops.personas WHERE clave_elector_hash = %s", (cipher.blind_hash(clave),))
                persona_id = cur.fetchone()[0]
                cur.execute("SELECT ops.cancelar_persona(%s, 'Prueba ARCO')", (persona_id,))
                cur.execute("SELECT nombre_completo, eliminada_en FROM ops.personas WHERE id = %s", (persona_id,))
                nom_cancelado, elim_en = cur.fetchone()
                assert nom_cancelado == "[cancelado]" and elim_en is not None

        # 5) Bitácora inmutable
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with app_conn.transaction():
                with app_conn.cursor() as cur:
                    _set_rls(cur, org_a, usr_a_admin, "admin")
                    cur.execute("DELETE FROM audit.bitacora")
