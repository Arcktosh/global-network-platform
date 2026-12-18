# HTTP route reference

[Documentation](README.md) · [Architecture](architecture.md) · [Gateway contract](gateway.md)

Generated from the TypeScript registrations with `npm run docs:api`. The 217 entries below list the route-specific checks in order. See the architecture guide for global limits, cookie validation, origin checks and CSRF protection. Services also enforce ownership and transaction rules.

The status column shows the normal success code. Readiness returns 503 while unavailable. A colon marks a path parameter.

## Account Tokens

[Routes](../src/api/account-tokens.ts) · [Services](../src/services/account-tokens.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| POST | `/api/account/verify-email/request` | `limiter` → `auth` | `endpoint` | `postAccountVerifyEmailRequest` | 202 |
| POST | `/api/account/verify-email` | `limiter` | `publicEndpoint` | `postAccountVerifyEmail` | 200 |
| POST | `/api/account/password-reset/request` | `limiter` | `publicEndpoint` | `postAccountPasswordResetRequest` | 202 |
| POST | `/api/account/password-reset` | `limiter` | `publicEndpoint` | `postAccountPasswordReset` | 200 |

## Assurance

[Routes](../src/api/assurance.ts) · [Services](../src/services/assurance.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/admin/assurance/policy` | `permit('assurance.policy')` | `endpoint` | `getAdminAssurancePolicy` | 200 |
| POST | `/api/admin/assurance/policy` | `permit('assurance.policy')` → `limiter` | `endpoint` | `postAdminAssurancePolicy` | 201 |
| POST | `/api/admin/assurance/policy/:id/decide` | `permit('assurance.policy')` → `limiter` | `endpoint` | `postAdminAssurancePolicyByIdDecide` | 200 |
| GET | `/api/privacy` | `auth` → `memberOnly` | `endpoint` | `getPrivacy` | 200 |
| POST | `/api/privacy` | `auth` → `memberOnly` → `limiter` | `endpoint` | `postPrivacy` | 201 |
| GET | `/api/admin/privacy` | `permit('privacy.manage')` | `endpoint` | `getAdminPrivacy` | 200 |
| POST | `/api/admin/privacy/:id/propose` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyByIdPropose` | 200 |
| POST | `/api/admin/privacy/decisions/:id` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyDecisionsById` | 200 |
| POST | `/api/admin/privacy/holds` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyHolds` | 201 |
| POST | `/api/admin/privacy/holds/:id/release` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyHoldsByIdRelease` | 200 |
| POST | `/api/admin/privacy/purges` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyPurges` | 201 |
| POST | `/api/admin/privacy/purges/:id/decide` | `permit('privacy.manage')` → `limiter` | `endpoint` | `postAdminPrivacyPurgesByIdDecide` | 200 |
| GET | `/api/admin/incidents` | `permit('security.incidents')` | `endpoint` | `getAdminIncidents` | 200 |
| GET | `/api/admin/incidents/:id` | `permit('security.incidents')` | `endpoint` | `getAdminIncidentsById` | 200 |
| POST | `/api/admin/incidents` | `permit('security.incidents')` → `limiter` | `endpoint` | `postAdminIncidents` | 201 |
| POST | `/api/admin/incidents/:id/events` | `permit('security.incidents')` → `limiter` | `endpoint` | `postAdminIncidentsByIdEvents` | 200 |

## Auth

[Routes](../src/api/auth.ts) · [Services](../src/services/auth.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/session` | — | `publicEndpoint` | `getSession` | 200 |
| POST | `/api/register` | `limiter` | `publicEndpoint` | `postRegister` | 202 |
| POST | `/api/login` | `limiter` | `publicEndpoint` | `postLogin` | 200 |
| POST | `/api/mfa/login` | `limiter` | `challengeEndpoint` | `postMfaLogin` | 200 |
| POST | `/api/mfa/setup` | `limiter` → `auth` | `endpoint` | `postMfaSetup` | 200 |
| POST | `/api/mfa/enable` | `limiter` → `auth` | `endpoint` | `postMfaEnable` | 200 |
| POST | `/api/mfa/recovery/start` | `limiter` | `challengeEndpoint` | `postMfaRecoveryStart` | 200 |
| POST | `/api/mfa/recovery/setup` | `limiter` | `challengeEndpoint` | `postMfaRecoverySetup` | 200 |
| POST | `/api/mfa/recovery/finish` | `limiter` | `challengeEndpoint` | `postMfaRecoveryFinish` | 200 |
| POST | `/api/mfa/recovery-codes` | `limiter` → `auth` | `endpoint` | `postMfaRecoveryCodes` | 200 |
| POST | `/api/account/password` | `limiter` → `auth` | `endpoint` | `postAccountPassword` | 200 |
| GET | `/api/account/sessions` | `auth` | `endpoint` | `getAccountSessions` | 200 |
| POST | `/api/account/sessions/revoke` | `limiter` → `auth` | `endpoint` | `postAccountSessionsRevoke` | 200 |
| POST | `/api/logout` | — | `publicEndpoint` | `postLogout` | 200 |
| PATCH | `/api/profile` | `auth` | `endpoint` | `updateProfile` | 200 |
| GET | `/api/account/notifications` | `auth` | `endpoint` | `getAccountNotifications` | 200 |
| PATCH | `/api/account/notifications` | `auth` | `endpoint` | `updateAccountNotifications` | 200 |

## Billing

[Routes](../src/api/billing.ts) · [Services](../src/services/billing.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/billing` | `auth` → `memberOnly` | `endpoint` | `getBilling` | 200 |
| GET | `/api/billing/:id/qr` | `auth` → `memberOnly` → `limit` | `endpoint` | `getBillingByIdQr` | 200 |
| POST | `/api/billing` | `auth` → `memberOnly` → `limit` | `endpoint` | `postBilling` | 201 |
| POST | `/api/billing/:id/cancel` | `auth` → `memberOnly` → `limit` | `endpoint` | `postBillingByIdCancel` | 200 |
| POST | `/api/billing/:id/pay` | `auth` → `memberOnly` → `limit` | `endpoint` | `postBillingByIdPay` | 200 |
| POST | `/api/billing/:id/dispute` | `auth` → `memberOnly` → `limit` | `endpoint` | `postBillingByIdDispute` | 201 |
| POST | `/api/billing/:id/refund` | `auth` → `memberOnly` → `limit` | `endpoint` | `postBillingByIdRefund` | 200 |
| GET | `/api/admin/payment-review` | `permit('finance.review')` | `endpoint` | `getAdminPaymentReview` | 200 |
| POST | `/api/admin/payment-review/:id` | `permit('finance.review')` → `limit` | `endpoint` | `postAdminPaymentReviewById` | 200 |

## Commerce

[Routes](../src/api/commerce.ts) · [Services](../src/services/commerce.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/portfolio` | `auth` → `memberOnly` | `endpoint` | `getPortfolio` | 200 |
| GET | `/api/store` | `auth` → `memberOnly` | `endpoint` | `getStore` | 200 |
| POST | `/api/store` | `auth` → `memberOnly` → `limit` | `endpoint` | `postStore` | 201 |
| POST | `/api/store/:id/retire` | `auth` → `memberOnly` → `limit` | `endpoint` | `postStoreByIdRetire` | 200 |
| POST | `/api/store/:id/order` | `auth` → `memberOnly` → `limit` | `endpoint` | `postStoreByIdOrder` | 201 |
| GET | `/api/payroll` | `auth` → `memberOnly` | `endpoint` | `getPayroll` | 200 |
| POST | `/api/payroll` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPayroll` | 200 |

## Communication

[Routes](../src/api/communication.ts) · [Services](../src/services/communication.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/threads` | `auth` | `endpoint` | `getThreads` | 200 |
| POST | `/api/threads` | `auth` | `endpoint` | `postThreads` | 201 |
| GET | `/api/threads/:id` | `auth` | `endpoint` | `getThreadsById` | 200 |
| POST | `/api/threads/:id/messages` | `auth` | `endpoint` | `postThreadsByIdMessages` | 200 |
| POST | `/api/admin/threads/:id/status` | `permit('support.manage')` | `endpoint` | `postAdminThreadsByIdStatus` | 200 |
| GET | `/api/admin/support/config` | `permit('support.manage')` | `endpoint` | `getAdminSupportConfig` | 200 |
| POST | `/api/admin/support/priorities` | `permit('support.configure')` | `endpoint` | `postAdminSupportPriorities` | 200 |
| POST | `/api/admin/threads/:id/assign` | `permit('support.manage')` | `endpoint` | `postAdminThreadsByIdAssign` | 200 |
| POST | `/api/admin/threads/:id/notes` | `permit('support.manage')` | `endpoint` | `postAdminThreadsByIdNotes` | 200 |
| GET | `/api/news` | `auth` | `endpoint` | `getNews` | 200 |
| GET | `/api/admin/news` | `permit('newsletter.manage')` | `endpoint` | `getAdminNews` | 200 |
| POST | `/api/admin/news` | `permit('newsletter.manage')` | `endpoint` | `postAdminNews` | 200 |
| POST | `/api/admin/news/:id/schedule` | `permit('newsletter.manage')` | `endpoint` | `postAdminNewsByIdSchedule` | 200 |
| POST | `/api/admin/news/:id/publish` | `permit('newsletter.manage')` | `endpoint` | `postAdminNewsByIdPublish` | 200 |
| GET | `/api/alerts` | `auth` | `endpoint` | `getAlerts` | 200 |
| POST | `/api/alerts/read` | `auth` | `endpoint` | `postAlertsRead` | 200 |
| GET | `/api/admin/audit` | `permit('audit.read')` | `endpoint` | `getAdminAudit` | 200 |

## Compliance

[Routes](../src/api/compliance.ts) · [Services](../src/services/compliance.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/compliance/status` | `auth` | `endpoint` | `getComplianceStatus` | 200 |
| GET | `/api/admin/compliance` | `permitAny('compliance.review', 'compliance.approve')` | `endpoint` | `getAdminCompliance` | 200 |
| GET | `/api/admin/compliance/:id` | `permitAny('compliance.review', 'compliance.approve')` | `endpoint` | `getAdminComplianceById` | 200 |
| POST | `/api/admin/compliance/:id/submit` | `permit('compliance.review')` | `endpoint` | `postAdminComplianceByIdSubmit` | 201 |
| POST | `/api/admin/compliance/cases/:id/decide` | `permit('compliance.approve')` | `endpoint` | `postAdminComplianceCasesByIdDecide` | 200 |
| GET | `/api/admin/compliance-config` | `permit('configuration.manage')` | `endpoint` | `getAdminComplianceConfig` | 200 |
| POST | `/api/admin/compliance-config/checks` | `permit('configuration.manage')` | `endpoint` | `postAdminComplianceConfigChecks` | 200 |
| POST | `/api/admin/compliance-config/risks` | `permit('configuration.manage')` | `endpoint` | `postAdminComplianceConfigRisks` | 200 |

## Documents

[Routes](../src/api/documents.ts) · [Services](../src/services/documents.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/documents` | `auth` | `endpoint` | `getDocuments` | 200 |
| GET | `/api/documents/history` | `auth` | `endpoint` | `getDocumentsHistory` | 200 |
| POST | `/api/documents/:requirement` | `auth` → `uploadLimiter` → `documentUpload` | `endpoint` | `postDocumentsByRequirement` | 201 |
| GET | `/api/documents/file/:id` | `auth` | `endpoint` | `getDocumentsFileById` | 200 |
| GET | `/api/admin/tickets` | `permit('tickets.review')` | `endpoint` | `getAdminTickets` | 200 |
| POST | `/api/admin/tickets/:id/rescan` | `permit('tickets.review')` → `uploadLimiter` | `endpoint` | `postAdminTicketsByIdRescan` | 200 |
| POST | `/api/admin/tickets/:id/review` | `permit('tickets.review')` | `endpoint` | `postAdminTicketsByIdReview` | 200 |
| GET | `/api/admin/requirements` | `permit('configuration.manage')` | `endpoint` | `getAdminRequirements` | 200 |
| POST | `/api/admin/requirements` | `permit('configuration.manage')` | `endpoint` | `postAdminRequirements` | 200 |
| GET | `/api/admin/reasons` | `permitAny('configuration.manage', 'tickets.review')` | `endpoint` | `getAdminReasons` | 200 |
| POST | `/api/admin/reasons` | `permit('configuration.manage')` | `endpoint` | `postAdminReasons` | 200 |
| GET | `/api/admin/members` | `permit('members.read')` | `endpoint` | `getAdminMembers` | 200 |
| POST | `/api/admin/members/:id/status` | `permit('members.suspend')` | `endpoint` | `postAdminMembersByIdStatus` | 200 |

## Experience

[Routes](../src/api/experience.ts) · [Services](../src/services/experience.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/manifest.webmanifest` | — | `publicEndpoint` | `getManifestWebmanifest` | 200 |
| GET | `/app-icon/:size` | — | `publicEndpoint` | `getAppIconBySize` | 200 |
| GET | `/api/layout` | `auth` → `memberOnly` | `endpoint` | `getLayout` | 200 |
| POST | `/api/layout` | `auth` → `memberOnly` → `limit` | `endpoint` | `postLayout` | 200 |
| GET | `/api/push` | `auth` | `endpoint` | `getPush` | 200 |
| POST | `/api/push` | `auth` → `limit` | `endpoint` | `postPush` | 200 |
| POST | `/api/push/:id/remove` | `auth` → `limit` | `endpoint` | `postPushByIdRemove` | 200 |
| GET | `/api/admin/daily-reports` | `permit('finance.read')` | `endpoint` | `getAdminDailyReports` | 200 |
| GET | `/api/transactions` | `auth` → `memberOnly` | `endpoint` | `getTransactions` | 200 |

## Finance

[Routes](../src/api/finance.ts) · [Services](../src/services/finance.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/finance` | `auth` | `endpoint` | `getFinance` | 200 |
| GET | `/api/finance/history` | `auth` | `endpoint` | `getFinanceHistory` | 200 |
| POST | `/api/finance/transfer` | `auth` → `financialLimiter` | `endpoint` | `postFinanceTransfer` | 200 |
| GET | `/api/products` | `auth` | `endpoint` | `getProducts` | 200 |
| GET | `/api/orders` | `auth` | `endpoint` | `getOrders` | 200 |
| POST | `/api/orders` | `auth` → `financialLimiter` | `endpoint` | `postOrders` | 202 |
| GET | `/api/admin/finance` | `permit('finance.read')` | `endpoint` | `getAdminFinance` | 200 |
| POST | `/api/admin/finance/pause` | `permit('finance.pause')` → `financialLimiter` | `endpoint` | `postAdminFinancePause` | 200 |
| GET | `/gateway/v1/provision` | `limiter` → `gatewayAuth` | `gatewayEndpoint` | `getGatewayV1Provision` | 200 |
| GET | `/gateway/v1/orders` | `limiter` → `gatewayAuth` | `gatewayEndpoint` | `getGatewayV1Orders` | 200 |
| POST | `/gateway/v1/events` | `limiter` → `raw` → `gatewayAuth` | `gatewayEndpoint` | `postGatewayV1Events` | 200 |

## Governance

[Routes](../src/api/governance.ts) · [Services](../src/services/governance.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/admin/governance` | `permit('finance.read')` | `endpoint` | `getAdminGovernance` | 200 |
| GET | `/api/admin/governance/policies/history` | `permit('finance.read')` | `endpoint` | `getAdminGovernancePoliciesHistory` | 200 |
| POST | `/api/admin/governance/policies` | `permit('finance.policy')` → `limiter` | `endpoint` | `postAdminGovernancePolicies` | 201 |
| POST | `/api/admin/governance/policies/:id/decide` | `permit('finance.policy')` → `limiter` | `endpoint` | `postAdminGovernancePoliciesByIdDecide` | 200 |
| POST | `/api/admin/governance/orders/:id/review` | `permit('finance.review')` → `limiter` | `endpoint` | `postAdminGovernanceOrdersByIdReview` | 200 |
| GET | `/api/admin/governance/reconciliation` | `permit('finance.read')` | `endpoint` | `getAdminGovernanceReconciliation` | 200 |
| GET | `/api/admin/governance/reconciliation/:id` | `permit('finance.read')` | `endpoint` | `getAdminGovernanceReconciliationById` | 200 |
| POST | `/api/admin/governance/reconciliation` | `permit('finance.reconcile')` → `limiter` | `endpoint` | `postAdminGovernanceReconciliation` | 201 |
| POST | `/api/admin/governance/findings/:id/acknowledge` | `permit('finance.reconcile')` → `limiter` | `endpoint` | `postAdminGovernanceFindingsByIdAcknowledge` | 200 |
| GET | `/api/admin/access-reviews` | `permit('access.review')` | `endpoint` | `getAdminAccessReviews` | 200 |
| POST | `/api/admin/access-reviews/:id` | `permit('access.review')` → `limiter` | `endpoint` | `postAdminAccessReviewsById` | 201 |

## Health

[Routes](../src/api/health.ts) · [Services](../src/services/health.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/healthz` | — | `publicEndpoint` | `health` | 200 |
| GET | `/readyz` | — | `readinessEndpoint` | `readiness` | 200 |

## Internal

[Routes](../src/api/internal.ts) · [Services](../src/services/internal.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/payments` | `auth` → `memberOnly` | `endpoint` | `getPayments` | 200 |
| POST | `/api/payments/accounts` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPaymentsAccounts` | 201 |
| POST | `/api/payments/accounts/:id/archive` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPaymentsAccountsByIdArchive` | 200 |
| POST | `/api/payments/beneficiaries` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPaymentsBeneficiaries` | 201 |
| POST | `/api/payments/beneficiaries/:id` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPaymentsBeneficiariesById` | 200 |
| POST | `/api/payments/transfer` | `auth` → `memberOnly` → `transferLimit` | `endpoint` | `postPaymentsTransfer` | 200 |
| GET | `/api/admin/internal-report` | `permit('finance.read')` | `endpoint` | `getAdminInternalReport` | 200 |

## Management

[Routes](../src/api/management.ts) · [Services](../src/services/management.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/admin/markets` | `permit('finance.policy')` | `endpoint` | `getAdminMarkets` | 200 |
| POST | `/api/admin/assets` | `permit('finance.policy')` → `limit` | `endpoint` | `postAdminAssets` | 200 |
| POST | `/api/admin/rates` | `permit('finance.policy')` → `limit` | `endpoint` | `postAdminRates` | 200 |
| GET | `/api/admin/analytics` | `permit('finance.read')` | `endpoint` | `getAdminAnalytics` | 200 |
| GET | `/api/admin/holds` | `permit('members.suspend')` | `endpoint` | `getAdminHolds` | 200 |
| POST | `/api/admin/holds` | `permit('members.suspend')` → `limit` | `endpoint` | `postAdminHolds` | 200 |
| POST | `/api/admin/holds/release` | `permit('members.suspend')` → `limit` | `endpoint` | `postAdminHoldsRelease` | 200 |
| POST | `/api/admin/roles` | `permit('staff.manage')` → `limit` | `endpoint` | `postAdminRoles` | 200 |
| GET | `/api/admin/identity` | `permit('branding.manage')` | `endpoint` | `getAdminIdentity` | 200 |
| POST | `/api/admin/organizations` | `permit('branding.manage')` → `limit` | `endpoint` | `postAdminOrganizations` | 200 |
| POST | `/api/admin/organizations/activate` | `permit('branding.manage')` → `limit` | `endpoint` | `postAdminOrganizationsActivate` | 200 |
| POST | `/api/admin/templates` | `permit('branding.manage')` → `limit` | `endpoint` | `postAdminTemplates` | 200 |

## Membership

[Routes](../src/api/membership.ts) · [Services](../src/services/membership.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/admin/overview` | `admin` | `endpoint` | `getAdminOverview` | 200 |
| GET | `/api/enrolment` | — | `publicEndpoint` | `getEnrolment` | 200 |
| GET | `/api/membership` | `auth` → `memberOnly` | `endpoint` | `getMembership` | 200 |
| POST | `/api/membership/profile` | `auth` → `memberOnly` | `endpoint` | `postMembershipProfile` | 200 |
| POST | `/api/membership/accept` | `auth` → `memberOnly` | `endpoint` | `postMembershipAccept` | 200 |
| GET | `/api/admin/membership` | `permit('membership.configure')` | `endpoint` | `getAdminMembership` | 200 |
| GET | `/api/admin/member-details/:number` | `permit('membership.private')` | `endpoint` | `getAdminMemberDetailsByNumber` | 200 |
| POST | `/api/admin/membership` | `permit('membership.configure')` → `limit` | `endpoint` | `postAdminMembership` | 200 |
| GET | `/api/vendor` | `auth` → `memberOnly` | `endpoint` | `getVendor` | 200 |
| POST | `/api/vendor` | `auth` → `memberOnly` → `limit` | `endpoint` | `postVendor` | 201 |
| GET | `/api/admin/vendors` | `permit('vendors.review')` | `endpoint` | `getAdminVendors` | 200 |
| POST | `/api/admin/vendors/:id` | `permit('vendors.review')` → `limit` | `endpoint` | `postAdminVendorsById` | 200 |
| GET | `/api/admin/member-report` | `permit('membership.report')` | `endpoint` | `getAdminMemberReport` | 200 |

## Operations

[Routes](../src/api/operations.ts) · [Services](../src/services/operations.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/branding` | — | `publicEndpoint` | `getBranding` | 200 |
| GET | `/api/branding/logo` | — | `publicEndpoint` | `getBrandingLogo` | 200 |
| POST | `/api/admin/branding/logo` | `permit('branding.manage')` → `logoUpload` | `endpoint` | `postAdminBrandingLogo` | 200 |
| POST | `/api/admin/branding/logo/remove` | `permit('branding.manage')` | `endpoint` | `postAdminBrandingLogoRemove` | 200 |
| POST | `/api/account/locale` | `auth` | `endpoint` | `postAccountLocale` | 200 |
| POST | `/api/admin/branding` | `permit('branding.manage')` | `endpoint` | `postAdminBranding` | 200 |
| GET | `/api/admin/announcements` | `permit('newsletter.manage')` | `endpoint` | `getAdminAnnouncements` | 200 |
| POST | `/api/admin/announcements` | `permit('newsletter.manage')` | `endpoint` | `postAdminAnnouncements` | 201 |
| GET | `/api/admin/operations` | `permit('audit.read')` | `endpoint` | `getAdminOperations` | 200 |

## Orders

[Routes](../src/api/orders.ts) · [Services](../src/services/orders.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/cart` | `auth` → `memberOnly` | `endpoint` | `getCart` | 200 |
| POST | `/api/cart/:item/quantity` | `auth` → `memberOnly` → `limit` | `endpoint` | `postCartByItemQuantity` | 200 |
| POST | `/api/cart/checkout` | `auth` → `memberOnly` → `limit` | `endpoint` | `postCartCheckout` | 201 |
| GET | `/api/store-orders` | `auth` → `memberOnly` | `endpoint` | `getStoreOrders` | 200 |
| POST | `/api/store-orders/:id` | `auth` → `memberOnly` → `limit` | `endpoint` | `postStoreOrdersById` | 200 |

## Passkeys

[Routes](../src/api/passkeys.ts) · [Services](../src/services/passkeys.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/account/passkeys` | `auth` | `endpoint` | `getAccountPasskeys` | 200 |
| POST | `/api/account/passkeys/register/options` | `limiter` → `auth` | `endpoint` | `postAccountPasskeysRegisterOptions` | 200 |
| POST | `/api/account/passkeys/register/verify` | `limiter` → `auth` | `endpoint` | `postAccountPasskeysRegisterVerify` | 200 |
| POST | `/api/mfa/passkey/options` | `limiter` | `challengeEndpoint` | `postMfaPasskeyOptions` | 200 |
| POST | `/api/mfa/passkey/verify` | `limiter` | `challengeEndpoint` | `postMfaPasskeyVerify` | 200 |
| POST | `/api/account/passkeys/:id/remove` | `limiter` → `auth` | `endpoint` | `postAccountPasskeysByIdRemove` | 200 |

## Plans

[Routes](../src/api/plans.ts) · [Services](../src/services/plans.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/plans` | `auth` → `memberOnly` | `endpoint` | `getPlans` | 200 |
| POST | `/api/plans/controls` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPlansControls` | 200 |
| POST | `/api/plans` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPlans` | 201 |
| POST | `/api/plans/:id/cancel` | `auth` → `memberOnly` → `limit` | `endpoint` | `postPlansByIdCancel` | 200 |

## Protection

[Routes](../src/api/protection.ts) · [Services](../src/services/protection.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/account/protection` | `auth` | `endpoint` | `getAccountProtection` | 200 |
| POST | `/api/account/freeze` | `auth` → `memberOnly` → `limit` | `endpoint` | `postAccountFreeze` | 200 |
| POST | `/api/account/freeze/:id/request` | `auth` → `memberOnly` → `limit` | `endpoint` | `postAccountFreezeByIdRequest` | 200 |
| POST | `/api/account/release/:id/withdraw` | `auth` → `memberOnly` → `limit` | `endpoint` | `postAccountReleaseByIdWithdraw` | 200 |
| GET | `/api/admin/freezes` | `permit('members.suspend')` | `endpoint` | `getAdminFreezes` | 200 |
| POST | `/api/admin/release/:id` | `permit('members.suspend')` → `limit` | `endpoint` | `postAdminReleaseById` | 200 |

## Sandbox

[Routes](../src/api/sandbox.ts) · [Services](../src/services/sandbox.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/sandbox/availability` | `auth` | `endpoint` | `getSandboxAvailability` | 200 |
| GET | `/api/sandbox` | `sandboxEnabled` → `auth` → `memberOnly` | `endpoint` | `getSandbox` | 200 |
| POST | `/api/sandbox/start` | `sandboxEnabled` → `auth` → `memberOnly` → `limiter` | `endpoint` | `postSandboxStart` | 200 |
| POST | `/api/sandbox/transfer` | `sandboxEnabled` → `auth` → `memberOnly` → `limiter` | `endpoint` | `postSandboxTransfer` | 200 |
| POST | `/api/sandbox/orders` | `sandboxEnabled` → `auth` → `memberOnly` → `limiter` | `endpoint` | `postSandboxOrders` | 201 |
| POST | `/api/sandbox/orders/:id/cancel` | `sandboxEnabled` → `auth` → `memberOnly` → `limiter` | `endpoint` | `postSandboxOrdersByIdCancel` | 200 |
| POST | `/api/sandbox/orders/:id/dispute` | `sandboxEnabled` → `auth` → `memberOnly` → `limiter` | `endpoint` | `postSandboxOrdersByIdDispute` | 201 |
| GET | `/api/admin/sandbox` | `sandboxEnabled` → `permit('sandbox.manage')` | `endpoint` | `getAdminSandbox` | 200 |
| POST | `/api/admin/sandbox/merchants` | `sandboxEnabled` → `permit('sandbox.manage')` → `limiter` | `endpoint` | `postAdminSandboxMerchants` | 200 |
| POST | `/api/admin/sandbox/products` | `sandboxEnabled` → `permit('sandbox.manage')` → `limiter` | `endpoint` | `postAdminSandboxProducts` | 200 |
| POST | `/api/admin/sandbox/orders/:id/transition` | `sandboxEnabled` → `permit('sandbox.manage')` → `limiter` | `endpoint` | `postAdminSandboxOrdersByIdTransition` | 200 |
| POST | `/api/admin/sandbox/disputes/:id/decide` | `sandboxEnabled` → `permit('sandbox.manage')` → `limiter` | `endpoint` | `postAdminSandboxDisputesByIdDecide` | 200 |

## Sharing

[Routes](../src/api/sharing.ts) · [Services](../src/services/sharing.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/requests` | `auth` → `memberOnly` | `endpoint` | `getRequests` | 200 |
| POST | `/api/requests` | `auth` → `memberOnly` → `limit` | `endpoint` | `postRequests` | 200 |
| POST | `/api/requests/:id/close` | `auth` → `memberOnly` → `limit` | `endpoint` | `postRequestsByIdClose` | 200 |
| POST | `/api/requests/:id/pay` | `auth` → `memberOnly` → `limit` | `endpoint` | `postRequestsByIdPay` | 200 |
| POST | `/api/proposals/:id/pay` | `auth` → `memberOnly` → `limit` | `endpoint` | `postProposalsByIdPay` | 200 |
| GET | `/api/sharing` | `auth` → `memberOnly` | `endpoint` | `getSharing` | 200 |
| POST | `/api/sharing` | `auth` → `memberOnly` → `limit` | `endpoint` | `postSharing` | 200 |
| POST | `/api/sharing/:id` | `auth` → `memberOnly` → `limit` | `endpoint` | `postSharingById` | 200 |
| POST | `/api/proposals` | `auth` → `memberOnly` → `limit` | `endpoint` | `postProposals` | 200 |
| POST | `/api/proposals/:id/close` | `auth` → `memberOnly` → `limit` | `endpoint` | `postProposalsByIdClose` | 200 |
| GET | `/api/admin/succession` | `permit('succession.review')` | `endpoint` | `getAdminSuccession` | 200 |
| POST | `/api/admin/succession/:id` | `permit('succession.review')` → `limit` | `endpoint` | `postAdminSuccessionById` | 200 |

## Staff

[Routes](../src/api/staff.ts) · [Services](../src/services/staff.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/admin/staff` | `permit('staff.manage')` | `endpoint` | `getAdminStaff` | 200 |
| POST | `/api/admin/staff/changes` | `permit('staff.manage')` → `limiter` | `endpoint` | `postAdminStaffChanges` | 201 |
| POST | `/api/admin/staff/changes/:id/decide` | `permit('staff.manage')` → `limiter` | `endpoint` | `postAdminStaffChangesByIdDecide` | 200 |
| POST | `/api/staff/invite/accept` | `limiter` | `publicEndpoint` | `postStaffInviteAccept` | 200 |
| GET | `/api/admin/delivery` | `permit('delivery.read')` | `endpoint` | `getAdminDelivery` | 200 |

## Statements

[Routes](../src/api/statements.ts) · [Services](../src/services/statements.ts)

| Method | Path | Guards | Adapter | Service | Status |
|---|---|---|---|---|---|
| GET | `/api/finance/statement` | `auth` | `endpoint` | `getFinanceStatement` | 200 |
| GET | `/api/admin/finance/reconciliation` | `permit('finance.read')` | `endpoint` | `getAdminFinanceReconciliation` | 200 |
