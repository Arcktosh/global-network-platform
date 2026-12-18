# Security model and release gates

[Documentation](docs/README.md) · [Request handling](docs/architecture.md) · [Route and permission reference](docs/api.md)

## HTTP and service boundaries

- Register HTTP methods, paths and middleware in `src/api/`. Keep queries and business decisions inside server services. Never import a server service into browser code.
- Use the protected adapter for authenticated traffic. It rejects a missing authentication guard even when a valid session cookie is present. The MFA challenge, guest and signed provider adapters have separate access rules.
- Session identity comes from the server. A service must validate input, scope each resource to the authorized actor and repeat sensitive checks inside the transaction. A TypeScript type does not validate a request or authorize an operation.
- Review changes to the generated access table alongside the service implementation. Exercise denied roles, interrupted MFA, duplicate commands and changed permissions. Run the disposable database and browser suites before release.

## Implemented boundaries

- Parameterized SQL, server-derived ownership, separate member/admin access, MFA required for admin actions and per-command password/TOTP approval; replay counter held under row lock.
- Memory-hard scrypt password hashing with random salts, opaque hashed session tokens, HttpOnly/SameSite cookies (Secure in production), session expiry/rotation, origin and CSRF checks, CSP and security headers, request-size and process-local rate limits.
- AES-256-GCM with resource-specific associated data for document bytes and MFA secrets. Store the key independently from PostgreSQL; metadata and profile fields are not application-encrypted and must receive database/storage encryption and access controls.
- Upload MIME-signature/MIME allowlist/size limits, scan and quarantine, encrypted storage outside public HTTP directory, attachment-only download after authorization. Real ClamAV and parser/sanitization controls must be validated.
- Exact atomic amounts via NUMERIC(38,0) / strings, deterministic account locking in a database trigger, non-negative member balances, constrained posting topology, immutable journal/audit triggers, command/event/transfer deduplication and atomic settlement.
- No admin balance editing or browser-controlled crypto destinations. Assets, merchants and payment destinations provisioned offline; database credentials and secrets must be separated.

## Phase 2 security additions

- Database-backed staff capability roles; separate owner approval for non-owner staff invites, role changes and suspension. Staff permission is checked on each request, and approved access changes revoke previous sessions.
- Email verification and password reset use hashed, expiring one-time tokens; reset preserves existing MFA and revokes sessions. One-use recovery codes permit only authenticator reenrollment, not ordinary account access.
- Independent compliance reviewer and approver, required check and risk configuration, identity/document fingerprints, and active policy revalidation. Manual assessments do not constitute automated KYC or AML screening.
- Encrypted durable SMTP queue, retry and send-time opt-in checks; separate restricted mail database login with no password, MFA or document access. SMTP accepted does not prove delivery.

## Before live launch (blocking)

1. Select a regulated custody/settlement provider, implement and independently test its gateway, canonical token identifiers, finality/reorg handling, fees, reconciliation against actual reserves, duplicate broadcast prevention, order claims and uncertain-state handling.
2. Confirm licensing and legal classification in every supported jurisdiction, KYC/AML/sanctions screening, consumer disclosures, privacy/data retention obligations and incident reporting. Manual document approval is not a complete KYC/AML program.
3. Independently review the implemented email verification, password reset/change, session revocation, backup-code recovery and staff controls. Design offline recovery for loss of every factor; deploy phishing-resistant MFA and stronger transaction-bound approval for financial and privileged users.
4. Use independent least-privilege service roles (including dedicated ledger/gateway writer), controlled asset/merchant changes with dual control, deployment-time role grants, shared distributed abuse controls, per-user velocity/amount limits, fraud review and alerting. The current HTTP process trusts one database identity and one gateway secret.
5. Deploy TLS/mTLS, WAF/ingress limits, managed secrets/KMS and key rotation, segregated network access, real malware scanner and DLP, audit export to write-once external storage, monitoring and backups with restore drills. Restrict direct database access; DB owners can alter triggers or truncate tables.
6. Review identity data handling, deletion/retention schedules and audit access. Persisted documents use PostgreSQL bytea; assess storage cost and move to independently encrypted private object storage if necessary.
7. Run CI against supported PostgreSQL, penetration testing, concurrency/failover/retry and recovery exercises, end-to-end browser acceptance, gateway sandbox settlement and independent security audit. This repository is an engineering starting point, not certified custody infrastructure.

Report suspected vulnerabilities privately to the repository maintainer; do not publish secrets or personal data in issues.

Phase 3 adds an isolated non-production purchase sandbox; it is mutually exclusive with production/gateway mode. It is not a real-funds control or external custody system. See [Practice purchases, statements and support](docs/commerce-and-support.md) for required deployment validation.

