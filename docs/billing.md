# Payment plans and vendor billing

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 9. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Deployment

Follow the maintenance, backup and restore instructions in [Deployment, monitoring and acceptance](deployment.md). Deploy the application and operations worker together. Apply migrations through 010 and reapply restricted grants. Budget a maintenance window for journal indexes. Check existing asset policies after migration. The new beneficiary waiting period defaults to **24 hours** measured from confirmation, including existing connections. Missing confirmation timestamps are set to migration time. Changes require a proposal and independent approval under finance.policy.

Internal transfers remain disabled by default. The supplied Compose services force them off and the release checks reject enabled transfers. The external crypto gateway remains deferred. Use disposable test databases with synthetic balances. The integration test explicitly selects zero waiting hours to exercise immediate transfers and separately tests a blocked payment.

## Payment plans

1. In Payment plans choose an active asset and a source. Choose another account or a confirmed beneficiary. A beneficiary must be paid from a payment account, respecting any named source restriction.
2. Enter a fixed amount or, between your own accounts, a percentage of the balance and a maximum per run. Each percentage is applied to the balance available at that run, rounded down to atomic units and capped. Separate plans run sequentially against the remaining balance. They do not split an incoming deposit simultaneously.
3. Choose once, daily, weekly or monthly, a UTC start within one year and up to 366 payments. Review the instructions and authorize with password and MFA. A member may have up to 50 active plans. Cancel and replace a plan to change the authorization.
4. When internal transfers are enabled in isolation, run the existing operations tick regularly. Each invocation considers up to 100 due plans. Execution is on the next tick and has no exact-time guarantee. Monthly dates use the original UTC day, adjusted for shorter months. A disabled worker skips processing. An emergency pause stops a due plan. A payment missed by at least 24 hours stops the plan.
5. The worker locks members in UUID order and rechecks the plan, accounts, verification, agreements, asset, policy, pause, limits and beneficiary eligibility. A successful payment and the occurrence record commit together. A business failure stops the plan and alerts the member. Investigate unexpected database errors before rerunning the worker. Password or MFA changes, recovery and loss of verified status cancel outgoing plans.

Savings targets display progress per account and asset. They do not reserve funds. Account settings replace the selected target and both limits. Empty settings clear those controls. Limits apply to gross outgoing amounts over a rolling 24 hours including purchase holds and refunds. They cannot raise the asset policy ceilings.

## Invoices and payment history

Approved vendors can issue a payment request to a confirmed vendor connection. A request records the payer, business, asset, amount, description and expiry. Use the configured HTTPS APP_ORIGIN for QR links. Opening the link selects the invoice after sign-in. It grants no payment authority. Only the assigned payer can pay, with current eligibility, password and MFA. The server uses the stored terms and checks expiry at posting. The vendor can cancel an unpaid request.

A sender can open one dispute per internal member or vendor payment. The reason is visible to the recipient and authorized staff. Avoid entering secrets. Staff with finance.review can record a response visible to both parties. A decision does not transfer money. The original recipient can authorize one full refund from their main account back to the original payer's main account, including when the original named source has been archived. Refunds require sufficient balance and current eligibility. Partial refunds and external chargebacks are outside this release.

Statements include a downloadable PDF of balances and movements in exact atomic units with scales. The same 366-day and 10,000-entry limits apply to CSV and PDF. Characters outside the built-in PDF font range use code point labels. Protect downloaded files as financial records.

## Payment review

The review queue covers new internal peer and vendor payments and refunds. Rule matches create an advisory signal with recorded factors. The score adds 20 for a payee confirmed within three days, 40 for meeting the asset's rolling activity count and 40 for reaching 80% of the single transfer limit. The score helps prioritize review. It does not estimate fraud probability. Reviewers can record an internal assessment separately from the dispute response. Existing asset policies and emergency pause controls continue to govern posting.

## Verification

Use the [disposable test instructions](deployment.md). Integration exercises real PostgreSQL with restricted application privileges, synthetic payments, concurrent scheduling, duplicate commands, waiting periods, authorization changes, account controls, QR generation, invoice cancellation, disputes, full refunds and statement output. Browser checks include a signed-out invoice link, the mobile layout, the disabled payment state and a PDF download. Live custody, real payment processing, physical QR scanners and production operational acceptance have not been tested.
