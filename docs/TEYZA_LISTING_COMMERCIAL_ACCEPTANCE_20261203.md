# Enhanced listing commercial acceptance — 3 December 2026

Production evidence supplied by the operator:
- Backend revision teyzamobile-00065-yah, source SHA-256 aa896f0152a880c29c113cf0af7fe9868973270ecfc26b3c639218cfeb6e0ac2.
- Hosting dc78605a674ab5f1. New artwork, claim helper, claim page and both store redirects matched published checksums.
- Four approved consultants, three active/approved manual sender entries (Western Cape, Gauteng, KwaZulu-Natal), zero invalid active sender entries. Sender-only activation succeeded; no campaign activation or customer messages.
- Registration invitations, catalogPublished, termsPublished, paidListingAvailable and claimClientAccepted all false.

## Product boundary
The independently valued R99 enhanced listing is not the existing R99 selling membership. The complimentary grant already implements pending verification, approval, expiry and editable public introduction. The separate paid purchase/entitlement path is not implemented. Do not reuse the selling checkout or infer paid listing availability from deployment success. Do not modify price, paid plan or campaign flags based on this document.

## Review candidate
web/app-first/public/business-listing.html is an unpublished product and terms draft. It explicitly states not yet available, includes no checkout, no registration form, no script and no paid service link. Proposed terms version listing-12m-v1-20261203. Before commercial release, approve the actual enhanced feature set, complete independent paid listing purchase/fulfillment and price acceptance, review terms and publish final wording. Link final terms from the claim page and invitation flow. Do not publish the draft as an active offer.

## Acceptance sequence
1. Confirm signed Android and iOS QA clients (run 46910005823) open Business owner registration, accept exact invitation reference/link and separate permission choice. A synthetic format check alone is not redemption evidence.
2. Complete independent paid listing path (one explicit monthly purchase or renewal; no implicit debit from a free claim), provider confirmation and idempotent entitlement, without modifying selling/advertising membership.
3. Perform isolated test-environment full claim exercise before opening commercial controls. The production gates intentionally do not allow issuance while claimClientAccepted is false. Use an explicitly isolated backend/test data environment or add and validate an explicitly restricted test-only issuance path; do not set claimClientAccepted=true simply to make a test possible.
4. Verify unique NBC-bound reference, separately consented WhatsApp/email, actual Windows handoff, single-use claim, wrong recipient rejection, exact matching business, registration date and OPT-IN, credit pending until approval, 12 calendar months, no duplicate grant, no charge, no automatic renewal. Check original NBC reporting.
5. Confirm compatible claim-enabled public client distribution and current real paid offer availability. Publish catalog and terms with correct artwork. Verify all actual evidence before changing commercial flags.

No production changes made by this documentation or draft page. Historical geographic source remains reference-only; independent location confirmation remains required.