Phase 4 adds origin/RP-bound WebAuthn sign-in with mandatory user verification after optional enrollment, session-bound consumed challenges, and recovery that revokes registered passkeys. Existing TOTP financial step-up and recovery controls remain; this is not certified production security. See [Passkeys, regional settings and infrastructure](docs/infrastructure.md).

Phase 5 adds server-controlled exact atomic-unit limits, independent policy decisions, two distinct staff reviewers for high-value purchases and database order-posting checks. Legacy queued orders fail closed. Reconciliation acknowledgements are immutable evidence, not balance corrections; access attestations cannot grant privileges. See [Financial controls and disaster recovery](docs/financial-controls.md) for limits, trust boundaries and remaining provider/custody and production security acceptance.

Phase 6 adds dated compliance approvals with fail-closed expiration, versioned dual-controlled assurance policy, scheduled reviews, restricted privacy/incident roles, authenticated encryption of privacy and incident case text, preservation holds and narrow denied-document payload removal. Completed ticket decisions and compliance results cannot be rewritten by the runtime role. See [Privacy, compliance and incident response](docs/privacy.md) for controls, trust boundaries, retention and restore limitations, and remaining production security acceptance.

## Phase 11 security and production readiness review

**Release assessment — suitable for isolated acceptance with synthetic balances. Real-funds release remains blocked.** This is an implementation review and automated verification of application controls. Independent security assessment and operating-environment acceptance remain outstanding.

| Area reviewed | Controls and test evidence | Remaining production work |
| --- | --- | --- |
| Identity and sessions | Session ownership, CSRF and MFA checks remain in the request pipeline. Recovery revokes device delivery registrations and invalidates pending payment proposals. | Confirm identity proofing, support procedures, passkey recovery, distributed throttling and staff access recertification on the intended deployment. |
| Money movement | Duplicate command keys, ordered row locks, verified counterparties, spending controls, fee authorization and immutable postings. Automated tests cover concurrent requests, a blocked joint debit, rollback and duplicate retries. | Separate the financial writer from the general runtime. Verify actual reserves, provider settlement, chain finality and reversal handling before accepting funds. |
| Delegation and succession | Consent, named-account scope and a database debit guard for active joint access. No automatic estate disbursement. Dual review and encrypted review notes. | Approve member disclosures, owner revocation rules, treatment of incapacity and the independent process for estate evidence and disputes. Review outstanding arrangements following any suspected account takeover. |
| Commerce | Checkout revalidates the full cart against stored prices. Paid orders precede fulfilment. Subscription runs check availability and stop on a changed fee or retired item. | Validate vendor identity, fulfillment evidence, refund and delivery procedures, fee policy, data retention and customer support coverage. |
| Data exposure | Restricted grants, scoped search, no application cache in the service worker, encrypted device credentials and generic push messages. Review notes and device records participate in restore verification. | Treat labels, order notes, request reasons, searchable transaction metadata and account relationships as confidential database data. Set retention, export, removal and audit policies. Verify log redaction and key custody. |
| External delivery | Push requires explicit registration, a configured provider allowlist, VAPID credentials and no redirects. Tests use simulated delivery. | Verify egress controls, provider agreements, physical devices, rotation and revoked-device behavior. Keep push off until approved. Test SMTP and malware scanning against real isolated services. |
| Operations | Daily internal reconciliation snapshots and CSV exports supplement existing findings, alerting and recovery drills. Deployment checks reject write access to protected records and plan terms. | Test load, peak queue age, alert routing, restore objectives, network isolation, switchover and protected audit export with production-scale data. Daily reports cannot prove external custody. |

The supplied release checks require the financial pause, disabled internal transfers, disabled gateway, restricted logins and matching migrations. Preserve those defaults. Reassess the deployment model separately before enabling any real-money path.

## Phase 12 member spending protection

A member freeze serializes with outgoing commands and plan execution on the owner row. A journal trigger rejects debits from the member’s spendable accounts. The runtime cannot update the release timestamp directly. A database trigger validates the live request and staff role, and prevents rewriting a decision. Financial commands recheck session presence after waiting for the user lock. See [Account protection and spending freezes](docs/account-protection.md) for the exact scope, session effects and review steps.

Before real use, approve an independent identity verification and escalation procedure, monitor the review queue, and validate notification delivery. The database role is shared by the application. It cannot independently establish which human authenticated or whether staff completed an external identity check. Separate the financial writer and protect independent audit records. Apply the same operational precautions during recovery, particularly for freezes initiated after a backup.
