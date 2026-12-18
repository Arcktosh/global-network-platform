# Passkeys, regional settings and infrastructure

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 4. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

This release adds opt-in WebAuthn passkey sign-in, localized regional preferences, a sanitized PNG logo, automated support escalation, deployment templates, bounded load smoke checks and migration readiness. **It does not enable any real crypto gateway, custody, payouts, merchant settlement or payments.** Do not deploy real assets before independent acceptance.

## Upgrade

1. Back up and verify restore using [Practice purchases, statements and support](commerce-and-support.md). Stop HTTP and workers during schema migration.
2. Run `npm ci --ignore-scripts`, `npm run build` and `npm run migrate` with migration-owner credentials. Migration 005 preserves prior financial tables/journal and backfills the session MFA method; existing MFA is retained. Existing members receive en-ZA regional formatting by default.
3. Reapply `db/permissions.sql` and `db/monitor_permissions.sql` as the database owner. Existing mail role grants remain unchanged. Runtime SELECT on migration names permits the readiness check. The server will not start without all required migration names and relevant read grants.
4. Start with `ENABLE_GATEWAY=false`, `ENABLE_PURCHASE_SANDBOX=false`, `ALLOW_UNSCANNED_DEMO=false`. Confirm `/readyz` returns HTTP 200 / true.

## WebAuthn

