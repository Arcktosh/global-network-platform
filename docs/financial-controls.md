# Financial controls and disaster recovery

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 5. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Integration and release order

Phase 4 PR #3 was merged into the Phase 3 feature branch after PR #2 had already been merged into main. Main therefore lacked Phase 4. This release incorporates the verified Phase 4 tree plus Phase 5, with main as its base. Existing migrations 001–004 and Phase 4 migration 005 retain their original checksums. Apply both missing migrations before deploying the updated application.

The real gateway remains disabled by default; no asset or financial threshold suitable for real money is seeded. Do not enable the gateway or unpause funds as part of this update. The sandbox remains a separate, non-redeemable simulation.

## Financial control model

- Every asset needs an approved, enabled financial policy. Owners propose exact positive atomic-unit per-command and gross rolling 24-hour limits separately for transfers and purchases, an inclusive purchase review threshold, a review/settlement target in hours and a count threshold for recent command activity. Asset amounts never convert to JS floating point. Policies are database rows with revisions. A second owner uses fresh password/TOTP to approve or reject; a stale revision is rejected, and completed decisions cannot be edited.
- Each member command is serialized with the member's existing row lock. It checks the idempotency key, fresh password/TOTP, compliance, fund pause, asset state and current policy. Gross limits count both transfer directions; purchase limits include reserved, failed and declined orders to avoid cycling. Limit failure rolls back ledger and command together. Policy edits serialize against commands using shared/exclusive per-asset advisory locks.
- At or above the threshold, a purchase reserves payment funds and enters a two-person staff review. Staff can see immutable purchase identity, amount, asset/network and destination. Two distinct eligible finance reviewers must approve. Approval is only authorization for dispatch, not settlement. The first reviewer must remain eligible at final review. A rejection before release returns the exact reserve to payment in the same transaction; repeated decisions are rejected. The ledger trigger independently checks order references, exact amounts, account ownership, and review state for purchase postings. Runtime cannot alter the purchase identity or directly update balances.
- Existing queued orders from before migration 006 are treated as unresolved legacy holds, not assumed to be undispatched. No online release, rejection, callback or automatic dispatch is permitted for these orders. Reconcile provider status offline under emergency pause and arrange a separately reviewed migration/remediation; never manually alter balances or delete journals. There is no generic adjustment endpoint.
- New approvals recheck current policy, member verification, asset availability and pause. Provider polling excludes pending/legacy/rejected orders and disabled assets/policies; policy thresholds otherwise apply prospectively as captured at order creation. Lowered purchase maximum or disabled asset/policy blocks undispatched orders and creates an exception. Approved/automatic orders could already be in flight: callbacks for these remain recordable during pause and policy changes; do not release them without provider reconciliation. The provider must implement idempotency, authenticated dispatch/claim and external finality in its own future integration. Internal review never proves custody.
- Roles: owner has policy/review/reconcile/access-review rights; finance operator has order review and existing pause/read; auditor has reconciliation and access review; observer remains read-only. All writes check permissions, current membership of staff role and fresh MFA. Existing staff access changes still use their own dual-control workflow. Passkey-backed sign-in is preserved; financial step-up still uses password/TOTP.

## Monitoring and evidence

Financial governance, financial exceptions and staff access reviews are separate back-office screens.
- Current internal signals include balance/journal mismatch, non-zero net, aggregate holds versus queued orders, missing/incorrect order and deposit postings, unresolved legacy orders, overdue review/settlement, disabled dispatch policy and configurable rolling activity count. The activity signal is a triage indicator only, not an accusation, automated sanctions screening or AML determination. Denied limit attempts are not durably risk-scored. External provider balances, on-chain reconciliation, chain monitoring, fraud/risk scoring, and compliance vendor connection remain future work.
- The scheduled operations worker captures one immutable reconciliation snapshot per UTC day. Authorized staff can capture extra snapshots and append a single acknowledgement with investigation rationale. Acknowledgement does not remove a current exception, change balances or resolve the underlying issue. Snapshots are consistent at the financial-exception query statement; capture includes all findings, while the UI/CSV page through 100 at a time. Export recent audit activity (250 records, cursor available via API) and snapshots through authenticated same-origin routes. Formula-like text is escaped. Financial reports remain sensitive; review export access and retention policies before production.
- The restricted monitor now reads aggregate governance health, fails for integrity issues, overdue/legacy or blocked dispatch and stale snapshots, and reports policy/review queues and activity counts. Run it from the existing deployment timer and route nonzero exits to operational alerts. Configure external monitoring; no real notification delivery is assumed.
- Access reviews capture the effective role, permission set, MFA/passkey state and assignment status of another staff member with a fresh-MFA attestation. Reviewers cannot review themselves or submit stale snapshots. A review requesting remediation does not change access; use staff changes. Review status becomes stale if relevant access changes. Establish a periodic review cadence operationally (there is no automated expiration or mandated periodic schedule in this release).

