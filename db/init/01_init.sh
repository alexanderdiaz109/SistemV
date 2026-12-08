#!/usr/bin/env bash
set -euo pipefail

APP_DB_PASS="${VOT_APP_PASSWORD:-vot_dev_pass}"
SEED_DEV="${SEED_DEV:-true}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  DO \$\$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'vot_app') THEN
      CREATE ROLE vot_app LOGIN PASSWORD '${APP_DB_PASS}';
    END IF;
  END
  \$\$;
  CREATE DATABASE vot_campana;
  CREATE DATABASE vot_gobierno;
EOSQL

setup_db() {
  local db_name="$1"
  local espacio="$2"

  echo "Inicializando base ${db_name} (espacio=${espacio})..."
  for f in /schema/00_base.sql /schema/01_referencia.sql /schema/02_app.sql /schema/03_ops.sql /schema/04_seguridad.sql /schema/05_auth.sql; do
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" -f "$f"
  done

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" <<-EOSQL
    INSERT INTO app.instancia (espacio) VALUES ('${espacio}');
    GRANT vot_api TO vot_app;
EOSQL

  echo "Cargando catálogo de municipios de Yucatán en ${db_name}..."
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" -f /catalogo_municipios.sql

  if [ "$SEED_DEV" = "true" ]; then
    echo "Cargando seed_dev.sql en ${db_name}..."
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" -f /seed_dev.sql
  fi
}

setup_db "vot_campana" "campana"
setup_db "vot_gobierno" "gobierno"
