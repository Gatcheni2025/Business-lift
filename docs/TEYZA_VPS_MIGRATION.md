# Teyza VPS migration runbook

The owner has stopped using Google Cloud for hosting. This checkout has no SSH access. Run these steps on the VPS `102.202.44.226` (`261205100956.PaaS.Africa`). Public HTTPS stays `https://admin.teyza.co.za`.

This pull request is for review. Do not merge it until the owner accepts the auth and push decisions below.

## What this moves

- `teyzaMobile` runs as `teyza-mobile.service` on Node, behind nginx, at `/api/mobile/v1` and `/teyzaMobile`.
- Firestore documents are stored as JSON in PostgreSQL schema `teyza_platform`.
- Firebase Storage objects are copied to `/var/lib/teyza/files` and downloaded through signed `/api/files/v1/` URLs.
- Cloud Scheduler and Firestore triggers become `teyza-mobile-jobs.timer`, which runs every minute.
- New sign-in can use VPS email or phone OTP and a JWT session. Existing Firebase password hashes can be verified after the owner exports users and the project scrypt parameters.

## Decisions for the owner

1. **Auth cutover.** `TEYZA_AUTH_MODE=transition` is the default. The VPS API still needs a way to recognise current Firebase ID tokens until the Flutter app stores a VPS session. Switching straight to `vps` signs everyone out until they use email or phone OTP, or their exported password. Do not switch the app until OTP delivery by Zoho email, and SMS if phone login stays, has been tested.
2. **FCM.** Android push delivery still needs Firebase Cloud Messaging unless the owner accepts losing background push. This change keeps FCM as a delivery channel only. Hosting, Firestore, and Storage do not depend on it. Say if push should be dropped instead.
3. **Google Places.** Keep it as an external address API. The Places key stays on the server. Replacing it means a different maps provider.
4. **Google Play.** Keep Play package verification and Play signing as store requirements. They are not Google Cloud hosting.
5. **Firebase Auth during export.** `firebase auth:export` and the Firestore export still call Google once, from an admin machine, to read the old data. After import, the VPS does not need those services for shops, orders, chats, or files.

## Cutover

1. Back up PostgreSQL: `pg_dump -Fc teyza`.
2. Copy this repository's `services/teyza-vps-platform` and `services/teyza-mobile-v39` to `/opt/teyza-commerce/current`.
3. Apply `services/teyza-vps-platform/schema.sql`.
4. Create `/var/lib/teyza/files`, user `teyza`, and `/etc/teyza-mobile/runtime.env` from `deploy/runtime.env.example`.
5. On a machine that can still read Firebase, export Firestore and Auth:
   - `node services/teyza-vps-platform/scripts/export-firestore.js firestore.ndjson`
   - `firebase auth:export users.json --format=json --project business-lift-3c19c`
6. Copy those files to `/var/backups/teyza/` and import:
   - `node scripts/import-postgres.js /var/backups/teyza/firestore.ndjson`
   - `node scripts/import-auth-users.js /var/backups/teyza/users.json`
   - `node scripts/verify-counts.js /var/backups/teyza/firestore.ndjson.counts.json`
7. Copy Storage objects with `node scripts/copy-storage.js`, then `node scripts/rewrite-urls.js`.
8. Install the systemd units and the nginx snippet. Check `https://admin.teyza.co.za/api/mobile/v1/health`.
9. Build the app with `--dart-define=TEYZA_MOBILE_ENDPOINT=https://admin.teyza.co.za/api/mobile/v1` only after that health check passes.
10. Leave Cloud Functions running until the VPS health check, a signed-in shop read, and one payment webhook have succeeded.

Windows, dry run first:

```powershell
.\tools\vps-migration\Deploy-Teyza-Vps.ps1 -DryRun
.\tools\vps-migration\Invoke-Teyza-VpsCutover.ps1 -Step backup -DryRun
```

## Rollback

1. Point the app and nginx back to the Cloud Function URL.
2. `systemctl disable --now teyza-mobile.service teyza-mobile-jobs.timer`
3. Restore the PostgreSQL dump if the import must be undone.
4. Do not delete the Firebase project until the owner confirms the VPS copy.

## Checks in this repository

`npm test` in `services/teyza-vps-platform` covers document queries, a PostgreSQL transaction rollback, signed file URLs, Firebase scrypt verification, and imported-user sign-in.
