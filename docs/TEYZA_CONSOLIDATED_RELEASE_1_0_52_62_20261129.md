# Teyza 1.0.52+62 consolidated release candidate — 2026-11-29

Source baseline: 0e19e552fca48ee743abbef61353455507c26ec6, PR #250, stacked on the validated heads of PRs #247, #248 and #249. This is an isolated candidate branch; no main merge, Hosting publication, Firebase deployment, store upload, payment activation or live notifications are authorised by this preparation.

## Included
- Restricted National Business Development Consultant access and existing acquisition functionality.
- Product pack grouping, quantity choice, per-SKU price and stock validation.
- Approved business public advertising without an R99 selling membership, including wholesalers.
- Verified business-location-first advertising form, radius slider and illustrative coverage preview.
- Owner-requested campaign renewal, 48-hour expiry reminders, non-overlapping paid renewal.
- Seller advertising and upgrade cards, in-app assistance requests and consented full-Admin WhatsApp callback.
- Platform-specific optional in-app update notices, verified public-release activation, 24-hour dismissal and preserved app state.

## Version evidence and mandatory signing preflight
- Latest recorded signed build: 1.0.51+61, workflow https://github.com/Gatcheni2025/Business-lift/actions/runs/45814783775.
- Prior source pubspec: 1.0.51+61.
- South African public Apple listing observed as 1.0.48; public storefronts do not reveal all privately uploaded builds.
- Proposed shared release: 1.0.52+62. Highest actual uploaded Google Play version code and latest App Store Connect/TestFlight build have NOT been independently confirmed. Before signing, the project owner must check Play Console App bundle explorer across all tracks and App Store Connect all uploaded builds/versions. Only use this candidate if both maximum build codes are below 62 and 1.0.52 is a valid new release version. Otherwise bump the version/build in source and rerun validation. Never overwrite or reuse an uploaded Android version code.
- The version test floors are historical safeguards, not live store API checks.
- Confirm candidate CI passes. Use the existing Teyza Android and iOS Release workflow, exact candidate commit via expected_source_sha, signed_release=true, platforms=all, qa_signing_only=false, direct_mandate_qa=false, direct_mandate_debug_qa=false, upload_to_testflight=false, upload_existing_ios_run empty. Existing production backend readiness gates and signing credentials must remain intact. No store uploads. If signing gates fail, stop and review.
- Verify produced APK/AAB/IPA package/bundle identity, signature, version and build. Use only dedicated test accounts; existing production data and physical-goods payments are not sandboxed.

## Not included / outstanding
Automatic recurring ad charging is not implemented; renewal still requires separate payment consent. Coverage is illustrative, not an actual geographic map. Dedicated consultant performance dashboard and SMS integration remain outstanding. Growth callbacks are full Admin only. Separate production approval is still needed for exact advertising website source publication. Verify applicable backend, Admin, ads website, renewal scheduler and app-update endpoint together in a staged acceptance; don't publish mobile features against a missing backend. Existing welcome messages stay intact. Public release metadata must remain inactive until each store is confirmed publicly installable in South Africa; older builds without notice functionality cannot show it. No push broadcast.

## Proposed store release notes
Choose product sizes and quantities more easily. Improved business advertising and support options. Helpful app update notices and general improvements.
