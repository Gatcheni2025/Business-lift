# Supplier commerce 160 – integration candidate; not live

This isolated source change builds on signed private QA Build 159 (1.0.139+159). Existing local merchant catalogue, local checkout, membership, business services and payment routes are untouched.

## Scope

- Priced catalogue/offer resolver count one verified CJ parent once, require current stock/freight, actual landed cost, verified rights/returns/import arrangements, matching delivered ZAR retail benchmark and 25% contribution margin. Missing evidence causes exclusion, never a placeholder price. Initial evidence is scoped to one unit and exact quote postcode.
- Full-address CJ freight trial requires verified dimensions, actual packaging and warehouse mapping, current exact variant price and direct stock, confirmed processing days, reviewed tracked carrier and import treatment. Trial totals do not establish duty-paid shipping.
- Checkout binds verified shopper, explicit delivery data-sharing consent, immutable cart/address hash, items, total and expiry; uses server-owned idempotent Paystack reference, authenticated exact transaction verification, and durable webhook dedupe. Restricted PostgreSQL routines preserve late paid orders for review. Verified payment cannot itself start supplier fulfilment.
- Mobile checkout is gated by TEYZA_SUPPLIER_CHECKOUT_160, verified account and live API readiness. It maintains a separate supplier basket, quotes actual SA address, opens only validated hosted Paystack URL and shows server-verified payment states.
- CJ sandbox order creation/reconciliation never debits supplier balance. The runtime composition explicitly rejects live mode in this revision. No new Google Cloud service.

## Before live rollout

1. Obtain actual candidate parent report, commercial resale/image authorization, per-product import/duty/landed-cost/returns evidence, account-specific gateway fees, processing times and matched delivered SA competitor benchmark. Prepare private approved evidence references and licensed images with confirmed logistics attributes.
2. Provision isolated least-privilege VPS runtime using read-only reviewed snapshots (no private manager DB access by HTTP worker), existing verified identity adapter, dedicated supplier role via verified peer mapping, Paystack and CJ test config and isolated nginx routes. Verify health, auth, actual product quote with no charge.
3. Run actual provider sandbox tests with controlled identities. Complete and validate live supplier order/balance payment, reconciliation, tracking, refunds, working capital, privacy/data-transfer terms and SA consumer rights. Do not enable live customer funds until payment-to-fulfilment acceptance passes.
4. Verify priced publication and production activation flags only after commercial acceptance. Sign and test Build 160 with the feature flag when live readiness is confirmed.

CI runs synthetic fixtures, disposable PostgreSQL and mobile checks. It is not commercial approval, a live transaction or an app rollout.
