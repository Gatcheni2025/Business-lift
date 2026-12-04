# Teyza Business Account Centre — 4 December 2026

## Scope
Independent route /business-register.html. This is the owner registration,
verification, account classification, plans and billing-document portal. The
existing Android/iOS seller and shopper journeys stay unchanged until a later
explicitly reviewed mobile release. No customer products, customer chat, sales,
orders, delivery or shopper payment setup belongs on this page. Support chat
already exists in the app and is linked to Admin; the portal has a help-centre link.

Same Firebase project and authenticated UID; Google primary with existing-account
Apple/Facebook/email access retained so historical owners are not stranded.
Restricted NBC/staff accounts must use their existing authorised workspace; the
portal cannot create a duplicate seller if lookup is unavailable or inconsistent.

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

After successful candidate checks, publish ONLY the four new portal files with
business-account-release.cjs --publish-portal. The script checks original locality
release journals and live backend/worker revisions, preserves all 179 files and
the original Hosting config, and reads back published bytes. No old route or app
navigation changes. Then check real Google sign-in with an existing consenting
business, real mobile browser camera and OTP with an eligible owner, Google claim
and no-claim path, pending/approved/needs-correction states, voucher acceptance,
and invoice display. Do not initiate paid transactions just for UI acceptance.
Do not redirect /register.html or /claim.html until these checks are accepted.
Do not mark the paid enrollment or store-policy review flags based on this release.
