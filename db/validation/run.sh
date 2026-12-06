#!/usr/bin/env bash
# Apply every migration in db/migrations to a throwaway database and run the
# validation scenarios. Requires PostgreSQL 16+ with pgvector and a role that
# may create databases and roles (e.g. PGUSER=postgres).
#   PGUSER=postgres db/validation/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="rlw_validate_$$"
createdb "$db"
trap 'dropdb --if-exists "$db"; psql -q -d postgres -c "drop role if exists app" >/dev/null 2>&1 || true' EXIT
for f in "$here"/../migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$f"
done
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/scenarios.sql"
