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
root=$(cd -- "$(dirname -- "$0")/.." && pwd)
bash "$root/scripts/verify-backup.sh" "$file"
test -r "$root/dist/scripts/verify-restore.js" || { echo "Run npm run build before the restore drill" >&2; exit 1; }
: "${DATA_KEY:?Supply the separately protected original data key for the isolated drill}"
# create fails if the target already exists; do not drop any existing DB.
createdb "$RESTORE_DRILL_DATABASE"
age --decrypt --identity "$RESTORE_AGE_IDENTITY" "$file" | pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname="$RESTORE_DRILL_DATABASE"
PGDATABASE="$RESTORE_DRILL_DATABASE" node "$root/dist/scripts/verify-restore.js"
echo 'Restore validation passed. Target remains isolated. Recreate restricted roles/grants and validate application startup before recording deployment acceptance.'
