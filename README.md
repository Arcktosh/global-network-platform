# Global Network Platform

A TypeScript platform for members, vendors and administrators. Members register, submit verification documents, communicate with staff and manage accounts. Staff review documents, set policies and investigate financial activity. PostgreSQL stores the configurable forms, agreements, approval rules and ledger.

**Use synthetic data for evaluation.** Live custody and settlement remain disabled. Before accepting real funds or identity documents, review the [security and launch requirements](SECURITY.md).

[Local setup](docs/development.md) · [Documentation](docs/README.md) · [Architecture](docs/architecture.md) · [API reference](docs/api.md) · [Deployment](docs/deployment.md)

## Start developing

Use Node.js 24, npm and a dedicated PostgreSQL 16 or 17 database. Run these commands from the repository root.

```bash
npm ci --ignore-scripts
npm run typecheck
npm run build
```

Follow [local setup](docs/development.md) to configure the database, generate an encryption key and create the first administrator. The application has no default credentials. After setup, run `npm start` and open [localhost:3000](http://localhost:3000).

## Platform capabilities

| Area | Workflows |
| --- | --- |
| [Membership](docs/membership.md) | Open registration, manual verification, profile fields, agreement versions and vendor applications |
| [Administration](docs/onboarding.md) | Upload tickets, managed denial reasons, staff permissions, compliance reviews and email verification |
| [Communication](docs/commerce-and-support.md) | Support threads, internal notes, newsletters, scheduled updates and alerts |
| [Accounts](docs/billing.md) | Vault, named payment accounts, beneficiaries, transfers, plans, invoices, disputes and refunds |
| [Commerce](docs/member-services.md) | Store orders, subscriptions, payment requests and shared accounts |
| [Reporting](docs/management.md) | Member statements, administrator reports, payroll, currency estimates and transaction review |
| [Protection](docs/account-protection.md) | MFA, passkeys, session management, emergency freezes and independently reviewed releases |

## Where to make changes

| Path | Responsibility |
| --- | --- |
| [client/](client/) | Browser interface, localization and service worker |
| [src/api/](src/api/) | HTTP paths, access guards and calls to named services |
| [src/guards.ts](src/guards.ts) and [src/http.ts](src/http.ts) | Authentication, permission checks, request fields, cookies and response formatting |
| [src/services/](src/services/) | Business rules, ownership, transactions and database queries |
| [db/](db/) | Ordered migrations, ledger constraints and role grants |
| [test/](test/) | Unit, route, integration and Chromium tests |
| [scripts/](scripts/) and [deploy/](deploy/) | Builds, scheduled jobs, release and recovery tools |

Run `npm test` for a clean build and local checks. The database suite needs an explicitly configured disposable database. See the [full test procedure](docs/development.md#verification). After changing routes run `npm run docs:api` and review the permission changes in [docs/api.md](docs/api.md).

## Operating the platform

The [Compose release guide](docs/deployment.md) covers restricted database roles, backup verification, release checks, monitoring and acceptance. The [gateway contract](docs/gateway.md) describes the future provider integration. The platform does not hold wallet signing keys.

[Security and launch requirements](SECURITY.md) · [License](LICENSE)
