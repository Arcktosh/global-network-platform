# Application architecture

[Documentation](README.md) · [HTTP reference](api.md) · [Security](../SECURITY.md)

## Framework decision

Keep the existing Express and PostgreSQL backend for this release. Most screens are authenticated account or back-office workflows. Introducing Next.js would involve moving the browser rendering, routing, session handling and deployment together. It would still require explicit authorization at each public entry point.

Consider a Next.js frontend when public content needs server rendering or the interface would benefit from React components. Keep any future Server Actions behind the same identity, permission, ownership and transaction checks. Review the Next.js guidance on [data security](https://nextjs.org/docs/app/guides/data-security) and [HTTP endpoints](https://nextjs.org/docs/app/guides/backend-for-frontend) before introducing a new entry point.

## How a payment request travels

1. [Server setup](../src/server.ts) applies security headers and global throttling. API requests go through JSON parsing, session lookup and origin and CSRF checks. The signed provider endpoints use a separate raw-body path.
2. [Payment routes](../src/api/internal.ts) register `POST /api/payments/transfer` with authentication, a member-only check, a transfer rate limit and the named service.
3. [HTTP adapters](../src/http.ts) require the exact session accepted by the authentication middleware. They copy selected fields into an input object. The submitted body cannot replace the authenticated actor, query, file or provider signature evidence.
4. [Payment services](../src/services/internal.ts) validate the asset, amount, accounts and beneficiary. The [financial command](../src/services/finance.ts) locks members in deterministic order, rechecks the live session and handles idempotency. A new command checks freezes, agreements, feature flags, the pause state, credentials and eligibility.
5. The service checks the beneficiary and policy inside the transaction, creates a journal entry and records the audit event and alerts. Database constraints also protect the ledger. Failure rolls the transaction back.
6. The adapter serializes the service result. Only server-created result classes can set a session cookie or produce a special download. A response object, raw cookie header and network socket never enter a service.

## Route conventions

| Adapter | Required use |
| --- | --- |
| `endpoint` | Normal authenticated traffic. Register `auth`, `admin`, `permit` or `permitAny` first. Add `memberOnly` to member-specific routes |
| `challengeEndpoint` | Password-authenticated MFA challenges and recovery. The service checks the exact enrollment or recovery state |
| `publicEndpoint` | Explicitly reviewed public routes. A session can be absent. Validate all tokens and inputs in the service |
| `gatewayEndpoint` | Signed provider requests. Authenticate exact request bytes before the service parses an event |
| `readinessEndpoint` | Translate readiness to HTTP 200 or 503 without returning database diagnostics |

For example, the route below delegates the transfer without accessing balances or writing SQL.

```ts
app.post('/api/payments/transfer', auth, memberOnly, transferLimit, endpoint(service.postPaymentsTransfer));
```

Service functions are internal server code. Direct callers such as workers do not pass through HTTP guards. Explicitly verify the caller and retain the relevant database and transaction checks whenever adding a new caller. Directory structure alone cannot enforce authorization.

## Adding a route

1. Implement a service in `src/services/`. Validate dynamic fields at runtime, scope reads to the actor, and return only fields intended for the caller. Keep secrets out of errors, logs and response objects.
2. Register the route in `src/api/` with an explicit path, guards and a named service. Register a new route module in `src/server.ts`. Use a narrowly scoped permission for administrator features. Limit uploads before processing the file.
3. Include tests for missing identity, denied roles, cross-account access and malformed input. For money movement, cover retries, concurrent requests and rollback.
4. Run `npm run docs:api`, inspect the generated change and run [verification](development.md#verification). The route test compares the reference with the running Express router and checks for unexpected public routes.

## Hosted builds

The Docker builder compiles the TypeScript projects. Its runtime stage copies the compiled server, client and SQL with production dependencies. Express serves only `dist/client/` as web assets.

[Vercel configuration](../vercel.json) points the Express builder to `dist/`. The build stages compiled client assets under `public/`. The hosted entry point validates database readiness and exports an Express handler. The standalone process opens its own listener. A successful preview build does not establish database access, background workers, mail, scanner health or readiness for live funds.
