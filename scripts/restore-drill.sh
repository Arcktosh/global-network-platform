#!/usr/bin/env bash
# Never restore over an existing database. Use disposable PostgreSQL host/credentials and a newly created empty DB.
set -euo pipefail
umask 077
: "${RESTORE_DRILL_DATABASE:?Set a unique disposable database name}"
: "${RESTORE_AGE_IDENTITY:?Set protected age identity path}"
: "${PGHOST:?Set disposable database host}"
test "${CONFIRM_DISPOSABLE_RESTORE:-}" = YES || { echo 'Set CONFIRM_DISPOSABLE_RESTORE=YES for disposable target only' >&2; exit 1; }
[[ "$RESTORE_DRILL_DATABASE" =~ ^gnp_restore_[a-zA-Z0-9_]+$ ]] || { echo 'Expected gnp_restore_* database name' >&2; exit 1; }
file="${1:?Provide encrypted backup file}"
test -r "$file"
# create fails if the target already exists; do not drop any existing DB.
createdb "$RESTORE_DRILL_DATABASE"
age --decrypt --identity "$RESTORE_AGE_IDENTITY" "$file" | pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname="$RESTORE_DRILL_DATABASE"
psql --dbname="$RESTORE_DRILL_DATABASE" -X --set ON_ERROR_STOP=on -c 'SELECT count(*) AS applied_migrations FROM schema_migrations;' -c 'SELECT * FROM operations_health;'
echo 'Restore drill completed. Recreate restricted roles/grants and validate encrypted data with the separately protected DATA_KEY before recording acceptance.'
