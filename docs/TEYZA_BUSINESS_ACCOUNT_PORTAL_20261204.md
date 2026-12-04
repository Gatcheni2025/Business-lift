# Teyza Business Account Centre — 4 December 2026

## Scope
Sellers register at /business-register.html with Google, Apple or a code sent by WhatsApp. Existing Google and Apple owners can enable WhatsApp for their verified number from Overview after a recent sign-in. The portal and mobile app share the Firebase UID. New phone-first owners verify their contact email before registration. Facebook and password users can link a supported provider to their original account using the app.

The website holds registration, verification, plans and billing documents. A confirmed submission opens /business-app.html. On phones it tries teyza://open, then offers the official app store. Desktop shows both stores. The handoff carries no identifiers or credentials. The app holds orders, products, chat, sales, deliveries and shopper payment setup.

Registration uses existing signed Google address and claim receipts, consent,
private evidence service, current browser camera capture (manual review, not
automatic liveness proof), linked phone OTP and server-side onboarding progress.
Only completed, saved steps resume across sessions; unsaved fields, photos,
OTP state and voucher reference are not cached locally. A voucher is verified
on final submission. Browser and backend acceptance on the real domain are
still required before redirecting any registration entry point.

## Plans
Basic listing is free. R99 selling and R99 enhanced listing are separate
products. Upgrade controls appear only from matched server eligibility.
The existing modern checkout pages handle the actual consent and provider
checkout. Selling renewal management opens the exact Paystack management URL
returned by the owner-scoped API; cancellation is not marked complete locally.
Enhanced-listing cancellation uses its existing separate endpoint and requires
confirmation. The national enhanced-listing paid gate stays closed until the
app-store policy issue is resolved. Website registration alone is not a store
payment-policy exemption. Voucher claims never enrol a paid plan.

Invoices & receipts show existing owned subscription invoices and verified live
selling membership receipts; no pending payment, trial/voucher or scheduled
renewal is represented as an invoice. The printable document is a record
summary, not a newly issued tax invoice. Formal invoices, full enhanced-listing
renewal history, and archived statements need a separate server-side document
issuance/reconciliation workflow if required; no fabricated VAT or tax details.

## Acceptance and release
Node source contract tests: tools/app-first-release/business-account.test.cjs.
Chromium fixture suite: tools/app-first-release/business-account.browser.cjs.
The latter blocks real Firebase/Paystack requests, uses synthetic auth, evidence
and payments, checks 320/390/1365 px, sign-out account isolation, full registration,
Google claim, OTP/camera, voucher, cancellation and document display, and exports
screenshots under premium-site-previews. This is not evidence of real authentication,
camera permissions, SMS delivery, provider cancellation or store approval.

The original four-file publisher is pinned to the earlier Google-first preview. This revision needs a coordinated backend, app and Hosting release. The Functions are teyzaWhatsAppLogin, teyzaSupportChatNotification, teyzaSellerMessageNotification and teyzaSellerPushNotification. WhatsApp uses the existing Meta phone number ID and access-token secret with TEYZA_WHATSAPP_LOGIN_TEMPLATE and TEYZA_WHATSAPP_LOGIN_LANGUAGE (default en). The template must be approved for authentication with a copy-code button. Bind a dedicated random secret of at least 32 bytes named TEYZA_WHATSAPP_LOGIN_KEY to the login function for challenge proofs and rate-limit keys. Set Firestore TTL on expiresAt for teyzaWhatsAppLoginChallenges and teyzaWhatsAppLoginLimits to clean up expired records. Expiry and attempt limits are enforced by the service itself.

Run `node tools/app-first-release/business-account-rollout.cjs --check` for the file manifest. With the normal authenticated Firebase release environment, `--stage` publishes the six account and handoff files on the live domain for direct URL acceptance. After acceptance, `--activate` verifies those staged file hashes, publishes the five seller entry files and changes the existing Hosting registration redirects. The redirects take precedence over static HTML. The download page also has a direct registration link for browsers with a cached legacy redirect. Each phase records its own prior Hosting version. Use `--rollback-activate` or `--rollback-stage` to restore the corresponding prior version while its release is current.

Use a consenting owner on Android and iPhone to verify real sign-in, the installation fallback, opening an installed app, camera access, and returning to the same business UID. Send a shopper message and a support reply to that owner. Check the in-app popup while Teyza is open, notification taps while backgrounded and after a cold start, and replies in the correct conversation. Phone alerts depend on notification permission and device settings.
