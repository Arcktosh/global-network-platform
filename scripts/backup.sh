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
checksum=$(mktemp "$BACKUP_DIR/.gnp-checksum.XXXXXXXX")
trap 'rm -f -- "$tmp" "$checksum"' EXIT
pg_dump --format=custom --no-owner --no-acl | age --recipient "$BACKUP_AGE_RECIPIENT" > "$tmp"
test -s "$tmp"
sha256sum < "$tmp" | cut -d ' ' -f 1 > "$checksum"
# Atomic publication, refuse to overwrite an existing backup.
ln -- "$tmp" "$file"
ln -- "$checksum" "$file.sha256"
bash "$(dirname "$0")/verify-backup.sh" "$file"
echo "Encrypted database backup created: $file"
