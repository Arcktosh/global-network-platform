# Privacy, compliance and incident response

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 6. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Upgrade

Phase 5 PR #4 is merged into main, including Phase 4. Apply additive migration `007_assurance.sql` as migration owner; reapply runtime, mail and monitor grants. Deploy the matching application and operations job together. Do not enable real settlement or unpause funds.

The migration does not purge existing data. Existing approved compliance cases receive a review deadline based on their actual decision timestamp plus the initial 365-day operational interval. Older approvals may immediately expire. Those without a valid decision date fail closed. Review affected member queues before release and never bypass the financial compliance gate.

## Assurance policy and recurring review

The owner-only Assurance policy workspace proposes and independently decides a versioned policy. Each decision requires fresh password/TOTP in addition to the authenticated administrator session. A proposal is bound to the current policy revision and may not be approved by its creator. The DB prevents rewriting completed policy payloads.

Operational starter values, **not legal requirements**:
- Membership assessment interval 365 days; reminder lead 30 days.
- Staff access review every 90 days; privacy response operational target 30 days.
- Denied payload minimum retention 365 days; payload removal disabled.
- Stale authentication throttle cleanup 30 days; aggregate attempt signal threshold 10.

All are PostgreSQL values, adjustable by independent policy approval. Any financial activity or real-data policy must be approved by the responsible operator and qualified compliance/privacy advisors for the applicable jurisdictions. The policy is global, not risk-specific.

Financial authorization and the provider's provisioning/dispatch eligibility re-check the effective compliance deadline directly in PostgreSQL, even if workers fail. Each independent approval stores the deadline using the then-current policy. Subsequent tighter approved policies can shorten that deadline; extensions never revive an already shortened assessment. Reminders are durable once per case/stage (due soon and expired), limited to 100 candidates per operations cycle. The user can continue viewing their account, statements, support and privacy requests; expired review blocks new financial commands, not genuine in-flight settlement accounting. Reassessment and approval use existing distinct compliance reviewers. The periodic review may rely on re-validated existing evidence; new uploads are allowed during the renewal window or an invalid/pending assessment. A pending replacement does not invalidate still-valid previous evidence until a new approved upload changes the evidence fingerprint or the review expires. The new evidence still requires reassessment. No automated sanctions, PEP, identity or AML provider has been connected.

Access-review due dates are computed from independently attested staff snapshots and the configured interval. The queue highlights never-reviewed, changed, overdue and remediation cases. A weekly deduplicated reminder goes to eligible access reviewers when active staff need review. Review outcomes do not automatically modify privileges, suspend staff or authorize access; use the existing dual-control staff-change workflow. Operators should monitor and investigate authentication attempt signals without treating them as proof of abuse.

## Privacy and retention

Members submit access, correction, erasure, restriction and objection requests through managed database request types. Requests are scoped to the member account. An authorized privacy officer proposes the member-visible response, a different officer approves or returns it. The member cannot see a proposed response and must have verified email and completed MFA to see final response details. Operational deadlines are captured on request creation. Requests log reviewed outcomes but do not claim any external data export, statutory response, correction or erasure action has already occurred. Provide verified alternative channels, identity checks and formal request forms where required. The operator remains responsible for completing actual requests and determining legal retention and regulatory reporting duties.

A privacy officer can immediately place a preservation hold on a member; only another authorized officer can release it with rationale. Preservation and active privacy requests block denied-document payload removal. The separately controlled retention workflow is:
1. The effective policy must enable removal after the applicable reviewed-date age; one officer proposes a specific **denied** upload and records its justification.
2. A second officer approves or rejects with fresh MFA. Member lock and current policy are rechecked inside the transaction. Any intervening hold or open privacy request blocks approval.
3. A restricted owner-defined database function removes the ciphertext only; upload ID, file digest, size, requirement, rejection ticket and immutable decision/audit evidence remain. The function refuses pending/approved uploads or already removed payloads. HTTP downloads return 410 once removed. Runtime cannot update ciphertext or rewrite previously reviewed tickets. The database and backup may retain metadata.

