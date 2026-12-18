# Global Network Platform

Responsive member workspace and administrator back office, backed by PostgreSQL. Open self-registration creates a **pending** account; an administrator with authenticator MFA manually verifies the member after approved, malware-scanned required documents.

**Release status: initial implementation / staging only. Do not accept real customer funds or identity documents until the production controls and independent review in [SECURITY.md](SECURITY.md) are complete.** The application does not have a blockchain wallet, private key, exchange integration, or a deployed settlement provider. Financial operations default to disabled and paused. There are no preloaded balances, assets or merchants.

## Phase 2 operations

See [OPERATIONS.md](OPERATIONS.md) for the upgrade procedure, role-separated administration, manual two-person compliance assessment, email verification/reset, MFA recovery codes, sessions and SMTP delivery. Production remains disabled by default.

## Features

- Member profile, authenticator MFA, session management, status and verification checklist.
- Admin-managed requirements (file types, maximum size, required/optional, ordering) and rejection reasons; upload creates an associated approval ticket, with a retained reason snapshot and audit event.
- Private encrypted document storage, content signatures, size checks, ClamAV scanning, quarantine and explicit attachment downloads.
- Support conversations, replies, closure, newsletter drafts and publishing, in-app alerts with read status and newsletter preferences.
- Per-asset vault, payment and reserved balances; exact integer units; atomic balanced journal postings; purchase reservations and provider-confirmed settlement or release.
- Signed provider gateway contract; confirmed deposit deduplication, immutable ledger and audit records, admin read-only oversight and emergency pause.

## Local setup

Requires Node.js 24 (also supports 22.17+ on the 22.x line or 26+), PostgreSQL 16/17 or later, and ClamAV for real document scanning.

```bash
cp .env.example .env
npm ci --ignore-scripts
npm run build
# Generate a random key, paste the result into DATA_KEY in .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# Set DATABASE_URL to an existing empty PostgreSQL database.
npm run migrate
# Set these variables securely in your local terminal, not in git:
export BOOTSTRAP_EMAIL=admin@example.test
export BOOTSTRAP_NAME='Platform Administrator'
read -rs -p 'Admin password (16+ characters): ' BOOTSTRAP_PASSWORD; export BOOTSTRAP_PASSWORD
npm run admin:create
unset BOOTSTRAP_PASSWORD
npm start
```

Open http://localhost:3000. Sign in with the provisioned admin, then enroll a TOTP authenticator via Profile & security. Register a different member separately to test onboarding. Configure the test SMTP worker and provision a second trusted owner for an independent decision; see OPERATIONS.md. The seed migration stores two example requirements and five editable reasons in PostgreSQL. The application has no default administrator or shared password.

For a local synthetic document-only demonstration, set `ALLOW_UNSCANNED_DEMO=true`. Demo files cannot satisfy live verified membership. **Do not use actual personal files in demo mode.** In normal mode configure CLAMD_HOST and CLAMD_PORT; unavailable scanning quarantines the upload and creates a ticket. The admin can retry scanning or deny with a reason. ClamAV must be configured to scan the configured maximum document size and archive/embedded content limits appropriately.

## Deployment and operations

- Set `NODE_ENV=production`, a real HTTPS `APP_ORIGIN`, and securely managed separate random data and gateway secrets. Terminate TLS at a trusted reverse proxy; use `TRUST_PROXY=true` only behind exactly one trusted proxy and block direct app access.
- Apply migrations with a database owner using `MIGRATION_DATABASE_URL`. Create a separate `gnp_runtime` login role and apply `db/permissions.sql` as the owner, then point the service at the restricted role. Run bootstrap using the migration owner credentials; never expose those credentials to HTTP runtime.
- Configure document scanning on a private network, encrypted backups, point-in-time recovery, secret backup and rotation procedures, monitoring and a separate identity/account recovery workflow.
- Review and provision supported assets, approved merchants and products offline in PostgreSQL. An asset's integer scale and network must never change after first use. New assets and merchants default inactive. Avoid arbitrary recipient addresses or client-supplied pricing.
- Keep `ENABLE_GATEWAY=false` and `settings.funds_paused=true` until all live acceptance gates are met. Resuming after an emergency pause is deliberately not available in the back office.
- In-app alerts and opt-in email notifications are supported by the optional separate SMTP worker. Email verification, password reset, MFA recovery codes and session revocation are implemented. SMS, mailbox bounce handling, offline identity recovery, external withdrawals, refunds, chargebacks and provider-specific chain/reorg handling are not implemented.

