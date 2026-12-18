# Phase 2: membership, account security and operations

This release deliberately leaves the cryptocurrency settlement provider unimplemented. No live assets or merchants are provisioned and financial operations remain disabled/paused by default.

## Upgrade existing installation

1. Back up the database and data encryption key securely; verify restore procedure. Stop the web service and workers during the upgrade.
2. With the migration owner connection, run `npm ci --ignore-scripts`, `npm run build` and `npm run migrate`. Migration 003 is additive except for two deliberate policy changes: existing verified **members** return to pending for reassessment, and new registrations default to newsletter opt-out. Existing admins receive the non-web-assignable owner role. Do not change prior migration files.
3. Reapply `db/permissions.sql` as the database owner for the `gnp_runtime` role. Do not run the HTTP service as the database owner. Configure a separate PostgreSQL `gnp_mail` login and apply `db/mail_permissions.sql` for email processing.
4. Provision at least two trusted owners offline using `npm run admin:create` with distinct identities and strong bootstrap passwords. Owner privileges cannot be assigned, removed or suspended through the web staff UI. Enroll individual authenticators and save recovery codes separately.
5. Configure email delivery in a non-production environment; verify messages, TLS, sender authentication and opt-out before enabling real delivery. Test with synthetic documents and accounts.

## Member onboarding

Registration creates a pending member and a time-limited email verification link. Pending members can sign in, upload documents and contact support. Verification requires email ownership, malware-scanned approved required documents, completion of the active database-driven compliance checklist, a non-escalated risk category, and a decision by an approver other than the reviewing staff member. Review notes and evidence references are internal; user alerts are generic.

The compliance queue supports review submissions, approval, decline and return for additional information. Only a separate approver can activate verified membership. A submitted assessment is bound to identity details and required document policy/evidence so changed data requires resubmission. Changing the required compliance checks invalidates financial eligibility until a matching approved case exists. Elevated/high risk requires specialist procedures outside this workflow and cannot be approved by the ordinary path. New risk levels/checks are configurable; historical check wording and risk definitions are not overwritten.

**Important:** this is manual case management, not an automated identity verification, sanctions/PEP database, KYC/AML compliance program or licensing determination. The selected reviewer must record references to externally obtained evidence via approved processes. Do not put personal documents, full identifiers, or secrets into evidence reference fields.

## Role separation

The permissions catalogue and role assignments are stored in PostgreSQL. The UI exposes only authorized pages, and the API independently enforces capabilities. Seed roles: owner, document reviewer, compliance reviewer, compliance approver, support specialist, communications editor, finance observer, finance operator and auditor. Owner has all capabilities, but cannot approve their own compliance recommendation or staff request.

Staff invitations, role changes, suspension/reactivation require two different owners with fresh password and TOTP step-up. Staff acceptance uses a signed-in-independent single-use email invitation and mandatory MFA enrollment before privileged access. Existing member emails cannot be promoted automatically. Suspension and role changes invalidate target sessions. Distinct human owners and independent devices are essential; no shared owner accounts. Custom roles and owner changes require controlled offline database provisioning.

## Account protection and recovery

- Token requests return generic responses; tokens are random, stored hashed, expire (24h verification; 30min reset; 48h staff invitation) and can be consumed once.
- Resetting/changing a password invalidates all prior sessions and outstanding reset links. Email reset does not disable MFA.
- Authenticators provide eight individually single-use recovery codes upon enrollment or rotation. A password sign-in plus recovery code creates a limited recovery-only session; it revokes existing sessions, cannot access funds/admin/member screens, and requires a new authenticator before ordinary access resumes. Old codes are invalidated after replacement. Existing MFA users should generate recovery codes in Profile & security.
- Users can inspect active sessions and revoke others. Idle expiry is 30 minutes, absolute 8 hours, incomplete MFA sign-in 5 minutes. DB-backed per-account attempt counters complement process-local IP limits. Monitor and clean expired tokens/sessions/throttle rows on an appropriate retention schedule.
- Lost email and all MFA recovery codes require a separately approved offline identity recovery procedure; there is deliberately no admin button to bypass MFA. Use an independent security review and phishing-resistant MFA before live funds.

## SMTP delivery

Set `MAIL_ENABLED=true`, `MAIL_DATABASE_URL` and (for the worker only) `DATABASE_URL` to the restricted **gnp_mail** login. Provide `DATA_KEY` (required to decrypt queued message payloads), `APP_ORIGIN`, `NODE_ENV`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`. Use port 465 for implicit TLS or a provider's TLS-enforced STARTTLS port; plaintext SMTP and invalid TLS certificates are rejected. Never expose SMTP credentials to the web service. Run the worker separately via:

```sh
npm run mail:worker
```

The worker uses PostgreSQL lease-based claim/retry, exponential backoff (six attempts), deterministic message IDs, and send-time eligibility checks for reset/verification/invite/newsletter and optional notices. Token-bearing email payloads are encrypted at rest and cleared after accepted SMTP delivery, cancellation or terminal failure. HTTP database credentials cannot read the queued payload column; the worker cannot read passwords, MFA secrets or uploaded documents. Staff can view delivery status without recipients, bodies or token material. SMTP accepted is not proof of mailbox delivery; a crash after provider acceptance can cause a duplicate (same message ID) and no live bounce/webhook integration is implemented. The worker must be monitored separately. Unsent expired links are cancelled at send-time and a replacement can be requested after the cooldown.

Members manage email preferences for operational notifications separately from newsletter subscription. Newsletter email requires verified email, active subscription and opt-in, and is checked again before sending. Security notifications cannot be disabled. Email delivery is disabled by default and no SMS provider is configured.

## Acceptance

Test with a disposable PostgreSQL database and synthetic provider/scanner/transport. Integration tests cover one-time tokens and reset revocation, recovery-only session, expired/consumed links, separate staff approval and permission checks, changed compliance evidence and checks, mail privacy/queue dispatch, and the existing funds ledger regressions. No actual network screening, email service or custody provider has been certified.

Migration 004, synthetic commerce, support SLA, scheduled publication, statements, monitoring and backup runbooks: see [PHASE3.md](PHASE3.md).

For WebAuthn, branding, regional preferences, escalation scheduler, readiness probe and Docker deployment templates, see [PHASE4.md](PHASE4.md).

## Phase 5 governance and recovery

Apply missing migrations 005 and 006 and reapply all restricted grants before starting. Keep funds paused and the gateway disabled. Never assume legacy queued orders were not dispatched; they are locked for offline provider reconciliation. See [PHASE5.md](PHASE5.md) for policy decisions, evidence and recovery drills. Daily reconciliation snapshots are produced by the operations timer; monitor governance_health through the restricted monitor. The encrypted backup now includes a checksum sidecar and optional freshness check; the isolated restore verifier checks exact schema, financial integrity and encrypted records. Provision the backup service separately, provide public age recipient and protected credentials, and verify actual recovery before launch.

## Phase 6 assurance operations

Apply migration 007, reapply grants, and run the operations and monitor timers with the matching version. Review the current assurance policy and queues before deployment. Retention removal is off initially; do not enable it without approved legal retention/hold procedures. The verifier authenticates retained documents and protected privacy/incident fields, including after restore. Review the complete [Phase 6 acceptance and operational runbook](PHASE6.md), especially restoring older copies that may contain previously removed payloads.
