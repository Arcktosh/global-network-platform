# Asset policies, payroll and organization settings

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 10. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Deployment and migration

Follow [Deployment, monitoring and acceptance](deployment.md) for a maintenance window, verified backup and restricted-role deployment. Upgrade the web and operations services together. Apply migration 011, then reapply all grants. Rehearse on a copy first. The migration locks accounts and journal tables, revises the posting function, and extends permission and compliance views. Confirm balances, outstanding invoice prices, plan authorizations, permission snapshots and reconciliation before restoring traffic.

Existing policies and plans receive a zero fee. Existing document requirements remain without a document-specific expiry until configured. The existing membership review deadline continues to apply independently. Compose keeps internal transfers, sandbox spending and the crypto gateway disabled. Use synthetic balances on a disposable database for validation.

## Currency and fee controls

- **Currencies and rates** requires finance.policy. Register a symbol, network, decimal scale and confirmation count. The network and scale identify how the ledger stores each amount. New currencies need a separately approved financial policy before payments. Set a reference rate as quote units per one base unit and record a source and expiry. A new rate supersedes the previous rate in that direction. After expiry the estimate disappears. No market feed, currency conversion, external settlement or cross-network transfer is performed.
- **Portfolio** shows separate balances including amounts on hold. Estimates use integer arithmetic rounded down to the smallest quote unit. No totals combine different currencies.
- **Financial governance** accepts a flat fee per beneficiary payment in atomic units. An independent administrator approves changes. A sender pays the fee in addition to principal, including for vendor payments and each payroll recipient. Payments between owned accounts and refunds carry no fee. A full refund returns principal only. The original fee is retained. Review this policy before any real deployment.
- The application checks the authorized fee, and PostgreSQL posts the fee to a separate revenue account in the same transaction. The fee counts toward spending limits. A changed fee blocks a stale submission and stops a scheduled beneficiary payment at its next run. Replace the plan to authorize the new fee.
- **Financial analytics** requires finance.read. It reports gross transfers, fees, refunds, distinct senders, payroll, paid invoices, current member balances and daily volume by asset over a rolling period. Payroll and paid invoices are subsets of transfers. Reports use internal postings and UTC days. Reconcile custody separately.

## Member and vendor workflows

Approved vendors publish fixed-price listings and retire them to stop new orders. Members can search by store, product or member number. A confirmed vendor connection is required. Ordering creates a 24-hour invoice with a snapshot of the quantity and price. Payment requires separate authorization. Retiring a listing preserves issued invoices. Review actual paid status before fulfilling an order. Inventory, shipping and tax handling remain outside this catalogue.

**Bulk payments** supports 1–25 distinct confirmed recipients from one payment account in one currency. Enter a unique batch reference, review recipients and total fees, and confirm with password and MFA. Every row passes the same checks as a single payment. One failed row rolls back the full batch, including alerts, merchant transfers and fee postings. Retry with the same key and unchanged request after a lost response. The reference remains unique for the sender. Payroll is a payment distribution tool. It does not calculate tax or salaries.

## Back office

| Screen | Permission | Behavior |
| --- | --- | --- |
| Spending restrictions | members.suspend | Freeze outgoing debits or allow only transfers between owned accounts. A different administrator must record the release. Sign-in and incoming funds remain available. |
| Role hierarchy | staff.manage | Combine two active, assignable roles. Effective permissions include inherited grants. Owner access and conflicting compliance review and approval roles are excluded. Use the existing two-person staff workflow to assign the role. |
| Requirements | configuration.manage | Set approval validity in days or leave blank. A change also affects existing approvals. Review the impact on members before saving. |
| Organizations and notices | branding.manage | Save a legal identity, contact, theme and workspace label. Activate one profile for the whole deployment. The existing branding screen controls the shared logo and locale. |

The operations worker issues one reminder per approval deadline and stage using the assurance reminder period capped at half the document lifetime. Members can submit replacements in Documents. Expiry of required evidence blocks eligibility. Review replacement evidence and complete reassessment as needed. Optional evidence can expire without blocking payments.

Profiles share one ledger, staff directory and member database. They do not provide tenant isolation. Notification templates support {brand} and {kind} for ordinary account notices. They preserve original in-app alert text, delivery preferences and the configured sign-in origin. Authentication, recovery and staff invitation messages remain separate. Review copy for privacy and authenticity before saving.

## Verification

Use the disposable PostgreSQL integration and Chromium steps in [Deployment, monitoring and acceptance](deployment.md). Test rollback of a partially prepared batch, duplicate retries, fees, restrictions, role composition, renewal reminders, catalogue prices and currency precision. Check desktop administration and the mobile member screens. Confirm the configured sender and branding in a controlled mail environment before enabling email delivery. No live payment provider or production environment is needed by the tests.
