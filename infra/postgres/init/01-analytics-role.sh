#!/bin/sh
# ---------------------------------------------------------------------------
# Creates the read-only analytics role on first PostgreSQL initialisation.
# The analytics FastAPI service must never be able to mutate operational data.
# ---------------------------------------------------------------------------
set -eu

ANALYTICS_DB_USER="${ANALYTICS_DB_USER:-supplysphere_readonly}"
ANALYTICS_DB_PASSWORD="${ANALYTICS_DB_PASSWORD:-readonly-change-me}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${ANALYTICS_DB_USER}') THEN
    CREATE ROLE "${ANALYTICS_DB_USER}" LOGIN PASSWORD '${ANALYTICS_DB_PASSWORD}';
  END IF;
END
\$\$;

GRANT CONNECT ON DATABASE "${POSTGRES_DB}" TO "${ANALYTICS_DB_USER}";
GRANT USAGE ON SCHEMA public TO "${ANALYTICS_DB_USER}";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO "${ANALYTICS_DB_USER}";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO "${ANALYTICS_DB_USER}";
EOSQL

echo "Analytics read-only role ${ANALYTICS_DB_USER} is ready."
