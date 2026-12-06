#!/bin/sh
# Runs once, when the database volume is first created (postgres image init).
# Creates the restricted role the API connects as. Migrations grant its privileges.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$RLW_APP_PASSWORD" <<'SQL'
create role rlw_app login password :'app_password';
SQL
