# Deployment, monitoring and acceptance

[Documentation](README.md) · [Security](../SECURITY.md)

## Release scope

Run commands from the repository root. For a developer checkout, use [local setup](development.md). For the hosted build, see [Express on Vercel](architecture.md#hosted-builds).

The Compose release targets a single Linux host behind one HTTPS reverse proxy with external PostgreSQL, ClamAV and optional SMTP. It forces the gateway, internal transfers, unscanned demo uploads and practice purchases off. Funds must already be paused. No live custody, automatic payout or external settlements are enabled. The CI release runs only against synthetic data.

### Deploy during a maintenance window

1. Use the reviewed revision on a host with Docker Compose v2 supporting `up --wait`, Bash, flock and GNU stat. Make a protected backup and verify the restore procedure in [Financial controls and disaster recovery](financial-controls.md). Record the current image ID and database migration level. Pause the operations and monitoring timers and take the web service out of rotation while applying migrations. Keep SMTP delivery separate.
2. Provision three distinct restricted logins named `gnp_runtime`, `gnp_mail` and `gnp_monitor` plus the migration owner. The automated path expects direct grants without inherited roles. Put the five environment files described in [Passkeys, regional settings and infrastructure](infrastructure.md) under deploy, owned by the release operator with mode 600 or 400. Leave mail.env empty when the mail service is unused. Use the same database, HTTPS APP_ORIGIN, DATA_KEY and TRUST_PROXY=true for web and operations. Keep GATEWAY_SECRET empty. Give the migration job only its migration connection. Protect the host, Docker socket and reverse proxy. Configure ClamAV privately and verify scanning separately.
3. Run `bash scripts/release.sh --build-only` for a build without database changes, or `bash scripts/release.sh` to deploy. The latter builds a timestamped image, applies pending migrations through 013 and reapplies the permission files. It checks the web, operations and monitor environments, waits for web readiness on loopback port 3000 and then tags the candidate as local for scheduled jobs. It does not start the mail service. The host lock excludes concurrent release scripts on that checkout.
4. Run the maintenance jobs and inspect their results before resuming the timers. A new database has a stale worker heartbeat until the first successful run. Operations can publish scheduled newsletters and queue notifications.

```sh
docker compose --profile jobs run --rm --no-deps operations
docker compose --profile jobs run --rm --no-deps monitor
curl --fail --silent --show-error http://127.0.0.1:3000/readyz
```

5. Verify public HTTPS and forwarded client addresses, user login and MFA, manual upload review, real scanner quarantine, queue delivery, signed alert receipt and backup freshness in the target environment. Check the deployed image digest, role assignments and staff approval before routing users. See [Privacy, compliance and incident response](privacy.md) for reconciliation of older backups and privacy removals.

A release can apply migrations before a later check fails. Every migration is a separate transaction. The grants are then applied together. The script does not reverse schema changes or restore the previous container on failure. Keep traffic and timers paused, inspect the failing step, and retry with a corrected compatible image. Recover from a verified isolated restore only with a reviewed write reconciliation and cutover plan. Never erase the old primary during investigation. The runtime checks the exact migration names and SHA-256 checksums. A successful key sample authenticates one MFA secret. When none exists the release logs key_sample_verified=false. Verify key custody separately. The full restore verifier checks retained encrypted records.

## Monitoring and escalation

The operations worker records a completion time after its final step. A new heartbeat policy starts at five minutes for the existing one-minute schedule. The monitor reads aggregate data in a single read-only, repeatable-read transaction. The back office Operations screen uses the same evaluation. The monitor login can call a fixed aggregate function for assurance metrics without read access to member records or policy proposals.

The deployment owner maintains thresholds and severities in monitor_rules and the interval in operations_heartbeat.stale_after. Thresholds are inclusive. Missing or weakened critical rules for ledger mismatches, integrity exceptions, worker staleness or reconciliation staleness cause a monitoring failure. The code limits external metrics to known aggregate fields. Queue delays, overdue incidents and privacy requests, authentication activity and support escalation gaps have starter rules in migration 008. Review thresholds and route critical events to the on-call team. Investigate financial exceptions under pause and reconcile underlying evidence before clearing them.

Optional deploy/monitor.env values must be set together.

- ALERT_WEBHOOK_URL is an operator-controlled HTTPS endpoint without embedded credentials or fragments. Redirects are refused.
- ALERT_SOURCE is a stable unique environment name using 1–64 letters, digits, hyphens or underscores.
- ALERT_SIGNING_KEY is a separate, random 32-byte base64 key shared only with the receiver.

Each POST contains version 1, source, a UUID id, a Unix timestamp string and an alerts array of metric, severity, count and threshold. Verify X-GNP-Signature as lowercase hexadecimal HMAC-SHA256 over X-GNP-Timestamp, a literal period and the exact request bytes. Use a constant-time comparison, check the body timestamp and expected source, reject stale samples and deduplicate by source and id. Retries reuse the same signed body. Return 2xx for an accepted duplicate. Reconcile the latest complete active set per source and metric. An empty set is a clean heartbeat. A monitor_unavailable sample signals loss of visibility and must preserve previously active alerts. Alert independently on missing heartbeats, failed delivery and host timer failure. No automatic financial action is triggered.

The monitor logs aggregate JSON. Exit 0 indicates a clean sample, 1 indicates active alerts or an unavailable sample, and 2 indicates invalid delivery configuration or delivery failure. Delivery makes at most three attempts with four-second timeouts for network failures, 429 and server errors. There is no durable webhook queue. Without receiver settings it runs locally. Real paging, escalation ownership and acknowledgement are external acceptance items.

## Repeatable acceptance

- Run `npm ci --ignore-scripts` and `npm test` with TEST_DATABASE_URL pointing at an empty, disposable PostgreSQL cluster with a test owner. Integration creates roles and synthetic accounts. Never use a shared or live database. The ledger test runs 120 opposing postings with 12 workers, followed by 20 competing debits against funds sufficient for ten. It asserts exactly 130 committed postings, ten insufficient-funds errors, the exact balances and restored starting distribution. The reported p95 includes database contention and expected failures. It is a synthetic measurement.
- After integration on that same disposable cluster, run `CONFIRM_DISPOSABLE_BROWSER=YES npm run test:browser` using the loopback test login. It creates a new database, exercises repeated migration and grants, restricted deployment checks, monitoring, browser MFA, independent responses, incidents, keyboard navigation, language changes and mobile width. Dispose of the entire test cluster afterwards. The language regression test covers fixed labels passed to shared UI helpers. Some paragraphs, server messages and dynamic values retain English. Native-language review remains outstanding.
- GitHub build CI starts the Compose stack on an isolated runner network and executes operations, monitoring and a bounded HTTP load probe. The separate recovery workflow checks encrypted restore and HTTP access with restricted credentials.
- Run `bash scripts/failover-drill.sh` as an unprivileged user on an isolated test machine with PostgreSQL server and client tools, including pg_basebackup, on PATH. This creates two disposable socket-only clusters, replicates the synthetic database, waits for a post-backup marker, stops the primary and promotes the replica. It compares journal evidence, checks internal reconciliation, verifies a write and authenticates an encrypted sample before checking HTTP readiness, branding, anonymous admin denial and gateway disablement. Cleanup removes only the generated cluster directories. The elapsed time excludes setup and catch-up. This exercise covers a planned switchover. Real host loss, replica lag, external fencing, DNS routing, production capacity and recovery objectives require separate testing.
- Before accepting production traffic, record the reviewed commit, environment, responsible reviewers, consented user acceptance results, alert delivery, backup evidence, deployment rollback and independent security review. No external penetration test or certification is provided by the automated suite.
