# VPS commerce checkout foundation (not a production deployment)

The December 8 production inventory has no running VPS merchant service. The public growth page accepts drafts only; /pay/ and /ads/ return 503. The retired Google merchant service must not be reactivated to bypass this gap.

This isolated change defines independent growth checkout records and a Paystack adapter. No migration has been applied, no runtime database grants are issued, no gateway routes are installed, and no provider keys or real payments are used by the tests.

- Listing billing (R99) is untouched. Voucher listing is not selling entitlement.
- Advertising is R29 per seven-day block, for explicitly confirmed one-time campaigns only. Continuous campaigns need a separate renewal/cancellation implementation.
- Selling uses the R99 price in test mode. Live selling remains blocked until an independent recurring plan, consent, renewal, cancellation, and legacy selling reconciliation exist.
- Historical finance must reconcile each registration and service before inserting a clearance. Never bulk-clear from a listing payment alone. Unresolved initialization and refund review must be reconciled before new checkout.
- Independently verify Paystack reference, amount, currency, live/test domain, buyer email, service metadata, paid timestamp and transaction ID. Test payments create no publication entitlements.
- Paid campaigns are pending publication. Start/end policy, ad moderation, public nearby feed, seller inventory and order APIs remain separate release work. No fake stock or adverts.

Next integration: test migration on a disposable PostgreSQL database with the real approved-owner schema; dedicated private verifier and owner gateway roles with separate least-privilege grants; server-side reconciliation and webhook/renewal/cancellation; provider test checkout and controlled live acceptance; eligible ads/feed and merchant catalogue; signed App contract tests. Do not run this migration on production yet.