Passkeys are supported at the exact configured HTTPS APP_ORIGIN (or http://localhost during local development). RP ID is the origin hostname. Changing hostnames can make registered credentials inaccessible. Use a stable public domain and TLS. No passkey private key, authenticator PIN or biometrics are transmitted to the app.

- A user must verify email, enroll the existing authenticator, and authenticate freshly with their password and TOTP before requesting registration options. The server verifies a session-bound single-use, two-minute challenge, expected origin/RP ID, user presence and user verification. Passkeys are discoverable credentials, with attestation set to none. The library verifies the WebAuthn public-key response; credential keys and counters are persisted.
- Enrollment rotates the session and revokes others. Sign-in retains the first password factor. **Once any passkey is enrolled, password + TOTP alone is not accepted for ordinary sign-in.** The user can enroll up to ten keys, including a spare; after password sign-in use an enrolled passkey with local PIN/biometrics. Changes to the passkey list require a current authenticated session and fresh password/TOTP. Removing the last key returns sign-in to TOTP. Both registration and removal generate security notices.
- Recovery requires the existing single-use recovery code after password sign-in, destroys all enrolled passkeys, invalidates sessions and requires TOTP re-enrollment. There is no staff bypass. Lost email, all keys and codes still require externally approved offline identity recovery.
- Staff members may choose to enroll; mandatory staff-wide rollout should be an operational policy after testing and enrollment of spare keys. Existing transaction step-up continues to use the established fresh password/TOTP mechanism and is not switched to WebAuthn authorization. No claims are made of hardware-bound device attestation, phishing-resistant account recovery, or regulatory certification.
- Test platform/security keys across browsers and OSes. Automated integration uses an ephemeral ES256 authenticator; virtual browser authenticator testing is not acceptance on actual devices or synced passkey providers.

## Regional preferences and branding

Owners manage the platform display name, workspace label, default regional format and optional logo. Logo upload accepts only non-interlaced PNG with a 512 × 512 pixel limit and 256 KB file cap; decoding/re-encoding removes ancillary metadata and active content, no SVG or remote URL is accepted. Security notices continue to use the established application identity and exact origin. Users choose their regional locale in Profile & security. en-ZA, en-GB, en-US and af-ZA locale records are in PostgreSQL. Dates use the selected regional format; Afrikaans covers selected navigation, form labels and headings, with English fallback. User-authored content, financial amounts (exact canonical atomic units/decimal strings), legal/security copy, and untranslated pages remain unchanged; complete translations and right-to-left layout remain follow-up work.

## Support escalation and operational jobs

`npm run operations:tick` runs newsletter publication, support first-response escalation and expired-session cleanup. For each open conversation past the first-response target with no reply, it writes one immutable escalation record transactionally, alerts active owners and the eligible assigned support worker; if unassigned or no eligible assignee exists, it alerts the eligible support queue. Staff alerts are accessible in the admin navigation. Generic email is queued according to the staff member's verified-email preferences. No member name, document, conversation body or financial details are sent in escalation email. Concurrent scheduled workers lock rows and cannot duplicate the same first-response escalation.

A conversation has one first-response escalation for its lifetime, not recurring reminders or business-hour escalation. If no eligible staff recipients exist, the monitor exposes an unrouted count for open overdue escalations; resolve staffing manually. Configure and monitor the one-minute scheduler. The previous news-only command is retained; prefer operations:tick and don't schedule both unnecessarily.

## Deployment templates (external database and scanner)

The Dockerfile runs the service as non-root; Compose drops capabilities, uses a read-only root filesystem, loopback port binding and disables all money/demo flags. It assumes a separately provisioned PostgreSQL server and ClamAV daemon reachable from container networking, plus a host TLS reverse proxy (example Caddy configuration). It does not create actual infrastructure, open firewall ports, provision SQL roles, issue certificates or install monitoring integrations. Validate and pin approved image digests before deployment. Requires Docker Engine with Compose v2 and independent TLS/PG client configuration.

Copy the repository to `/opt/global-network-platform` or update the supplied service working directories. Set permissions 0600 on the ignored `deploy/*.env` files. Create **separate** files; never embed credentials in source or a command line. Compose uses host-network-reachable service hostnames, not localhost for external PostgreSQL/ClamAV.

Required web.env and operations.env variables (distinct runtime roles/credentials where applicable):
- DATABASE_URL (restricted gnp_runtime role; verify PostgreSQL TLS hostname/certificate)
- DATA_KEY (same protected 32-byte base64 key)
- APP_ORIGIN (exact public HTTPS origin)
- TRUST_PROXY=true for the single trusted host reverse proxy; CLAMD_HOST/CLAMD_PORT for web

migrate.env: DATABASE_URL or MIGRATION_DATABASE_URL for migration owner; migration script uses the owner only. monitor.env: MONITOR_DATABASE_URL for gnp_monitor. mail.env: DATABASE_URL and MAIL_DATABASE_URL for restricted gnp_mail, DATA_KEY, APP_ORIGIN, MAIL_ENABLED=true and all SMTP settings from [Onboarding, staff roles and email](onboarding.md). These files are secrets and deliberately not provided. Separate roles must be created offline.

```sh
docker compose build
docker compose --profile jobs run --rm migrate
# As the DBA, apply db/permissions.sql, db/mail_permissions.sql,
# db/monitor_permissions.sql using protected administrator credentials.
docker compose up -d web
docker compose --profile jobs run --rm operations
docker compose --profile jobs run --rm monitor
# Once SMTP has been tested:
docker compose --profile mail up -d mail
```

Validate the host Caddy configuration and install TLS for your actual domain; don't use example.invalid. Only publish HTTPS, restrict DB and scanner network exposure, restrict Docker socket/host access. Adapt and install deploy/gnp-operations.{service,timer} and deploy/gnp-monitor.{service,timer} on a reviewed staging host. Systemd's Docker access is privileged; keep the project files and configuration root-controlled on the dedicated host. Enable timers only after manual runs succeed; wire failed units, missing runs, HTTP health, SMTP and backup age into your infrastructure alerts.

## Load and acceptance checks

```sh
LOAD_TEST_CONFIRM=YES LOAD_TEST_URL=http://127.0.0.1:3000 npm run load:check
```

Use on a disposable localhost staging instance only. The bounded script probes health/readiness, static and public session/branding endpoints, max 180 total requests and 16 concurrent workers; it reports errors and measured p95. This is not capacity testing or financial load testing. Check application logs and PostgreSQL query plans under representative authenticated workloads with synthetic identities later.

Acceptance checklist:
- [ ] Deploy in isolated staging with real TLS domain and least-privilege database roles; confirm startup, grants and readiness.
- [ ] Test ClamAV, SMTP delivery/queues, scheduled worker and overdue first response alerts end-to-end.
- [ ] Test passkey enrollment, login, recovery and spare-key enrollment with supported actual browsers/security keys; review account recovery and staff policy.
- [ ] Run controlled authenticated workload tests; validate ledger invariants and external gateway remains off.
- [ ] Perform encrypted backup restoration on a separate disposable server; prove DATA_KEY recovery and inspect permissions, records and ledger checks.
- [ ] Configure offsite backup retention, alerting, incident response, failover and recovery metrics.
- [ ] Obtain independent penetration testing and financial/legal compliance review before live funds.

No automatic deployment, independent penetration test, actual custody reconciliation, physical-device acceptance, or production backup restore is represented by this release.
