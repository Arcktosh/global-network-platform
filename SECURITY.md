# Security model and release gates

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

Phase 3 adds an isolated non-production purchase sandbox; it is mutually exclusive with production/gateway mode. It is not a real-funds control or external custody system. See [PHASE3.md](PHASE3.md) for required deployment validation.

Phase 4 adds origin/RP-bound WebAuthn sign-in with mandatory user verification after optional enrollment, session-bound consumed challenges, and recovery that revokes registered passkeys. Existing TOTP financial step-up and recovery controls remain; this is not certified production security. See [PHASE4.md](PHASE4.md).

Phase 5 adds server-controlled exact atomic-unit limits, independent policy decisions, two distinct staff reviewers for high-value purchases and database order-posting checks. Legacy queued orders fail closed. Reconciliation acknowledgements are immutable evidence, not balance corrections; access attestations cannot grant privileges. See [PHASE5.md](PHASE5.md) for limits, trust boundaries and remaining provider/custody and production security acceptance.

Phase 6 adds dated compliance approvals with fail-closed expiration, versioned dual-controlled assurance policy, scheduled reviews, restricted privacy/incident roles, authenticated encryption of privacy and incident case text, preservation holds and narrow denied-document payload removal. Completed ticket decisions and compliance results cannot be rewritten by the runtime role. See [PHASE6.md](PHASE6.md) for controls, trust boundaries, retention and restore limitations, and remaining production security acceptance.
