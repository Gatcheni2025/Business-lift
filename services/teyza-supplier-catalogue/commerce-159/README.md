# Build 159 supplier commerce — offline validation ONLY

Recovered from the operator's December 23 VPS installation and prior fixture tests; the delivery module now imports the same revision of the tracked catalogue helper. This is a separate source branch from Build 158; it deliberately does not change deployment, payment configuration, or the public catalogue.

- `pricing.cjs`, `delivery.cjs`, `checkout-quote.cjs`: recovered standalone quotation calculation and simulation.
- `schema.sql`, `role.sql`, `save-quote.sql`: recovered database foundations, **not a production migration instruction**. Compare with the already installed VPS schema before any further migration. The role cannot log in and can only read settings and execute protected quote storage.
- `quote-service.cjs`: dependency-injected server-side boundary for authenticated, approved, competitively priced, persistent single-product quotes. No live adapters, HTTP route, credential reader, payment or supplier order operation are wired.
- `db-fixture-test.sql` must only be run in a disposable database. It briefly updates a fixture flag in a transaction then rolls back.

Run `node --test services/teyza-supplier-catalogue/commerce-159/*.test.cjs` from the repository root. All products, prices and supplier calls in tests are fixtures, **not** live stock, retail prices or exchange rates.

Production prerequisites still open: exact parent/variant data and deduplication for 50 commercially approved products, supplier rights and import/returns evidence, fresh landed costs and competitive retail ceiling; adapt the approved product store and existing shopper authentication; connect the actual supplier freight/stock adapter and a transaction to persist quotes; multi-line cart, payment verification, idempotent order/refund/fulfilment state machine (review the existing Build 157 ledger); actual Home and Shop integration, live non-charging acceptance, then signed Android and iOS builds. No paid orders or live customer collections authorised by this branch.

Additional QA: `parent-report.cjs` reads candidates and checks exact CJ parent IDs under the existing service account using a bounded, cached-token-only lookup. `commercial-shortlist.cjs` counts a verified parent once and requires fresh actual stock, landed costs, rights, and a competitive South African delivered benchmark; high freight share alone does not reject an otherwise viable product. The shopper UI displays scoped delivery estimates on both Home and Shop; an explicit verified arrival window is shown only when supplied by the public feed. Build 1.0.139+159 is private signed QA; supplier ordering stays disabled until live commercial acceptance. No production rollout or supplier order is part of this candidate.
