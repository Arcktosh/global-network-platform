# Local development

[Documentation](README.md) · [Architecture](architecture.md) · [Deployment](deployment.md)

## First checkout

Use Node.js 24 and an isolated PostgreSQL 16 or 17 database. Keep test clusters separate from the development database. Use fabricated documents, addresses and balances.

```bash
npm ci --ignore-scripts
cp -n .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Save the generated value privately in `DATA_KEY` in the local `.env`. Keep the same key for existing encrypted data. Set `DATABASE_URL` to the development database and keep `APP_ORIGIN` aligned with the URL you open. Do not commit credentials.

For a disposable checkout with one local database owner, use the following bootstrap commands in Bash. On a deployment, run migrations and bootstrap under separate administrative credentials and use the [restricted runtime logins](deployment.md) for normal operation.

```bash
npm run dev:migrate
export BOOTSTRAP_NAME='Local administrator'
export BOOTSTRAP_EMAIL='owner@example.test'
read -rs -p 'Admin password (16–128 characters) ' BOOTSTRAP_PASSWORD
export BOOTSTRAP_PASSWORD
npm run dev:admin
unset BOOTSTRAP_NAME BOOTSTRAP_EMAIL BOOTSTRAP_PASSWORD
npm run dev
```

Open [the local workspace](http://localhost:3000), sign in and enroll the administrator authenticator. Use separate staff identities for independent approvals. Register a member in another browser profile. Follow [onboarding](onboarding.md) for verification and email delivery.

When the scanner is unavailable, uploads remain quarantined. `ALLOW_UNSCANNED_DEMO=true` is for synthetic local demonstrations only. Demo files do not satisfy the clean-document requirement. Leave the gateway and internal transfers disabled and funds paused.

## Development server

After initial setup, run `npm run dev` from the repository root. [The development launcher](../scripts/dev.ts) checks database readiness, compiles the service worker and starts Express and Next.js on a single loopback listener. Keep `PORT` and `APP_ORIGIN` in sync. The defaults are `3000` and `http://localhost:3000`. Open the configured origin so cookies and origin checks work. Try [registration](http://localhost:3000/register/) or [sign-in](http://localhost:3000/login/).

Next.js refreshes frontend edits automatically. Restart the command after changing server code, the worker or environment variables. Run `npm run dev:migrate` when new SQL migrations arrive. The development launcher refuses enabled settlement or internal transfers. It relaxes the page script policy locally for Fast Refresh. Never expose this listener publicly.

## Build outputs

The release build replaces `dist/`. Stop the development server before building in the same checkout. Rebuild after editing source, SQL or styles. Use the compiled commands for deployment, workers and restore tools.

| Command | Purpose |
| --- | --- |
| `npm run dev:migrate` | Apply SQL to the configured development database |
| `npm run dev:admin` | Create the initial local administrator with the bootstrap variables above |
| `npm run dev` | Start Next.js and the Express API together |
| `npm run typecheck` | Check the server, tests, service worker, React application and development launcher |
| `npm run build` | Compile server and test code, stage SQL and export the Next.js portal to `dist/web/` |
| `npm start` | Serve the compiled release after database provisioning |
| `npm run docs:api` | Regenerate the route reference directly from TypeScript |
| `npm test` | Rebuild and run the test suite. Integration is skipped without a test database |
| `npm run test:integration` | Rebuild and run the database suite alone |
| `npm run test:browser` | Exercise the compiled hosted handler with Chromium after integration |

## Verification

For local checks without database access, leave `TEST_DATABASE_URL` unset.

```bash
npm run typecheck
npm test
npm audit --omit=dev --audit-level=high
```

For full verification, provision an **empty disposable PostgreSQL cluster** on loopback with a test owner named `test` able to create roles and databases. The suite modifies cluster roles, grants, settings and synthetic records. The browser suite creates an additional database. Never point either at a shared cluster.

```bash
read -rs -p 'Disposable database URL ' TEST_DATABASE_URL
export TEST_DATABASE_URL
npm test && CONFIRM_DISPOSABLE_BROWSER=YES npm run test:browser
unset TEST_DATABASE_URL
```

The [build workflow](../.github/workflows/ci.yml) also runs a restricted Compose deployment and a load check. The [recovery workflow](../.github/workflows/recovery.yml) checks encrypted backups, restoration and a planned PostgreSQL switchover. These tests use synthetic services and cannot establish readiness for real custody or prove the behavior of a production scanner.
