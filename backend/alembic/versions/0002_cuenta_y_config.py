"""Funciones para cambio de contraseña propio y configuración por organización

Revision ID: 0002_cuenta_y_config
Revises: 0001_esquema_inicial
Create Date: 2026-12-09
"""
from __future__ import annotations

from alembic import context, op

revision = "0002_cuenta_y_config"
down_revision = "0001_esquema_inicial"
branch_labels = None
depends_on = None

_SQL_UP = """
CREATE OR REPLACE FUNCTION app.cambiar_mi_password(p_password_hash text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, pg_temp AS
$$
DECLARE v_usr uuid := app.usuario_actual();
BEGIN
  IF v_usr IS NULL OR app.org_actual() IS NULL THEN
    RAISE EXCEPTION 'Sesión no válida.' USING ERRCODE = '28000';
  END IF;
  INSERT INTO app.credenciales (usuario_id, password_hash)
  VALUES (v_usr, p_password_hash)
  ON CONFLICT (usuario_id) DO UPDATE
    SET password_hash = EXCLUDED.password_hash,
        actualizada_en = now();
END
$$;

CREATE OR REPLACE FUNCTION app.actualizar_configuracion(
  p_afinidad_escala numeric,
  p_zona_margen_pts numeric,
  p_zona_asistentes numeric,
  p_alerta_aforo_pct numeric,
  p_peso_alto numeric,
  p_peso_medio numeric,
  p_peso_bajo numeric
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = app, ops, pg_temp AS
$$
DECLARE v_org uuid := app.org_actual();
BEGIN
  IF v_org IS NULL OR NOT app.tiene_permiso('usuarios') THEN
    RAISE EXCEPTION 'Solo un administrador puede modificar la configuración.' USING ERRCODE = '42501';
  END IF;
  IF p_afinidad_escala <= 0 OR p_zona_margen_pts < 0 OR p_zona_asistentes < 0
     OR p_alerta_aforo_pct <= 0 OR p_alerta_aforo_pct > 100
     OR p_peso_alto <= 0 OR p_peso_medio <= 0 OR p_peso_bajo <= 0 THEN
    RAISE EXCEPTION 'Todos los parámetros deben ser valores positivos válidos.' USING ERRCODE = '23514';
  END IF;

  INSERT INTO app.parametros (organizacion_id, clave, valor) VALUES
    (v_org, 'afinidad_escala', p_afinidad_escala),
    (v_org, 'zona_margen_pts', p_zona_margen_pts),
    (v_org, 'zona_asistentes', p_zona_asistentes),
    (v_org, 'alerta_aforo_pct', p_alerta_aforo_pct)
  ON CONFLICT (organizacion_id, clave) DO UPDATE SET valor = EXCLUDED.valor;

  INSERT INTO ops.pesos_valor_evento (organizacion_id, valor, peso) VALUES
    (v_org, 'alto', p_peso_alto),
    (v_org, 'medio', p_peso_medio),
    (v_org, 'bajo', p_peso_bajo)
  ON CONFLICT (organizacion_id, valor) DO UPDATE SET peso = EXCLUDED.peso;
END
$$;

REVOKE ALL ON FUNCTION app.cambiar_mi_password, app.actualizar_configuracion FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.cambiar_mi_password, app.actualizar_configuracion TO vot_api;
"""

_SQL_DOWN = """
DROP FUNCTION IF EXISTS app.actualizar_configuracion(numeric, numeric, numeric, numeric, numeric, numeric, numeric);
DROP FUNCTION IF EXISTS app.cambiar_mi_password(text);
"""


def upgrade() -> None:
    if context.is_offline_mode():
        op.execute(_SQL_UP)
    else:
        op.get_bind().exec_driver_sql(_SQL_UP)


def downgrade() -> None:
    if context.is_offline_mode():
        op.execute(_SQL_DOWN)
    else:
        op.get_bind().exec_driver_sql(_SQL_DOWN)
