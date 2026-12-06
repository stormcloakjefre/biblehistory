#!/usr/bin/env bash
# Load db/schema.sql into a throwaway database and run the Phase 0 scenarios.
# Requires PostgreSQL 16+ with pgvector, and a role allowed to create databases.
#   PGUSER=postgres db/validation/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="rlw_validate_$$"
createdb "$db"
trap 'dropdb --if-exists "$db"; psql -q -d postgres -c "drop role if exists app" >/dev/null 2>&1 || true' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/../schema.sql"
psql -q -v ON_ERROR_STOP=1 -d "$db" -f "$here/scenarios.sql"
