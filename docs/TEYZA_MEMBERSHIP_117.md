# Teyza membership 117

This release separates business approval, collection and paid access. It does not migrate existing subscriptions, remove valid vouchers, or publish a public store release.

| New plan | Registration | First payment after approval | Monthly renewal | Selling |
|---|---:|---:|---:|---|
| Business Listing | R0 | R59 | R59 | Excluded |
| Business Plus | R0 | R59 | R99 | Included from the first paid month |

Advertising stays separate. Renewals use the payment date and a calendar month in Africa/Johannesburg. A cancelled plan retains its paid period. Repeated or uncertain payment attempts require reconciliation against the original reference.

## Release evidence

- [App source and checks](https://github.com/Gatcheni2025/Business-lift/commit/47814a670f0fcf2486e723658077d00b9f5c9343)
- [Android and internal TestFlight workflow](https://github.com/Gatcheni2025/Business-lift/actions/runs/49793900758)
- [Registration form, database, payment worker, app and public file comparison](https://github.com/Gatcheni2025/Business-lift/actions/runs/49794662741)

## VPS staging

Use the existing Ubuntu SSH session for ydguvhdz@102.202.44.226. This command stores a hash-checked installer and runs its rollback-only checks. No credential is printed.

```bash
sudo bash <<'BASH'
set -euo pipefail
umask 077
f=$(mktemp /root/teyza-117.XXXXXX)
trap 'rm -f "$f"' EXIT
curl --disable -fsS --proto '=https' --max-time 60 https://raw.githubusercontent.com/Gatcheni2025/Business-lift/ad37d65e0181b54f8ae3ddd2e9c7ec4738281b7f/tools/vps-deployment/install-membership-117.py -o "$f"
echo "f3049fc7a9208f51d713a31e0673fdeea609e9b215293accafec299c15ed4642  $f" | sha256sum -c -
mv -T "$f" /root/teyza-membership-117.py
python3 -I /root/teyza-membership-117.py preflight
BASH
```

## Payment mode and cutover

The only installable mode in this package is **hosted checkout after approval**. Registration collects no money and places no card hold. After approval the payment worker prepares an R59 Paystack checkout. The owner completes it from My business. Only verified payments give access. A reusable authorization returned by Paystack is encrypted for monthly renewal on that registration. Without one, the owner uses hosted checkout again.

Automatic **first** collection is intentionally inactive. The worker includes a tested verifier for a signed zero-amount event bound to a saved registration consent record. No component accepts raw card data. There is no live ADD_CARD collector or callback route in this release. Before enabling it, confirm that Paystack permits the merchant's ZAR integration to obtain an active reusable authorization. Integrate the approved collection surface with an immutable server record of the intake ID, email, tier, price, consent time and Paystack access code. Verify the signed callback using acceptZeroAuthorization. Only a dedicated registration consent explicitly authorizing R59 on approval and later renewals may supply that record. A R59 hold would be a separate choice.

Only deploy if the hosted mode is intended. Take a private database backup and verify a recovery point before cutover. On a successful preflight, the following command repeats the checks, installs the gateway, admin and registration changes, runs the migration and starts the worker. It affects real new registrations and enables live payment requests.

```bash
sudo python3 -I /root/teyza-membership-117.py install-hosted
```

## Operations

- Keep the new membership encryption key in the private server backup. Never regenerate it for an active deployment.
- Push requires the existing Firebase notification trigger, device registration, notification permission, firebase-admin on the worker module path and a private Firebase credential for business-lift-3c19c. The installer detects /opt/teyza-registration-payment/private/membership-firebase.json at install time. Without this binding the database retains events for later delivery. The app can still refresh status on sign-in or resume. Do not send credentials in chat.
- Check the first service run, then confirm a pending registration has no payment request and a rejected registration has no activation. On authorized test devices verify the approval popup and active receipt separately. An Apple build processing result does not prove delivery to a device.
- To pause new dispatches, stop the timer with `sudo systemctl disable --now teyza-membership-117.timer`. Allow the current service to finish. Review outstanding references and settle or reconcile them before re-enabling dispatch. Never manually duplicate a payment with an uncertain result.
- Prior to database commit, a detected failure restores replaced files. Once committed, preserve the ledger, key, pending references, and private backup directory. If a commit outcome is uncertain, inspect the database and systemd state before further deployment. Do not drop payment data or overwrite the server with an entire repository ZIP.

[Paystack card verification](https://paystack.com/docs/payments/charge-card/) · [Recurring charges](https://paystack.com/docs/v2/za/payments/recurring/charge-authorization) · [South African preauthorization](https://paystack.com/docs/v2/za/payments/channels/card-preauthorization)
