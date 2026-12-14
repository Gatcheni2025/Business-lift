# Teyza Local pilot

This feature branch adds a signed-in Local area and seller Business tools to the Flutter shopper app. The original nearby map still works without sign-in. Existing Share & Earn, banking, delivery pricing, subscriptions and checkout stay separate. The Local service does not call a payment provider or issue cash. The app needs an installed service before pilot distribution.

## Shopper journey

* Use Change area on the home map to search a town, suburb or township. The device geocoder checks South African results. Presets work offline. Back to my area returns to the previous point. This never writes a delivery address. Distances are straight-line estimates from the selected centre. Search radii are 1, 3, 5, 10, 20, 30 and 50 km.
* Local opens around the chosen centre. Businesses supports a national text search by business or area. A national text search filters Local content. Use Change area on the map to target a request elsewhere. Find it for me matches up to 50 nearby participating businesses for 48 hours. Each business can send one quote and issue a single invoice once selected. Offers are enquiries. No payment is taken on acceptance.
* Compare listed products by matching category and name. Pack sizes and variants must still be checked. Reserve & collect goes through the existing order flow. Stock is reserved on seller confirmation. The existing shop checkout revalidates prices, availability and actual delivery distance. Neither remote browsing nor the 50 km selector entitles an order to delivery.
* For family shopping, select collection and pay online at an eligible merchant. Once ready, generate a 24-hour pass under Receipts. Share the pass privately. It can be replaced or revoked until used. The seller checks the pass in Business tools at handover and completes the matching existing order in Orders.
* Alerts are in-app when Local opens, resumes, refreshes or remains visible. There is no background push campaign. Status posts expire after 24 hours. Birthday offers use an optional month/day and are limited to one gift per shop per shopper per calendar year. The date is self-declared. A shopper can remove it.
* Seller-funded loyalty uses qualifying completed Teyza orders after card creation. Each order contributes once. The counter checks the voucher against eligible orders again on redemption. Vouchers have no platform cash value. Receipts are order records, and warranty details are private shopper notes. Offers and digital invoice records do not change the checkout amount.

## Seller journey

* My business → Business tools gives an approved, active owner access. Listing visibility, map consent, published products and online selling are checked on the server. A public business web page is opt-in in Business page settings. The QR points to that public page. Only published contact fields are used. Products and stock management reuse the existing seller catalogue.
* Settings include a weekly trading schedule in SAST, a low-stock threshold and wholesale opt-in. Wholesale requests originate from the registered business coordinates. Business insights count daily unique taps per shopper inside Local, not completed calls or conversions. Sales use eligible completed orders, not payout or settlement balances.
* Appointments are one calendar per business. Only one booking can take a slot. Cancellation and seller changes are shown on refresh. Manage special prices and birthday offers in store. Posts can be withdrawn. A customer can hide a business and report content. Reports are stored in tz_local.flags and three distinct reports hide a post or review from the public feed. Review this queue before scaling the pilot.
* Featured listings, products and posts are scheduled through the restricted tz_local.featured table. The app role can only read placements. No new paid placements, loyalty fees, automated charges, campaign messages or price changes are active.

## Operations

Use the pinned Ubuntu installer in tools/vps-deployment/install-local-benefits.py. It defaults to preflight, checks the existing service path, PostgreSQL objects, authentication module, nginx and ffmpeg with libx264, and validates the new schema inside a transaction that is rolled back. It is intended for a fresh installation only. Only the explicit install action creates a new system account, schema, service and route. The existing commerce API is never restarted. A root-only nginx backup is created before activation.

The system service runs on 127.0.0.1 port 18813. The public health check is https://teyza.co.za/local/health. A POST to /local/v1 without credentials must return 401. Test with separate pilot accounts, including an approved seller. Verify signed-in search, an offer, a booking conflict, an expiring post, a completed purchase, a refund and redemption replay before a public rollout. Do not use live payment details in automated tests.

To suspend the service, disable and stop teyza-local.service, remove only its /local/ location block from the active nginx site, validate nginx and reload. Preserve the database and backup. Never run fixture.sql on a VPS. Tests use isolated PostgreSQL 16, simulated owner identities, no production secrets and synthetic orders. Production authentication is reused from the current Teyza commerce service.
