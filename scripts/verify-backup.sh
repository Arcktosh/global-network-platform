#!/usr/bin/env bash
# Integrity/freshness check of the ciphertext only; SHA-256 is not proof of authenticity or decryptability.
set -euo pipefail
file="${1:?Provide encrypted backup file}"
test -f "$file" && test -s "$file" && test -f "$file.sha256"
IFS= read -r expected < "$file.sha256"
[[ "$expected" =~ ^[a-f0-9]{64}$ ]] || { echo 'Invalid backup checksum' >&2; exit 1; }
actual=$(sha256sum < "$file"); actual="${actual%% *}"
test "$actual" = "$expected" || { echo 'Backup checksum mismatch' >&2; exit 1; }
if [[ -n "${BACKUP_MAX_AGE_HOURS:-}" ]]; then
 [[ "$BACKUP_MAX_AGE_HOURS" =~ ^[1-9][0-9]{0,3}$ ]] || { echo 'Invalid backup freshness limit' >&2; exit 1; }
 now=$(date +%s); modified=$(stat -c %Y -- "$file")
 (( modified <= now && now-modified <= BACKUP_MAX_AGE_HOURS*3600 )) || { echo 'Backup outside required freshness window' >&2; exit 1; }
fi
echo 'Encrypted backup checksum verified.'
