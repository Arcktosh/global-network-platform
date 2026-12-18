# Practice purchases, statements and support

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 3. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Upgrade

Back up and test restoration before deployment. Stop the application and workers, run `npm ci --ignore-scripts`, `npm run build` and `npm run migrate` as documented in [Onboarding, staff roles and email](onboarding.md), then reapply `db/permissions.sql` as the migration owner. Migration 004 adds tables, grants and support metadata; it does not alter live balances or existing journal records. Old threads receive the initial Normal priority and first-response due date; historical first response is derived from the first staff message.

## Practice purchase lifecycle

Use a **disposable non-production database and synthetic identities**. Set `ENABLE_PURCHASE_SANDBOX=true`, with `ENABLE_GATEWAY=false` and a non-production NODE_ENV. The service refuses to start if sandbox mode is enabled in production or with the gateway enabled. Do not point a development instance at a production database.

The separate practice wallet issues non-redeemable integer credits once from the database-managed sandbox policy (default 10,000). The sandbox commerce operator or an owner manages practice merchants and products, with no blockchain address or real asset identifiers. The member transfers synthetic credits between vault/payment, confirms the current price, reserves payment, cancels a held order or opens a dispute after simulated settlement. Staff can simulate settlement or release the hold, then approve a full synthetic refund or deny a dispute. Price/merchant snapshots remain on orders; price changes invalidate stale requests. An immutable journal, wallet-level serialization, unique command keys and non-negative balances prevent duplicate issuance, duplicate settlement and spending credits twice. Synthetic credits cannot enter the actual financial journal or be withdrawn or redeemed.

**Live provider and merchant provisioning, on-chain settlement/refunds, chargebacks, partial refunds and real custody reconciliation remain deferred.** The simulated operations are not a production financial authorization flow. Actual financial commands still use the existing step-up authentication and paused/gateway controls.

## Statements and reconciliation

Member statements use inclusive UTC dates and a consistent read snapshot, with opening/credit/debit/closing totals per asset/account and CSV journal export. Reports limit periods to 366 days and 10,000 member movements. Admin ledger reports compare stored account balances to journal-derived totals and provide period opening/movement/closing/current balance with mismatch counts. CSV fields are quoted and formula-like text neutralized. These are internal accounting reports, not proof of external custody or formal legal/tax statements. Negative custody offset is an accounting convention.

## Support and communication

Support specialists assign conversations to active staff with support access, choose a configured priority, see first-response deadlines and overdue cases, and record staff-only notes. Owners manage priorities and response targets; deadlines use elapsed hours from the original conversation creation, not business-hour calendars. The default priority is the first active item by sort order. Assignment is coordination metadata, not a private conversation access restriction: authorized support staff can read all support tickets. Escalation is visible in the queue/monitor, not automatically delivered to a pager.

Communications editors can schedule newsletters for a future date (converted to UTC). A scheduled draft must be unscheduled before editing. Run the publisher every minute with the ordinary restricted HTTP database credentials; it queues subscriber email via the existing outbox in the same transaction as publishing. Concurrent workers skip locked rows and cannot publish twice. Each run processes up to 50 drafts.

```sh
npm run news:publish
```

Targeted in-app operational announcements allow all active, pending, or verified members, with an audience count preview and transactionally recorded actual recipient count. They are not promotional email campaigns; recipients must not be targeted with unsolicited marketing. Announcement retries use a unique request key. Audience definitions are stored in PostgreSQL and controlled offline. Newsletter subscription and email preference controls are unchanged. Owners can manage the display name and member workspace label; locale translations, logo upload and full white-label styling are not implemented.

## Backup, restore and monitoring

Use a separate backup host with least-privilege backup credentials (read all required application tables including encrypted content), PostgreSQL client tools matching the server, and age encryption. Use protected PG credentials via `PGPASSFILE`, never a password in a command line or repo. Establish the normal PostgreSQL TLS policy. Keep the matching age private key and the application DATA_KEY separately protected; they are both required to restore an application installation.

```sh
# Example scheduled job environment, not actual secrets:
export PGHOST=db.internal PGPORT=5432 PGUSER=gnp_backup PGDATABASE=gnp
export PGPASSFILE=/secure/backup.pgpass
export BACKUP_DIR=/secure/gnp-backups
export BACKUP_AGE_RECIPIENT='<age public recipient>'
bash scripts/backup.sh
```

The script streams a consistent custom-format pg_dump through age without plaintext disk output and publishes a completed encrypted file atomically; failures do not publish a backup. Set your own retention and offsite immutable storage policy. A database dump excludes cluster roles, grants, server settings, encryption keys, deployment files and point-in-time WAL archives. Restore those separately through approved procedures.

Restore only on a disposable PostgreSQL host using unique new database name beginning `gnp_restore_`. Never run against your production database host.

```sh
export PGHOST=disposable-db.internal PGUSER=restore_operator
export RESTORE_DRILL_DATABASE=gnp_restore_drill1
export RESTORE_AGE_IDENTITY=/secure/restore-key.txt
export CONFIRM_DISPOSABLE_RESTORE=YES
bash scripts/restore-drill.sh /secure/gnp-backups/gnp-YYYYMMDDTHHMMSSZ.dump.age
```

Provision an offline-created `gnp_monitor` LOGIN (no other role memberships) and apply `db/monitor_permissions.sql`. Set `MONITOR_DATABASE_URL` with this role. The monitor reads aggregate counts only, including unmatched ledger accounts, queued/failed/overdue email, overdue newsletters, overdue support and queued real orders. Schedule `npm run monitor` and alert on nonzero exit, missed scheduled runs, old backup age and HTTP health failures. The monitor exits nonzero for ledger mismatches or overdue scheduled mail/publication; actual external custody, SMTP delivery, backup storage and worker process health require infrastructure monitoring.

Backup and restore scripts require age/pg_dump/pg_restore on the deployment host. Shell syntax and failure behavior can be checked locally; actual infrastructure scheduling, backup retention, offsite replication, key recovery and restore drill must be validated before production. No penetration testing or legal compliance certification is implied.
