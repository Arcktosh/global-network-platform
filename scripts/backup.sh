#!/usr/bin/env bash
# Run on the trusted backup host. PostgreSQL connection via PGHOST/PGPORT/PGUSER/PGDATABASE/PGPASSFILE.
# age recipient is a public encryption key; keep the matching private key offline.
set -euo pipefail
umask 077
: "${PGDATABASE:?Set the database name}"
: "${BACKUP_DIR:?Set an existing protected backup directory}"
: "${BACKUP_AGE_RECIPIENT:?Set an age public key recipient}"
test -d "$BACKUP_DIR" && test -w "$BACKUP_DIR"
command -v pg_dump >/dev/null
command -v age >/dev/null
stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="$BACKUP_DIR/gnp-$stamp.dump.age"
tmp=$(mktemp "$BACKUP_DIR/.gnp-backup.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
pg_dump --format=custom --no-owner --no-acl | age --recipient "$BACKUP_AGE_RECIPIENT" > "$tmp"
test -s "$tmp"
# Atomic publication, refuse to overwrite an existing backup.
ln -- "$tmp" "$file"
echo "Encrypted database backup created: $file"
