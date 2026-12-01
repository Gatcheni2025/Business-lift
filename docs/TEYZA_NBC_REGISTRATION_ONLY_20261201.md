# Teyza — independent NBC registration-only release (1 December 2026)

## Scope
Base: previously reported live restricted-access release `c142c3a732e81872cbae9ecec491e4a8c770743e`, backend revision `teyzamobile-00061-nov`. Verify actual current production provenance before deploying. This release does not include PR #252 or #253, geographic reference changes, mobile apps, payment changes, new Meta workers, or changes to Firestore rules or indexes.

New NBCs receive a distinct `teyzaNbcOnboarding` claim (not the legacy broad `teyzaAcquisitionAdmin` claim). Admin can allocate a province and reserve a verified company WhatsApp number with explicit shared-device confirmation. The reserved number remains inactive. Consultants can complete private password setup and email verification, sign in, and see only their own registration status. They cannot access operational acquisition queues or send messages. Existing full Admin and existing restricted accounts are not migrated by this release. Operational pilot activation is separate.

## Release order
1. Verify independent PR CI at its exact head and inspect diff against the pinned base. Confirm four-account capacity, shared number reservations, duplicate rejection, private email setup, operational denial, seller/shopper/full Admin regressions.
2. Read-only production preflight in an authenticated local Firebase/gcloud environment: confirm project, current Cloud Functions source provenance, Cloud Run traffic and revision, live Hosting version/config and file hashes, deployed rules, and production health. If the current backend or Admin files differ from the reviewed base, stop and reconcile. Never replace newer live source with an older branch.
3. Stage the onboarding flow and check that a verified employee sees only their own status. Do not create real employee accounts before staging and production release acceptance.
4. Deploy ONLY the existing teyzaMobile HTTPS handler with the isolated deploy helper after preflight and independent validation. Preserve every other function, secret, trigger, billing state, and deployment config. Verify health before a scoped Hosting clone updates only /js/teyza-app-admin.js and /js/teyza-operations.js. Preserve all unrelated paths, routes, headers and files; retain the preceding version and backend revision for rollback. Do not use a broad overlay or full Firebase deploy.
5. In incognito verify full Admin Users & Access registration form and sign-in; then register four individual confirmed employee emails. Reserve numbers only after verifying company ownership and authorised linked-device access. No sending activation or live messages.

## Rollback
Pause account creation. Record every newly provisioned or partial onboarding UID; suspend accounts and revoke sessions before restoring the preceding backend/Hosting. Retain audit/profile/reservation history. Do not convert accounts to legacy acquisition scope. Check for concurrent releases before restoration. Do not overwrite a newer unrelated release.

## Remaining blockers
The broader operational rollout still requires independently certified geography, verified province/portfolio isolation, production rules and privacy review, and live consent-based WhatsApp handoff acceptance. These are not bypassed by onboarding. Actual email addresses still required; do not guess or commit personal data. No actual employee accounts, emails or production writes were performed by this development change.
