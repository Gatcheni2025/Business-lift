# Teyza Open Directory — phase 1, isolated preview

**Not a live release.** The existing Google billing suspension must be resolved before the existing Firebase authentication, Firestore and Cloud Run services can operate. This branch replaces the *discovery* provider, not the entire Firebase backend. No production service or billing setting has been changed.

## Architecture

- Overture Maps Places, pinned to release 2026-11-18.0 and schema v2 (taxonomy/basic_category).
- Anonymous S3 read through DuckDB in a local build step. Store only the South African country-tagged extract in SQLite with a spatial RTree.
- The existing teyzaPlaces search, contact and photo URLs remain compatible. Search and contact read the local database; the photo endpoint returns 410 instead of requesting a Google photo. No Google API key, request, public Overpass or Nominatim fallback is used by the new provider.
- Prefix independent IDs with ovt_ and never use them as Google Place IDs or auto-approve merchant ownership.
- Preserve original Overture source records. Before redistribution, review https://docs.overturemaps.org/attribution/ and include all applicable licenses and upstream notices (including Foursquare NOTICE when applicable). Do not import cached Google Places content.
- Public contacts are unverified; existence of a phone/email is not marketing permission, WhatsApp verification or seller approval. Never issue vouchers on that basis.

## Local pilot on Windows (PowerShell)

From the repository root with Node 22.13+ and Python:

```powershell
py -m pip install "duckdb>=1.4,<2"
py services/teyza-places-v34/build_open_directory.py --bbox "30.65,-30.15,31.25,-29.55" --output "directory-pilot/durban.sqlite"
node --test services/teyza-places-v34/open-directory.test.js
node services/teyza-places-v34/preview-open-directory.cjs "directory-pilot/durban.sqlite"
```

The importer prints real row counts, category/province coverage, and numbers with contact details. This pilot uses a deliberate bounding box around Durban; it cannot establish national coverage. In a second PowerShell window:

```powershell
Invoke-RestMethod "http://127.0.0.1:8787/health"
Invoke-RestMethod "http://127.0.0.1:8787/shopper-discover.php?lat=-29.7416&lon=30.9902&radius=5000&category=spaza&scope=admin-local-v1"
```

After the pilot, choose a fresh output path and explicitly pass --national to obtain a national extract. Review file size and nine-province coverage before deciding how to package/host. A national SQLite file might exceed the practical Cloud Functions source archive limit; shard or use an independent host if necessary. No production deployment is authorized by this build command.

## Remaining integration and release gates

1. Review national data quality and contact completeness, including KwaMashu, Soweto, Mdantsane, Khayelitsha, Botshabelo, Seshego, KaNyamazane, Ikageng and Galeshewe. Do not infer a business is absent because open data has no record.
2. Admin and app source labels and contact popups are adapted in this branch; verify existing Google claim and invitation deduplication with real data. Independent entries do not auto-claim Google records. The new shopper client no longer calls public Overpass automatically; old installed releases need separate acceptance. Never rewrite old claims or create false matches.
3. Replace paid Google Places address autocomplete, geocoding and seller claim paths separately. Existing mobile versions may still use Google maps or address selection. Do not disable the API for both projects until those flows have a tested replacement or an explicit safe degraded mode.
4. Restore existing Cloud Billing to healthy status, preserve authentication/payments/worker settings, and run local and CI tests. Only then deploy the tested provider with its licensed snapshot to the existing function (or a reviewed separate host); verify Admin + installed app and CORS. No automatic paid fallback.
5. Disable or restrict legacy Places usage after acceptance, measure API usage and set explicit quotas. Never delete Google credentials or historical registration data as part of this migration.

The local preview and test fixtures contain no production business registrations, no sends, and no payment operations.


## Engineering review: immutable snapshots and controlled migration

The directory now uses schema 2 (RTree + FTS5) and opens SQLite read-only with query_only enabled. Rebuild older pilot snapshots; do not modify them in a serving container. Optional q on the existing discovery URL provides literal prefix full-text matching within the radius and category, without raw FTS query syntax. The existing clients still need a text-search input wired to this parameter.

