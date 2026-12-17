# Security model and release gates

## Implemented boundaries

- Parameterized SQL, server-derived ownership, separate member/admin access, MFA required for admin actions and per-command password/TOTP approval; replay counter held under row lock.
- Memory-hard scrypt password hashing with random salts, opaque hashed session tokens, HttpOnly/SameSite cookies (Secure in production), session expiry/rotation, origin and CSRF checks, CSP and security headers, request-size and process-local rate limits.
- AES-256-GCM with resource-specific associated data for document bytes and MFA secrets. Store the key independently from PostgreSQL; metadata and profile fields are not application-encrypted and must receive database/storage encryption and access controls.
- Upload MIME-signature/MIME allowlist/size limits, scan and quarantine, encrypted storage outside public HTTP directory, attachment-only download after authorization. Real ClamAV and parser/sanitization controls must be validated.
- Exact atomic amounts via NUMERIC(38,0) / strings, deterministic account locking in a database trigger, non-negative member balances, constrained posting topology, immutable journal/audit triggers, command/event/transfer deduplication and atomic settlement.
- No admin balance editing or browser-controlled crypto destinations. Assets, merchants and payment destinations provisioned offline; database credentials and secrets must be separated.

## Before live launch (blocking)

1. Select a regulated custody/settlement provider, implement and independently test its gateway, canonical token identifiers, finality/reorg handling, fees, reconciliation against actual reserves, duplicate broadcast prevention, order claims and uncertain-state handling.
2. Confirm licensing and legal classification in every supported jurisdiction, KYC/AML/sanctions screening, consumer disclosures, privacy/data retention obligations and incident reporting. Manual document approval is not a complete KYC/AML program.
3. Require independently reviewed account recovery, email ownership verification, password reset and change, device/session revocation, MFA recovery and stronger phishing-resistant MFA/transaction approval for financial and privileged users.
4. Use independent least-privilege service roles (including dedicated ledger/gateway writer), controlled asset/merchant changes with dual control, deployment-time role grants, shared distributed abuse controls, per-user velocity/amount limits, fraud review and alerting. The current HTTP process trusts one database identity and one gateway secret.
5. Deploy TLS/mTLS, WAF/ingress limits, managed secrets/KMS and key rotation, segregated network access, real malware scanner and DLP, audit export to write-once external storage, monitoring and backups with restore drills. Restrict direct database access; DB owners can alter triggers or truncate tables.
6. Review identity data handling, deletion/retention schedules and audit access. Persisted documents use PostgreSQL bytea; assess storage cost and move to independently encrypted private object storage if necessary.
7. Run CI against supported PostgreSQL, penetration testing, concurrency/failover/retry and recovery exercises, end-to-end browser acceptance, gateway sandbox settlement and independent security audit. This repository is an engineering starting point, not certified custody infrastructure.

Report suspected vulnerabilities privately to the repository maintainer; do not publish secrets or personal data in issues.
