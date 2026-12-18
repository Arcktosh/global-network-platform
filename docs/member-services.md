# Shopping, shared accounts and subscriptions

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 11. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Release

Follow the backup, restricted login, maintenance and recovery procedures in [Deployment, monitoring and acceptance](deployment.md). Install locked dependencies with `npm ci --ignore-scripts` and compile with `npm run build`. Run migration 012 during maintenance and reapply the restricted grants. Deploy the web and operations services together. Existing single-item store invoices receive order lines from recorded quantities and amounts. Existing plans keep their original terms. The supplied deployment keeps internal transfers, practice purchases and the crypto gateway off.

After upgrade, compare journal entries, asset balances, active plans and invoice lines against the previous snapshot. Check the application and monitor logins, key verification and heartbeat. Keep payment operations paused during recovery. Review [SECURITY.md](../SECURITY.md) before considering any real funds.

## Shopping and subscriptions

- Add up to 30 different listings for a single vendor and currency to the cart. Confirm the vendor as a beneficiary first. Set quantities in the cart or use zero to remove a line. Checkout revalidates prices and availability and creates an invoice valid for 24 hours. Review and authorize payment in Invoices. Refresh after a concurrent cart change.
- Both parties can open Store orders. After payment the vendor accepts the order and records fulfilment. The customer confirms receipt. Notes are shared. Avoid including personal data. Delivery, returns and inventory remain business processes. Refunds use the existing payment history workflow.
- Vendors can enable monthly subscriptions on a listing. Customers select the source account, UTC start and number of payments. Each successful payment produces a separate paid invoice and order. Use Payment plans to cancel future runs. Listing retirement, a changed fee, loss of eligibility or a blocked payment stops the plan at execution. Subscription payments depend on the operations worker. See [Payment plans and vendor billing](billing.md).
- Payment requests are available against confirmed incoming personal beneficiary connections. They expire after seven days. The payer can decline or confirm the exact payment with password and MFA. The requester can withdraw it. Creating a request never authorizes a debit.

## Shared accounts

Share a named payment account with a verified, confirmed personal beneficiary. The invited person must explicitly accept. The original owner retains ownership and may revoke the arrangement. Either participant can end sharing.

| Mode | Partner access | Spending rule |
| --- | --- | --- |
| View | Current balances for the named account | Owner retains spending authority |
| Propose | Balances and 24-hour payment proposals | Owner may transact directly or authorize a proposal |
| Joint | Balances and 24-hour payment proposals | While active, the partner must propose and the owner must approve each outgoing payment |

A proposal uses the member number of an existing personal beneficiary of the owner. Both participants authenticate separately. An active joint arrangement also blocks ordinary withdrawals, scheduled payments, invoices and payroll from that source. Check existing plans before accepting. Only one joint partner can be active per named account. This is a revocable approval arrangement and does not establish legal co-ownership.

A succession nomination is separate from account access. It reveals the account label, grants no balance access and creates no withdrawal authority. After acceptance a nominee may request review. Two distinct staff with succession.review can advance a claim to external review. Reviewers can decline it. Review notes are encrypted. Staff must follow a separately authorized process for evidence and estate administration. No claim can transfer money or establish an inheritance entitlement.

## Reports and preferences

Transaction search supports receipt ID, counterparty number, business name, currency, activity, direction, UTC dates and amount ranges. Amounts use the selected asset's decimal scale. Members see their own movements only. The first daily automated reconciliation records member balances, fee balances, net position, mismatched account count and cumulative postings per asset. Staff with finance.read can export the current report page. Snapshots record the capture time and are internal ledger evidence. External reserve reconciliation is still outstanding.

In Dashboard settings select at least one widget, assign positions and save. Membership and agreement warnings remain visible. Install from a supporting browser over HTTPS. The service worker uses no offline caches. Network access is required for the authenticated application.

## Optional Web Push

Keep the four PUSH settings empty until a controlled device trial. Provision a dedicated VAPID key pair in a protected environment using the installed web-push library. Supply PUSH_PUBLIC_KEY, PUSH_PRIVATE_KEY, PUSH_CONTACT and PUSH_ORIGINS to the web and operations services from protected configuration. Use a valid VAPID contact URI and a comma-separated list of exact trusted HTTPS push service origins without trailing slashes. Restrict outbound traffic to reviewed providers. Never commit private keys.

Members opt in per device under Dashboard settings. Up to eight encrypted subscriptions are retained per member. The worker considers at most 20 due subscriptions per tick. A new unread alert triggers a generic update. The worker coalesces alerts, rejects redirects, backs off on failure and removes expired endpoints. Members can remove registrations. Password or authenticator replacement, MFA recovery and suspension clear registrations. Remove access before signing out on a shared device. An already dispatched notification may still arrive.

## Acceptance scope

The disposable PostgreSQL suite uses synthetic funds and a simulated Web Push transport. Browser smoke checks cover the new pages, dashboard settings, manifest and icons. Physical installation, real provider delivery, fulfilment logistics and legal succession handling require separate acceptance. No live custody or crypto transaction was performed.
