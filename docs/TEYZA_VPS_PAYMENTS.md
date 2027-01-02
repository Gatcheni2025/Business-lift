# VPS booking, payment and Paystack webhook

The VPS is `102.202.44.226`, Ubuntu, nginx 1.28. HTTP redirects to `https://admin.teyza.co.za/`, which has a valid certificate for that name. These steps are for the owner to run. This checkout has no SSH access.

`TEYZA_PUBLIC_BASE_URL` defaults in the example file to `https://admin.teyza.co.za`. The Paystack webhook is then:

`https://admin.teyza.co.za/api/payments/v1/paystack-webhook`

A dedicated `api.teyza.co.za` name would be cleaner. The admin host currently serves the staff site, so an API name keeps payment callbacks off the admin hostname and lets the certificate and nginx rules stay separate. Do not switch the Paystack dashboard until the new host answers the webhook.

## Deploy

1. Copy the reviewed `services/teyza-mobile-v39` and `services/teyza-vps-registration` files to `/opt/teyza-commerce/current`.
2. Apply `services/teyza-vps-registration/commerce/037_lender_documents.sql` after a database backup.
3. Create user `teyza_lender_api` and `/var/lib/teyza-lender/private`.
4. Copy `teyza-payments.env.example` to `/etc/teyza-payments/runtime.env` and fill the secret values on the server.
5. Install `teyza-payments.service`, `teyza-lender-jobs.service` and `teyza-lender-jobs.timer`.
6. Add `nginx-teyza-payments.conf` to the `admin.teyza.co.za` server block, then `nginx -t` and reload nginx.
7. In Paystack, set the webhook to `https://admin.teyza.co.za/api/payments/v1/paystack-webhook` and enable `charge.success`, `invoice.update`, `invoice.payment_failed`, `subscription.not_renew` and `subscription.disable`.
8. Leave the existing Cloud Function webhook in place until Paystack delivery to the VPS URL is confirmed. Do not point both at live charges without checking duplicate handling.

Equivalent cron, if the timer is not used:

```cron
*/5 * * * * teyza_lender_api /usr/bin/node /opt/teyza-commerce/current/services/teyza-mobile-v39/lender-vps-jobs.js
```

## What this does not move

Shop orders, seller billing and catalogue records that still live in Firestore are not copied by this change. The VPS payment process reads the VPS document store. Existing Cloud Function, Firestore, Firebase Auth and Firebase Storage paths stay in the repository until the owner decides to retire them.
