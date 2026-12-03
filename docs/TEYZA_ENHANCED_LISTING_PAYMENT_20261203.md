# Enhanced listing registration and billing — proposed controlled release, 3 December 2026

Application baseline: 6304202cd91a667452b2df2067b38d9627ae17c0, deployed backend teyzamobile-00067-qoj; user confirmed login, seller signup and SMS verification work. Keep the separate SMS candidate separate until accepted.

## Commercial decision
- New business listing applicants must choose valid invitation or paid enhanced listing. Existing basic and already approved accounts are grandfathered. Do not enroll them in a new recurring debit.
- Eligible invitation: R1,188 credit, R99 x 12 calendar months, begins after Admin approval. No card verification fee, no payment, no automatic renewal. An invalid or expired invitation is not a payment authorization. The applicant must explicitly choose the paid route.
- Paid route: R10 one-time card verification, proposed full R10 refund once Paystack confirms the reusable authorization (refund processing and fees require acceptance). R99 monthly only after Admin approval, first verified R99 payment grants one calendar month. Future renewals require specific consent; cancel stops future charges. No R99 debit before approval; rejection/suspension/deletion or consent withdrawal prevents charging. Confirm refund and cancellation flow, pricing and terms before public use.
- Independent plan `enhanced_listing_monthly`. Never use or change the existing R99 selling membership or R29 advertising.
- Payment terms must state exactly when R10 is charged/refunded, when monthly debits begin, the renewal/cancellation conditions and what happens if approval is refused or delayed.

## App/store boundary
Google Play and Apple policies restrict directing a store app signup flow to third-party payment for digital features. Existing app distribution remains unchanged. Build the paid enrollment/card setup on the standalone Teyza website with same Firebase owner UID. Do not add an automatic external checkout redirect to Play/App Store builds unless the applicable policy/entitlement is reviewed and approved. The mobile application must read a server-confirmed enrollment state. Direct-distribution or web flows may be reviewed separately. Do not expose Paystack credentials to client.

## First implementation (this candidate)
listing-payment-policy.js is a pure server-only contract, with tests for card initialization, validated provider transaction matching, refund confirmation, approval gating, recurring lease, paid entitlement, cancellation, voucher and legacy-account protection. It does not call Paystack or Firestore, create any plan, refund, debit or enable a product. It is not a complete billing integration.

## Integration checklist
1. Exact claim and short link assets: compare Git blob bytes (not Windows checkout newline conversions); verify store destinations, reference copy/paste, actual issuance and one-time redemption. Keep campaign controls closed until acceptance.
2. Add authenticated website listing selection/checkout, separate verified consent and persisted enrollment decision for new applicants; add server-only payment documents with explicit deny rules and no raw authorization exposed in status responses. Read-only status for mobile.
3. Isolated Paystack test gateway adapter: initialize R10 card-only transaction (no plan field), match signed webhook plus server transaction verification, refund with deterministic reference and reconcile; verify reusable card remains valid after refund. Preserve immutable owner UID, business identity, consent version, email and references. No test transactions in production.
4. Server approval must require valid voucher or verified card for enrolled new paid applicants. Persist an atomic monthly payment lease only after verified approval and refund; recheck before each debit, reconcile uncertain results, never retry a pending lease blindly. Integrate verified paid listing period in public profile projection and introduction editing without granting product selling. Cancellation, rejection, disputes, refunds and account deletion must be handled before any real money activation.
5. Full isolated owner -> claim/payment -> approval -> entitlement exercise including expiry, invalid/reused claims, wrong recipient, no charge on voucher, rejected application, duplicate requests, cancellation, interrupted checkout, failed payment, and same-UID auth. Test real device claim link, exact NBC attribution and registered location/category. Review store policy and device acceptance.
6. Review commercial terms and explicit activation separately. No campaign, payment or production settings changed by this branch.

Sources: https://paystack.com/docs/payments/recurring-charges/ ; https://paystack.com/docs/api/refund/ ; https://developer.apple.com/app-store/review/guidelines/ ; https://support.google.com/googleplay/android-developer/answer/9858738
