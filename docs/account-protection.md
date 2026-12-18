# Account protection and spending freezes

[Documentation](README.md) · [Security](../SECURITY.md) · [Current release procedure](deployment.md)

> This guide covers the features introduced in phase 12. Its migration notes describe that upgrade. For a new release, apply the complete migration set using the current release procedure.

## Set up two-factor authentication

An authenticator is an app on your phone that gives you a six-digit code. You use this code together with your password when you sign in.

1. Open **Profile & security**. Under **Two-factor authentication**, select **Set up authenticator**.
2. Get your phone ready. If you already use an authenticator app, you can keep using it. Otherwise, open **I need help getting an authenticator app**. Choose Google Play on Android or the App Store on iPhone. Check that the app is Google Authenticator by Google, install it and open it.
3. Return to the portal, enter your portal password and select **Show QR code**.
4. If the portal is open on a computer or tablet, open your phone’s authenticator app. Tap **+**, choose **Scan a QR code**, allow camera access and point the phone at the square on the screen.
5. If the portal is open on the same phone, choose **Use a setup key** instead. Copy the key, switch to your authenticator and tap **+**. Choose **Enter a setup key**, enter the account name shown, paste the key and choose **Time based**. Tap **Add** and switch back to the portal.
6. Select **I can see a six-digit code**. Enter the code beside your account in the app. Select **Enable two-factor authentication**. The code changes every 30 seconds. If it expires, use the next one.
7. Write down your eight recovery codes. Keep them in a safe place away from your phone. Each one works once. Keep your authenticator app installed.

Keep the QR code, setup key, sign-in codes and recovery codes private. Never send them to support. If a code fails, check that your phone sets the time automatically and that you selected the right account.

### Replace a lost phone

Sign in with your password, select **Use a recovery code** and enter one unused recovery code. Select **Set up new authenticator** and follow the same steps. After confirmation, save the new recovery codes. Your previous recovery codes and passkeys no longer work. Contact support for identity recovery if you have lost both your phone and your codes.

## Member response

Open **Account protection** using the shield in the header or use **Find a page**. Ctrl+K or Cmd+K focuses search. Search works with translated page names and ignores accents. The mobile menu closes with Escape. Staff only see pages allowed by their permissions.

Review the most recent 30 security events and revoke unfamiliar sessions. A password acceptance records the first step and can still require MFA. The history excludes failed attempts, raw audit details, credentials and other members’ events. Session device descriptions come from the browser and do not prove identity.

If spending may be compromised, use **Freeze spending** in a signed-in member session with an enrolled authenticator. Acknowledge the impact and confirm. No additional code is needed to freeze. Accounts without an authenticator cannot authorize financial operations.

- The transaction blocks new debits from vault, main payment and named payment accounts. Incoming funds, earlier transactions, settlement or release of existing purchase reservations, and the separate practice ledger are outside this control.
- All active payment plans and subscriptions stop. Pending payment proposals on the member’s accounts are declined. Existing sharing arrangements remain in place. Review beneficiaries, sharing, orders and credentials before requesting release.
- Other sessions and all push registrations are removed. The initiating session stays open. A notification already sent may arrive. Change a compromised password, review passkeys and contact support separately. A freeze does not prevent fresh sign-ins.
- In-app alerts and security email for verified addresses record changes. Email requires a working delivery worker. The freeze does not depend on successful delivery.

## Releasing a freeze

1. The member submits a request with a password and a fresh authenticator code. Requests expire after 24 hours. Withdrawal, expiry, denial, password changes, authenticator recovery or suspension leave spending frozen. A new request is needed.
2. Staff with the members.suspend permission can open **Member freezes** in **Payments** or use the pending count on the overview. Requests nearest expiry appear first. Only the member can initiate a request.
3. Independently verify the member through an approved channel before approving. Do not ask for passwords or MFA codes. If identity cannot be verified, deny the request. The reviewer authenticates with their own password and fresh code. The decision records the reviewer and time. The identity check is an operator attestation.
4. Approval lifts only this member freeze. Any staff restrictions, joint approvals, spending limits and platform pause still apply. Stopped plans must be set up again. Members can re-register push devices from Dashboard settings when ready.

## Upgrade and verification

Use the [maintenance and recovery guide](deployment.md). Keep payments paused and the gateway disabled. Back up first, stop the web and operations services, apply migration 013 and reapply restricted grants as the migration owner. The release job runs these steps through dist/src/release-db.js. Check readiness and deploy both services at the same version. Existing balances, invoice lines, staff holds and schedules are unchanged by migration.

Rehearse a freeze on synthetic accounts. Verify that no debit posts, the member sees an alert, and a second session loses access. Check expired requests and competing reviewers. Confirm an independent staff hold survives release. Restore verification checks release evidence and active plans. During disaster recovery, reconcile freezes and staff decisions made after the backup against protected records before considering any financial restart. Never downgrade by dropping the guard with active freezes.

This release is for isolated acceptance. No crypto provider or live settlement is enabled. See [SECURITY.md](../SECURITY.md).