## TypeScript build

Run `npm ci --ignore-scripts` at the repository root. This installs the locked compiler and browser test dependencies. Use `npm run typecheck` for strict checks without emitting files. Use `npm run build` after changing code, SQL or static assets and before running migrations, workers, restore drills or the server. Build in a separate checkout from any running service because the build replaces `dist/`.

The server, web client, service worker, Node utilities and tests are TypeScript. Relative imports use the emitted `.js` extension for Node ESM and native browser modules. The service worker uses its own Web Worker library configuration and emits a classic script. The build copies migration SQL byte for byte and stages HTML and CSS beside the compiled client. Only `dist/client/` is served.

Browser sources live in `client/`. Vercel stages only the compiled contents of `dist/client/` in its generated `public/` directory. The Docker release uses `dist/client/` directly.

The two-stage Docker build compiles in a builder and copies the compiled application, public assets and SQL into the restricted image. Development packages, TypeScript sources and tests stay out of the runtime image. Compose and maintenance commands use the same compiled entry points. This conversion requires no new database migration.

## Tests

```bash
npm test  # runs a clean build first
# Integration creates synthetic data and changes settings; use a DISPOSABLE database only.
TEST_DATABASE_URL=postgres://user:password@localhost:5432/gnp_test npm test
```

After integration on the same disposable cluster, run `CONFIRM_DISPOSABLE_BROWSER=YES npm run test:browser` with the same TEST_DATABASE_URL. See [PHASE7.md](PHASE7.md) for prerequisites.

CI provisions PostgreSQL 17 and runs unit/integration tests plus dependency audit. The integration uses an intentionally synthetic ClamAV response and signed synthetic provider events; it does not validate a real chain, custody provider, actual malware detection or regulatory requirements.

See [GATEWAY.md](GATEWAY.md) for the contract and [SECURITY.md](SECURITY.md) for the production acceptance checklist.

Phase 3 operations and isolated purchase simulation: see [PHASE3.md](PHASE3.md).

Phase 4 production-readiness controls and deployment templates: [PHASE4.md](PHASE4.md).

Phase 5 financial governance, dual-controlled asset policies, purchase review, internal exception evidence, access reviews and recovery verification: [PHASE5.md](PHASE5.md). All real asset policies are fail-closed until independently approved; the crypto gateway is still deferred.

Phase 6 recurring assurance, privacy requests and retention, incident operations, and accessibility/locale updates: [PHASE6.md](PHASE6.md). Apply migration 007 before using the new screens. Real settlement remains deferred.

[Phase 7 deployment and acceptance guide](PHASE7.md) covers migration 008, signed operational alerts, Compose release automation, browser checks and planned PostgreSQL switchover.

[Phase 8 member and vendor services](PHASE8.md) covers migration 009, configurable registration and profile fields, agreement versions, named payment accounts, beneficiary transfers, vendor approvals and CSV reporting. Internal transfers and external settlement are disabled in the supplied deployment.

[Phase 9 payment planning and vendor billing](PHASE9.md) covers migration 010, scheduled transfers, savings goals, spending controls, invoices and QR links, refunds and disputes, risk review and statement PDFs. The supplied deployment keeps internal transfers and the crypto gateway disabled.

[Phase 10 financial and organization management](PHASE10.md) introduces migration 011, currency estimates, independently approved transfer fees, vendor catalogues, payroll, financial analytics, spending controls, document renewal, role inheritance and branded notices. The release keeps internal transfers and external settlement disabled.

[Phase 11 member services and commerce](PHASE11.md) covers migration 012, shopping carts, order fulfilment, subscriptions, requests, shared spending, succession review, searchable transactions, daily reports, dashboard preferences and opt-in Web Push. See [SECURITY.md](SECURITY.md) before deployment.

[Phase 12 account protection and navigation](PHASE12.md) covers migration 013, emergency spending freezes, staff-reviewed release requests, member security activity and searchable navigation. Stopped payment plans require a new authorization.