## Recovery process

The backup host needs PostgreSQL client tools matching or newer than the server, age, sha256sum, protected database credentials, a dedicated backup directory, and the PUBLIC age recipient (never the private key). The example systemd backup timer assumes a separate gnp-backup OS identity, /var/lib/gnp-backups and /etc/gnp/backup.env. Adjust to the actual protected infrastructure and configure monitoring offsite; do not put secrets in Git.

```sh
bash scripts/backup.sh
BACKUP_MAX_AGE_HOURS=26 bash scripts/verify-backup.sh /protected/path/gnp-TIMESTAMP.dump.age
```

Backup produces an encrypted archive plus a SHA-256 sidecar. It never overwrites an existing file and refuses a failed dump/encryption. A missing sidecar means an incomplete/unverified publication; checksum detects accidental modification, not malicious replacement (age authenticated decryption also required). Preserve both in independently protected/offsite storage, with retention and freshness alerts. Manage point-in-time recovery/WAL archiving, recovery time and recovery point objectives independently.

For a drill, use a separate isolated PostgreSQL instance, matching source release and disposable unique gnp_restore_* database. Supply the age private key and original DATA_KEY via protected secrets, separate from the backup. Explicitly set CONFIRM_DISPOSABLE_RESTORE=YES and RESTORE_DRILL_DATABASE, RESTORE_AGE_IDENTITY, PGHOST, PGPORT, PGUSER, PGPASSFILE/PGPASSWORD. Run:

```sh
bash scripts/restore-drill.sh /protected/path/gnp-TIMESTAMP.dump.age
```

This validates ciphertext checksum, creates a new database (fails if it exists), decrypts and restores transactionally, verifies all known migration checksums, internal financial integrity and authenticated decryption of every restored document (including SHA-256/length), MFA record and pending mail payload. It does not log sensitive contents. If there are no encrypted records, the original key cannot be empirically validated. A failed restore is left isolated for inspection; never auto-delete or restore to the live DB. Recreate dedicated roles and grants from db/permissions.sql, mail_permissions.sql and monitor_permissions.sql, verify restricted runtime readiness, validate actual application access, rotate or revoke appropriate sessions/tokens, keep workers/gateway disabled and test operational recovery before authorizing cutover. The CI recovery workflow uses synthetic data and an ephemeral age identity on PostgreSQL 16 to exercise the real dump/restore, checksum tampering, wrong key and no-overwrite behavior. Actual production backup infrastructure, key custody, external recovery and RPO/RTO remain unverified.

## Acceptance evidence and gaps

Run npm test with TEST_DATABASE_URL pointed only at a disposable database; integration tests use a synthetic provider, documents and TOTP secrets. The synthetic test resets fixture counters between independent tests, not in runtime code. Tests cover separate policy approval and immutable policy payload, no-policy denial, transfer and purchase limits, two-person order authorization and early provider callback refusal, DB posting authorization, single rejection/refund, reconciliation snapshots and append-only acknowledgements, activity signals, CSV export and permission boundaries. Previous member, staff, ledger, WebAuthn, communications and sandbox regressions remain.

Local validation: full test suite (8 tests), migration upgrade from Phase 3 through 005/006 with a legacy hold, restricted runtime readiness, Chromium desktop/mobile screens including independent policy approval; restore validation on a separate synthetic database clone, correct/wrong DATA_KEY and checksum tampering. The local environment lacks pg_dump, pg_restore and age; the encrypted archive end-to-end recovery job is defined for CI, not claimed locally exercised. No live funds, production deployment, external custody reconciliation, production capacity test, independent penetration test, physical authenticator or actual SMTP/backup infrastructure acceptance completed.
