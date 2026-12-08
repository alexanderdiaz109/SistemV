"""Esquema inicial completo (00_base.sql a 05_auth.sql)

Revision ID: 0001_esquema_inicial
Revises:
Create Date: 2026-12-07
"""
from __future__ import annotations

from pathlib import Path

import sqlalchemy as sa
from alembic import context, op

revision = "0001_esquema_inicial"
down_revision = None
branch_labels = None
depends_on = None

_SQL_FILES = (
    "00_base.sql",
    "01_referencia.sql",
    "02_app.sql",
    "03_ops.sql",
    "04_seguridad.sql",
    "05_auth.sql",
)


def upgrade() -> None:
    if not context.is_offline_mode():
        conn = op.get_bind()
        existe = conn.execute(sa.text("SELECT to_regclass('app.instancia')")).scalar()
        if existe is not None:
            # Base ya inicializada por db/init/01_init.sh
            return

    schema_dir = Path(__file__).resolve().parents[3] / "db" / "schema"
    for fname in _SQL_FILES:
        sql = (schema_dir / fname).read_text(encoding="utf-8")
        if context.is_offline_mode():
            op.execute(sql)
        else:
            op.get_bind().exec_driver_sql(sql)


def downgrade() -> None:
    for schema in ("audit", "ops", "app", "electoral", "geo", "catalogo"):
        stmt = f"DROP SCHEMA IF EXISTS {schema} CASCADE"
        if context.is_offline_mode():
            op.execute(stmt)
        else:
            op.get_bind().exec_driver_sql(stmt)