Owner changes, NBC statuses, consent evidence, opt-outs and registration remain in Firestore, not the static directory. Only an independently reviewed source-to-owner identity link may overlay first-party details. Never infer an owner claim or permission from a matching public phone number. Maintain stable source aliases through releases and review conflicts rather than replacing good fields. Google historical claims are not rewritten.

For POPIA section 69: check the existing central suppression record before any permitted consent request; the request must not be a marketing offer. Record an atomic cross-NBC request reservation, channel and evidence, and honour opt-outs across source aliases. Owner consent and voucher positive-reply requirements remain in place. Implement and independently review this consent-request workflow before enabling it; no automated contact operation is added here.

Addresses and township boundaries require a separate verified Divisions/Addresses import (or manual address plus confirmed pin). Business-locality averages are approximate and must never certify an address, delivery boundary or seller ownership. Any geocoder fallback must have a separately approved quota and commercial terms.

Check quota settings in both business-lift-3c19c and teyza-maps before billing is restored. Do not assume an API budget alert is a hard spending cap. Keep legacy client compatibility until address, claim and discovery acceptance passes. No production quotas, billing or IAM settings are modified by this branch.


### Phase 4 coverage report (before deployment)

Rebuild the snapshot from the pinned Overture release. Then run locally, with no production credentials:

```powershell
& $Python services/teyza-places-v34/audit_open_directory.py directory-pilot/durban.sqlite
```

The report includes all nine provinces, unknown province labels, counts by category, public phone/email/website fill rates, and ten sample township/locality address labels. A pilot cannot establish national coverage. Exact locality labels are not certified boundaries. After national import run the same audit against the national SQLite file. Check coverage gaps and size before packaging.

### Phase 2–3 Foursquare incremental-value assessment