There is **no automated account erasure, approved identity-document destruction, ledger deletion, or compliance evidence deletion**. Authentication throttle cleanup uses a bounded dedicated function, which only removes buckets older than policy. It does not delete active throttles or financial records.

Encryption: privacy descriptions, proposed/final responses, internal decision notes, preservation/retention reasons and incident summaries/event notes are encrypted at the application layer using the existing AES-256-GCM key and record-specific context. Incident titles, IDs, states, timestamps and other routing metadata remain readable to authorized staff. Never put credentials, private keys, identity numbers or sensitive attachment content in routing fields or free-text notes. Only authorized endpoints decrypt protected text. Protect the encryption key and database/backup credentials separately. No automatic deletion from copies, old backups, WAL, logs or external processors is implied: retain an independently protected removal register, apply legally required erasures before opening any older restored backup to traffic, document retention/hold rules for all copies, and keep recovery environments isolated.

## Security incident operations

The incident workspace is limited to owners and assigned security incident officers. The severity catalogue and response targets are PostgreSQL data; operators can maintain the catalogue through controlled database change procedures. Cases progress open → investigating → contained → resolved; containment can return to investigation. Resolution requires a reviewer different from the opener and containment reviewer. Event records are append-only; sensitive case text is encrypted. Staff authenticate freshly for every case action. The case timeline and aggregate monitor are deliberately separate from financial emergency controls: use existing emergency pause only with appropriate authorization. Incidents do not automatically freeze accounts, notify regulators, or declare fraud.

The scheduled operations worker now runs assurance reminders and stale-throttle maintenance as well as previous support, news and reconciliation jobs. The restricted monitor reports expired/upcoming reviews, overdue staff/requests/incidents, open incidents and aggregate authentication activity. It returns nonzero for overdue privacy requests/incidents as well as prior financial integrity/operational conditions. Route monitor failures through actual alerting and staff escalation policies before launch.

Document review hardening: member/ticket locks serialize document decisions with membership financial authorization; quarantine rescans only apply to pending quarantined files and are bounded by an absolute timeout and scanner output cap. A reviewer cannot approve while a quarantine rescan is in progress. Completed ticket decisions and reviewed compliance evidence are immutable through the runtime role.

## Interface and acceptance

Responsive screens added: Assurance policy, Privacy requests (member), Privacy management (staff), Security incidents. Documents and compliance queue show periodic review stage/deadline; staff access review shows due state. French (France) and Portuguese (Portugal) locale options join expanded Afrikaans labels, covering navigation, key authentication labels and selected interface controls. Wording not translated uses source English; this is not a full localization of legal/security text. Language is set on the document, navigation uses aria-current, keyboard skip-to-content and focus are supported, reduced-motion preferences are respected, and the dialog has an accessible label. These are improvements and not a certified WCAG audit.

Synthetic test acceptance: PostgreSQL full integration/utility suite, independent policy/response/purge decisions, hold release, expiry and non-revival, renewal uploads, expired financial-command rejection, deduplicated reminders, protected text encryption, incident transitions/closure, restrictive DB permissions, prior passkey/ledger/commerce regression; verified a Phase 5 database upgrade without deleting payloads or changing balances. Chromium smoke tested member request, independent response, incident creation, policy screens, French locale, keyboard skip link and mobile width. Restore verifier now authenticates all retained encrypted documents and protected Phase 6 case fields; local disposable clone and wrong-key rejection verified. CI recovery workflow retains full encrypted backup/restore test. A production security assessment, real device and accessibility testing, load/capacity, data retention/legal analysis, live SMTP, real backup/WAL restoration, regulatory procedures, actual deployment and eventual real crypto/custody integration are still required. Do not accept real funds.
