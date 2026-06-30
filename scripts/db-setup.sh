#!/usr/bin/env bash
# Idempotent native-PostgreSQL setup for Mytharus (Amazon Linux 2023 / dnf).
# Creates the role + database the server expects and enables localhost password auth.
# Re-running is safe. Requires sudo. For a Docker or Supabase-cloud DB you don't need this — just
# set DATABASE_URL (see .env.example).
#
#   ./scripts/db-setup.sh
#   PG_PASS='a-strong-password' ./scripts/db-setup.sh    # override the default dev password
#
# Afterwards, point the server at it:
#   export DATABASE_URL="postgres://${PG_USER:-mytharus}:${PG_PASS:-mytharus_local_dev}@127.0.0.1:5432/${PG_DB:-mytharus}"
set -euo pipefail

PG_VER="${PG_VER:-17}"
PG_USER="${PG_USER:-mytharus}"
PG_PASS="${PG_PASS:-mytharus_local_dev}"
PG_DB="${PG_DB:-mytharus}"
PGDATA="${PGDATA:-/var/lib/pgsql/data}"

echo "==> Mytharus DB setup: role=$PG_USER db=$PG_DB (pg$PG_VER)"

# 1. install server if missing
if ! command -v initdb >/dev/null 2>&1 && ! rpm -q "postgresql${PG_VER}-server" >/dev/null 2>&1; then
  echo "==> installing postgresql${PG_VER}-server"
  sudo dnf install -y "postgresql${PG_VER}-server"
fi

# 2. initialise the cluster once
if [ ! -f "$PGDATA/PG_VERSION" ]; then
  echo "==> initdb $PGDATA"
  sudo postgresql-setup --initdb
fi

# 3. start + enable
sudo systemctl enable --now postgresql
sudo systemctl is-active --quiet postgresql && echo "==> postgresql active"

# 4. localhost password auth (scram) — flip ident->scram if needed, then reload
HBA="$PGDATA/pg_hba.conf"
if sudo grep -qE '^host\s+all\s+all\s+(127\.0\.0\.1/32|::1/128)\s+ident' "$HBA"; then
  echo "==> enabling scram-sha-256 password auth on localhost"
  sudo sed -ri 's#^(host\s+all\s+all\s+127\.0\.0\.1/32\s+)ident#\1scram-sha-256#; s#^(host\s+all\s+all\s+::1/128\s+)ident#\1scram-sha-256#' "$HBA"
  sudo systemctl reload postgresql
fi

# 5. role + database (idempotent)
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='${PG_USER}') THEN
    CREATE ROLE ${PG_USER} LOGIN PASSWORD '${PG_PASS}';
  ELSE
    ALTER ROLE ${PG_USER} PASSWORD '${PG_PASS}';
  END IF;
END \$\$;
SQL
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='${PG_DB}'" | grep -q 1 \
  || sudo -u postgres createdb -O "${PG_USER}" "${PG_DB}"

# 6. verify the app's connection works
if PGPASSWORD="$PG_PASS" psql -h 127.0.0.1 -U "$PG_USER" -d "$PG_DB" -tAc "select 1" >/dev/null 2>&1; then
  echo "==> OK. DATABASE_URL=postgres://${PG_USER}:${PG_PASS}@127.0.0.1:5432/${PG_DB}"
  echo "    (the server auto-creates its tables on first start)"
else
  echo "!! connection test failed — check $HBA and the password" >&2
  exit 1
fi