Obtain a local South African OS Places Parquet export via the official company Places Portal (https://docs.foursquare.com/data-products/docs/access-fsq-os-places); use the documented schema (https://docs.foursquare.com/data-products/docs/places-os-data-schema) and preserve the applicable Apache 2.0 license/NOTICE. Do not upload access tokens or raw contact data into GitHub. Keep the source file local.

```powershell
& $Python services/teyza-places-v34/audit_open_directory.py directory-pilot/durban.sqlite --fsq-parquet "C:\path\to\approved-fsq-sa.parquet"
```

This is a comparison report, not a production merge or a direct Portal importer. It measures records with no found match, ambiguous matches, conflicting contact/category fields and potential enrichment. It normalizes 0, 27, +27 and 0027 numbers; requires proximity under 75 metres AND strong name evidence (contact evidence can support a slightly lower name threshold). Shared mall coordinates, franchise website or switchboard alone never suffice. Multiple candidates are review-only; no source IDs or contacts are overwritten. No claim, consent or suppression state is changed. Overture already contains some Foursquare records: assess net-new value rather than adding source counts. Field-level provenance, stable alias registry and approved owner-data overlays still need to be implemented before a combined production snapshot.

### Tests
```powershell
node --test services/teyza-places-v34/open-directory.test.js web/teyza-admin/map.test.mjs
py -3 -m unittest discover -s services/teyza-places-v34 -p test_open_directory_review.py -v
```

All fixture records are synthetic. CI does not download live data or use cloud credentials. No benchmark claims are made before testing the actual national snapshot.

### National snapshot search and pagination

The original 100-record shopper response remains bounded. Admin searches (`scope=admin-local-v1`) may request the next page with the returned `nextCursor`, bound to the search and immutable snapshot. The UI shows loaded versus matched results and does not automatically fetch subsequent pages. Contact status checks and local filters apply only to loaded results. The optional business name/search words field sends `q` to FTS5 on explicit search. The existing schema-2 national SQLite file can be reused; no import or database mutation is required. Spatial scans now read only row IDs and coordinates, and load display details for selected results. Measure actual runtime and memory again on the national snapshot; no performance guarantee is implied.


### Local national package checkpoint (no deployment)

```powershell
& $Python services/teyza-places-v34/stage_open_directory.py directory-pilot/sa.sqlite --output "directory-pilot/release-candidate"
```

This verifies snapshot metadata, SQLite integrity, RTree coverage, source attribution inventory and exact database bytes in a local compressed candidate. It includes only the independent runtime files and the existing snapshot, not legacy Google provider code, Firebase secrets or production data exports. Do not upload the archive to GitHub. The manifest is aggregate-only and contains no phone numbers or email addresses. It is deliberately marked not deployable: legal review, full license texts and upstream notices, lockfile and production configuration checks remain necessary.

The existing function is second-generation. Google documents no fixed source deployment size limit for second-generation functions (the 100 MB compressed / 500 MB expanded limits apply to first generation); real Cloud Build, upload and runtime acceptance still have to be measured. Prefer the existing function and URL if verified packaging works; a standalone Cloud Run service would require an endpoint compatibility plan. Do not alter Cloud Run resources managed by Cloud Functions directly.

Attribution sources: https://docs.overturemaps.org/attribution/ ; https://opensource.foursquare.com/places-notice-txt/ ; https://cdla.dev/permissive-2-0/ ; https://www.apache.org/licenses/LICENSE-2.0 . Include full applicable license texts and source notices, not only links, before sharing the data. Verify source inventory against release-specific attribution.

Cost recovery warning: seller address suggestions, address selection, Google claims and business-name matching in shop-address.js still call Places; field-agent flows and optional maps require separate review. The existing teyzaShopLocationRefresh schedule runs every six hours, renews up to 100 due shop locations per sweep and can clear expired/failed Google coordinates. Do not blindly disable the API while allowing that worker to keep running; first review and pause or replace the legacy refresh workflow, preserve provenance and obtain independently owner-confirmed address/pin data. Never relabel Google-derived coordinates as owner supplied. The old mobile builds may still depend on Google address selection. No address or worker changes, billing changes, quota changes or cloud deployment are made by this staging step.

### Release inventory and independent seller address candidate

Actual national import on 2026-12-04: 398,712 listings, 449,224,704 database bytes, 119,510,195 bytes in the local candidate. The recorded database SHA-256 is 80f2caa72deaf9a5940a24afb73b15c16df71e2df5f7f604d02836d6082a1fbd. Do not treat this as a remote readback.

Source inventory is overlapping: Overture 398712; meta 338070; AllThePlaces 27489; Microsoft 24998; Foursquare 7572; Uberall 581; PinMeTo 143; DAC 7; Overture-signals 1. The November Places guide (https://docs.overturemaps.org/guides/places/) identifies Meta, Microsoft, DAC, PinMeTo and Uberall as CDLA-Permissive-2.0, AllThePlaces as CC0-1.0 and Foursquare as Apache-2.0. Overture is the distributor; confirm the internal Overture-signals attribution for the single affected listing with the release-specific provenance before publication. Retain the complete upstream notices and source-specific licence texts. Do not treat this inventory as completed legal approval.

A new authenticated seller_owner_address_preview action accepts owner-entered address fields, a province and on-site GPS with reported accuracy <=100 metres plus explicit consent. It uses the existing UID-bound signed receipt mechanism with a distinct purpose and makes no paid provider calls. It is deliberately preview-only: its receipt cannot be used for registration, seller location save, or a business claim. The app form, independent registration receipt integration, explicit administrator address/pin review, and existing shop-location update migration must be tested before enabling this path. Reported GPS accuracy and bounding-box checks do not independently verify the owner's presence or South African boundary. Existing Google receipts, approved claims, Firebase permissions, vouchers, and payments are unchanged.


## Coordinated Google-free registration and release gate (candidate)

The integrated branch supports owner-submitted GPS in the native application and Business Account Centre. The user may search the independent directory by business name within 5 km of the captured location, or request a claim directly from discovery. Existing sign-in, self-only staff owner application, phone OTP, identity, shop-front/selfie, listing voucher, and paid-plan approval remain unchanged. Receipt and claim identities are distinct. The reviewed GPS pin is bound to the exact submitted location digest at approval and is not published before review. No Google Places key is read by the candidate production service; the legacy shop refresh is a no-op, and legacy address lookup fails closed. Legacy deployed builds do not inherit these guards until deployed.

Known limitations: existing approved shop owners must use support for reviewed address changes; do not silently renew, delete or convert existing Google-derived pins. Existing pins expire under original source rules. Native Admin review directs independent claims and pins to web Admin. Legacy field-agent external discovery is disabled (registered/team-recorded results remain); independent field-agent external discovery integration is not part of this candidate. The Overture snapshot still has province-label gaps, and the independent listing is not proof of ownership. Old mobile builds need an update for new registrations.

### Before reopening billing (operator gate)

* Text Search and Nearby Search consumer zero overrides were observed in both projects on December 4. They do not cover details, photos, autocomplete, legacy Places or other Maps services. Confirm all billable Places methods in both projects remain blocked and do not enable automatic quota adjustment.
* Do not let the old six-hour refresh run with blocked Places. While billing is closed, Cloud Scheduler may reject even read-only operations. Establish a target-specific, verified containment mechanism for the existing refresh invocation, or arrange a controlled maintenance window with Cloud support. Do not alter broad IAM roles, all schedulers, or delete shop-location records. Review/export existing coordinate provenance and upcoming expiries with authorised local tools; keep private data local.
* Keep the original snapshot hash and prior release rollback artifacts. A rollback must not reactivate paid Google provider or legacy refresh; use maintenance mode for discovery instead if the only prior revision calls Places.
* Pin runtime dependencies using a reviewed package lockfile and npm ci; stage the actual national snapshot with exact SHA-256 and complete release-specific source notices (including Foursquare NOTICE, CDLA-Permissive-2.0, Apache-2.0, CC0-1.0, and Overture-signals attribution). Verify deploy size and all required permissions. The prior local zip is explicitly NOT FOR DEPLOYMENT.
* Final acceptance on exact commit: all Node/Python/Flutter/browser tests, production function health/route compatibility, CORS, full approval with real test owner, directory claim conflict, no duplicate listings, account detection, voucher/payment preservation, and Android/iOS signing. Keep enrolment/payment and communication settings unchanged. Use only the authorised accounts and explicit project IDs.
* Once release gates are met and billing is healthy, deploy the new directory at the existing teyzaPlaces endpoint, coordinated teyzaMobile and refresh candidate, web Admin and Business Account Centre, followed by signed mobile updates. Ensure old clients have a clear update message. Measure provider usage after cutover; no paid fallback. Do not release if any safety gate fails.

No deployment script runs automatically from this branch. This document is a checklist, not a production authorisation or evidence of completed acceptance.

### Directory cutover update

Current Admin search, shopper discovery and website registration use the independent-only `directory-search` route. The original discovery and contact URLs remain compatible on the replacement service. Mobile and web field teams can search the same directory through their approved agent or reviewer account. The field view keeps registered, public and team-recorded records distinct. Field map display and directions are separate from business discovery. The mobile backend and its location refresh worker no longer bind a Places key.

The current directory source kit includes locked dependencies and the package verifier. See [directory deployment](../services/teyza-places-v34/DEPLOY.md). Production signing now requires the independent registration capabilities, a healthy national database and a real directory search. A failed health check blocks signing. This describes the candidate and does not establish a production deployment.


The supplied national database was verified against the recorded digest. Its individual source records label Overture, Overture-signals, Meta, Microsoft, DAC, PinMeTo and Uberall as CDLA-Permissive-2.0, AllThePlaces as CC0-1.0, and Foursquare as Apache-2.0. The single Overture-signals contribution describes operating status. The PHP compatibility kit redirects legacy search callers to the independent directory and answers historical photo requests locally with HTTP 410. Updated shopper builds disregard legacy directory image URLs and references.
