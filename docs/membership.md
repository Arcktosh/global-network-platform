# Member profiles, agreements and beneficiaries

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 8. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Upgrade and permissions

Use the backup, maintenance window, release and recovery procedures in [Deployment, monitoring and acceptance](deployment.md). This revision applies migrations through 009 and reapplies restricted grants. Allow time for PostgreSQL to populate unique member numbers and rebuild account indexes under lock. Keep web traffic and scheduled jobs paused until checks pass. Retain the existing DATA_KEY. Confirm the migrated balances against the journal and verify a restore including encrypted member answers and business registration details.

The owner role receives four new permissions. Delegate each separately after review.

| Permission | Access |
| --- | --- |
| membership.configure | Configure forms and publish or retire agreements |
| membership.private | Inspect additional answers and acceptance history for a member |
| vendors.review | Read business applications and record decisions |
| membership.report | View and export aggregate membership data |
| finance.read (existing) | View and export internal transfer totals |

## Membership

Open registration and manual membership verification continue. In **Forms & agreements**, add required or optional text, phone, date and selection fields, choose registration, profile or both, and set display order. Retire a field to remove it from future forms. Previous answers remain encrypted. Built-in identity and sign-in fields remain mandatory. Never ask for credentials, recovery codes or wallet secrets.

Publishing under the same title creates the next version. Review text before publishing as the agreement is visible to prospective members. Registration requires explicit acceptance of every active version. Existing members can still sign in and review **Agreements**. Outstanding versions block new financial commands and vendor applications. Acceptance receipts retain the version reference and time, and each version stores its content digest. Retiring a version preserves its history.

## Accounts and payments

- In **Payment accounts**, create a name such as Medical, Pension or Savings. These labels separate balances by asset and network. They carry no special investment, insurance or tax treatment. Move funds to the main payment account for existing checkout. To archive an account, empty it and remove linked beneficiaries. Names remain reserved for statement history.
- Share a member number privately. In **Beneficiaries**, invite another member or an approved vendor and optionally restrict payments to one named source account. Confirm the intended recipient independently. The recipient must accept the invitation. Either side can remove it. A beneficiary is a payee with no access to the sender's funds.
- When enabled, send from a main or named payment account to a confirmed beneficiary's main payment account. Move funds out of the vault first. Review the destination, asset and amount before authorizing. Retry an interrupted request with the same command key and details. Check receipts and statements before initiating another transfer.
- **Vendor account** links one business profile to an existing member login. Email verification precedes application. Staff use **Vendor reviews** to approve verified applicants, decline with a note, suspend or reinstate. Suspension blocks vendor payments. Personal connections are separate. Vendor receipts track business payments credited to the same main account. External checkout and merchant payouts remain deferred.

## Safety and reporting

ENABLE_INTERNAL_TRANSFERS defaults to false. Compose forces it off and the deployment check rejects enabled transfers. For isolated testing only, use a disposable database with synthetic balances and an independently approved asset policy. The integration suite exercises the opt-in path. The gateway flag remains independent. Never use production keys or real funds for the tests.

Internal payments require eligible members, current sender agreements, MFA, an enabled asset policy and an unpaused ledger. Transfers use ordered member locks and an atomic journal posting. Movement between own accounts also consumes transfer limits. Keep both financial switches off pending independent operational review and reconciliation.

**Network reports** provides a current snapshot of membership, document tickets, vendors, open additional accounts, beneficiaries and outstanding agreements. Transfer reports count activity by asset, network and movement type for inclusive UTC dates up to 366 days. CSV volume is in atomic units with a separate scale. Internal movements are gross activity and can count the same funds several times. Use statements and ledger reconciliation for balances.

Follow the disposable integration and browser instructions in [Deployment, monitoring and acceptance](deployment.md). Verify the disabled deployment separately. No external payment provider is required.
