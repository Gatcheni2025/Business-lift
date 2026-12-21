# Teyza supplier catalogue — private integration preparation (144)
This is a read-only VPS-side importer, not an installed production service or a public API.
It never creates an order, a payment, a seller account, a verification badge, or a published offer.
Every candidate has `orderable:false`, `publicationAllowed:false` and `state:"review_required"`.
The Flutter app continues to use the existing verified Teyza commerce feed and separate real directory.
No Google Cloud resource is required.

## Supplier access
* CJ Dropshipping: sign up at https://www.cjdropshipping.com/ then open https://www.cjdropshipping.com/my.html#/authorize/API and enable API access. Reference: https://developers.cjdropshipping.com/en/api/api2/api/auth.html and product/logistics docs. The importer exchanges the key server-side, privately reuses a non-expired token, searches listV2, retrieves real variants, checks direct CJ warehouse stock, and retrieves a South Africa freight quote. It skips ranges, factory-only stock and products without an SA quote. No order endpoints. Replace expired credentials under operator control; no automatic auth retries.
* Cobra Connect: approved business account at https://cobraconnect.co.za/account/business; reseller keys at https://cobraconnect.co.za/account/reseller. Reference https://docs.cobraconnect.co.za/reseller-api. Use only catalogue:read and stock:read. Sandbox and live snapshots are distinct and responses must match key mode. Live also requires live and dropship enabled. Batch availability checks ZAR price and current stock; lead time alone is not a shipping-price confirmation.
* GadgetGyz: apply via https://gadgetgyz.com/how-to-do-dropship/ and obtain the actual approved feed. The private CSV import is ready for mapped fields; source-specific feed format, account approval and automatic retrieval are pending. No guessed API endpoint, scraping, test order or payment. Use the supplier's approved delivery method to refresh a private CSV file; XML/remote automation requires the actual contract. Never substitute demo pricing for an approved feed.

## Running on the existing VPS (Node 22+, dedicated unprivileged account)
Create a private directory outside the document root, owned by the service user (0700).
Use a protected service environment file (0600), not command history, chat, app bundles or GitHub commits.
Set TEYZA_SUPPLIER_STAGE_DIR to its absolute path. For CJ or Cobra set TEYZA_SUPPLIER_POSTCODE (a test destination in SA), TEYZA_SUPPLIER_PROVINCE (e.g. KwaZulu-Natal for Cobra), TEYZA_SUPPLIER_KEYWORD (required for CJ).
Set TEYZA_CJ_API_KEY or a valid TEYZA_CJ_ACCESS_TOKEN, optional TEYZA_CJ_WAREHOUSE_COUNTRY (CN by default); TEYZA_COBRA_API_KEY separately.
Defaults: 1 page and 20 scanned products, up to 2 variants per CJ product; tune TEYZA_SUPPLIER_MAX_PAGES, TEYZA_SUPPLIER_MAX_PRODUCTS, TEYZA_SUPPLIER_MAX_VARIANTS only after checking quotas. CJ uses sequential calls at least 1100ms apart; a failed request stops the review batch. Cobra availability is batched.
For GadgetGyz, set TEYZA_GADGETGYZ_FEED_FILE and TEYZA_GADGETGYZ_MAPPING_FILE to private 0600 files outside the document root. Mapping structure (replace each string with real feed column name; price must be resale cost in ZAR major units, stock a quantity):
```json
{"currency":"ZAR","priceUnit":"major","columns":{"sku":"ACTUAL_SKU_HEADER","title":"ACTUAL_NAME_HEADER","category":"ACTUAL_CATEGORY_HEADER","imageUrl":"ACTUAL_IMAGE_HEADER","unitCost":"ACTUAL_COST_HEADER","stockQuantity":"ACTUAL_STOCK_HEADER"}}
```
Run `node sync.cjs cj`, `node sync.cjs cobra` or `node sync.cjs gadgetgyz` individually. Only aggregate counts are printed. Snapshots are private atomic 0600 review batches, not full or incremental inventories. A snapshot from a failed/restarted run is not evidence of fresh stock; inspect its timestamp. Lock files after a crash require operator review before removal. Never serve snapshots publicly.
`node --test catalogue.test.cjs` uses isolated fake responses; no supplier keys or orders. `node check-live.cjs` checks three public Teyza endpoints in Durban and reports only aggregates.

## Gates remaining before importing real offers
1. Obtain provider approval and commercial agreement: image/data rights, permitted resale and territories, stock update frequency, returns/warranty, recalls, support.
2. Check categories, supplier ratings, item safety, GTIN/MPN, variant identifiers, product content, and actual images. The category filter is conservative and **not** a compliance review.
3. Confirm exchange rate, customs/duties, taxes, shipping by destination, packaging, payment fees and returns allowance. Proposed-price helper accepts only confirmed total landed cost in rand cents plus explicit markup/fee inputs. No fixed markups or guessed FX.
4. Agree seller of record, nationwide checkout, cancellations and returns, fulfilment/reconciliation and idempotent ordering in sandbox. Recheck exact price/stock and shipping before accepting payment. Supplier products are nationwide fulfilment, never falsely marked nearby or Teyza Verified.
5. Add approved marketplace publication and stale-inventory withdrawal on the VPS; validate via admin review and shopper end-to-end test. Supplier costs/secrets and unapproved photos stay private.
6. Only then create Merchant Center feed for real eligible web landing pages with matching price, availability and delivery.

Existing verified listings are independent of orderable stock: nearby directory results can be contacted through existing rules, and only current eligible Teyza seller products have purchase controls. The service directory is discovery, not evidence of confirmed quotes/bookings.
