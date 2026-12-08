# Paystack combined commerce rollout

Provider: Paystack only. This branch contains the separate R99/month selling subscription ledger, recurring consent, delayed recurring creation, R29 per seven-day once-off advertising payment, signed webhook handling, hosted checkout and subscription management. The independent merchant and payment services are locked by default.

Live readiness is not established by GitHub CI alone. Before installing or enabling:
- Verify the exact signed candidate and its full acceptance workflow.
- Apply only migrations 001 through 006 in the controlled VPS deployment process, with a private backup and existing registration/finance baseline.
- Provision dedicated OS/PostgreSQL identities and protected systemd credentials. Never put the Paystack key in a repository, browser, command output or shared log.
- Verify a distinct Paystack selling plan with ZAR 9900 monthly and unlimited renewal, not a listing plan. Reconcile historical selling and advertising per registration; do not use a listing payment as selling clearance.
- Preserve the existing live Paystack webhook delivery. Validate fan-out or a compatible durable webhook receiver for both old and new references before opening live charges. Test mode must not publish entitlements.
- The new payment endpoint remains locked unless production acceptance, webhook routing and history gates are explicitly configured. Do not substitute mock payments for provider acceptance.
- Customer card settlement is still blocked; local order service currently supports cash. Courier GPS, recurring advertising, ad moderation administration and customer card settlement are not part of a completed live release.

The new website checkout appears only when the dedicated live payment health route reports ready, after owner sign-in and explicit consent. Existing draft saving remains available when it is locked.