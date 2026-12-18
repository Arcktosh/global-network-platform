#!/usr/bin/env bash
# Two new private Unix-socket clusters. No external database target is accepted.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSFILE PGPASSWORD PGDATA
export MIGRATION_DATABASE_URL="" ENABLE_PURCHASE_SANDBOX=false ALLOW_UNSCANNED_DEMO=false
work=$(mktemp -d /tmp/gnp-drill.XXXXXXXX)
export PGHOST="$work" PGUSER=test PGDATABASE=postgres PGPORT=55171 PGCONNECT_TIMEOUT=4
if ! command -v initdb >/dev/null; then export PATH="$(pg_config --bindir):$PATH"; fi
cleanup() {
  for dir in replica primary; do
    if test -e "$work/$dir/postmaster.pid"; then
      pg_ctl -D "$work/$dir" -m immediate -w stop || return 1
    fi
  done
  rm -rf -- "$work"
}
trap cleanup EXIT
initdb -D "$work/primary" -U test -A trust --no-locale -E UTF8 >/dev/null
start_cluster() {
  pg_ctl -D "$work/$1" -o "-c listen_addresses='' -c unix_socket_directories=$work -p $2" -l "$work/$1.log" -w start
}
sql() { psql -X -qAt --set ON_ERROR_STOP=on -c "$1"; }
start_cluster primary 55171
export TEST_DATABASE_URL="postgres://test@localhost:$PGPORT/postgres?host=$work"
# Run the full synthetic fixture to exercise the same ledger, roles and encrypted data.
npm run test:integration
pg_basebackup -D "$work/replica" -R -X stream --checkpoint=fast
start_cluster replica 55172
[[ $(PGPORT=55172 sql 'SELECT pg_is_in_recovery()') == t ]]
# Commit a marker AFTER the snapshot, then wait until replay covers its commit record.
sql "CREATE TABLE drill_marker(id int PRIMARY KEY); INSERT INTO drill_marker VALUES (1)"
lsn=$(sql 'SELECT pg_current_wal_flush_lsn()')
for ((i=0;i<60;i++)); do
  replay=$(PGPORT=55172 sql "SELECT pg_last_wal_replay_lsn()>='$lsn'::pg_lsn")
  [[ "$replay" == t ]] && break
  sleep 1
done
[[ "$replay" == t ]]
evidence="SELECT count(*)::text||':'||md5(string_agg(id::text||':'||amount::text||':'||debit_id::text||':'||credit_id::text,',' ORDER BY id)) FROM journal"
before=$(sql "$evidence")
[[ -n "$before" ]]
# Fence the primary before promotion. Neither instance listens on TCP.
started=$SECONDS
pg_ctl -D "$work/primary" -w -m fast stop
export PGPORT=55172
pg_ctl -D "$work/replica" -w promote
[[ $(sql 'SELECT pg_is_in_recovery()') == f ]]
[[ $(sql 'SELECT count(*) FROM drill_marker') == 1 ]]
[[ $(sql "$evidence") == "$before" ]]
[[ $(sql 'SELECT integrity_exceptions FROM governance_health') == 0 ]]
sql 'INSERT INTO drill_marker VALUES (2)'
export DATA_KEY=$(node -e "console.log(Buffer.alloc(32,5).toString('base64'))")
DATABASE_URL="postgres://gnp_runtime@localhost:$PGPORT/postgres?host=$work" node dist/scripts/recovery-smoke.js
echo "Planned switchover and application checks completed in $((SECONDS-started)) seconds"
