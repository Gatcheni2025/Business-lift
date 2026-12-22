# Business Services 158 — VPS-native, no checkout

Candidate branch: feature/teyza-business-services-158. This code is not a live deployment.

- Owner-published quote, fixed-price guide and call-out guide offerings require canonical approved listing, active selling entitlement, verified owner and consented map pin. No legacy Cloud Functions or Firestore catalogue import.
- Shopper consents to sharing a locality and description; only the five nearest distinct eligible opted-in providers within both coverage radii receive an inbox match. Coordinates are rounded to 2 decimal places and never exposed in provider inboxes. No precise address or contact number is collected in this feature.
- Provider quotes contain scope, total ZAR amount, expiry, proposed start and end, and revision. Shopper acceptance uses the exact current quote revision. Request and provider locks prevent duplicate acceptance and overlapping confirmed appointments. A request can be cancelled and an appointment completed by the booked provider after its end. No card, payment, supplier purchase, refund or settlement route is part of this implementation.
- Existing shopper sign-in compatibility at the commerce boundary is reused. It still depends on the pre-existing identity verifier for existing social accounts, not a newly provisioned Google Cloud service. No GCP billing, Functions, Firestore, Places or new auth project is needed. Existing identity dependency is not eliminated by this feature.
- Inbox requests are available on refresh, not SMS, email or push notifications. No promises of automatic provider availability: matched businesses choose whether to quote and propose a slot.
- API: /api/commerce/v1/services using existing verified identity, exact action/data validation and SECURITY DEFINER SQL function. All new tables are denied direct commerce-role access. The post-auth wrapper is injectable. Do not replace or bypass unrelated existing commerce handlers.

## Deployment gate
1. Check the actual live commerce systemd ExecStart and nginx route before wiring `createBusinessServicesHandler({db,verify,other,enabled:true})` around the existing handler. Preserve existing auth, merchant, banking, ads, location and payment functionality. No production changes until exact runtime compatibility and role tests pass.
2. Test migration on an isolated PostgreSQL database; verify existing canonical membership/location functions on VPS and run a non-mutating role preflight. Apply additive migration only after backup and approval of exact live wiring.
3. Keep `TEYZA_BUSINESS_SERVICES_158` off until authenticated read-only health and end-to-end fixture tests on an isolated runtime pass. New service checkout must remain false for all API replies. Never run fixture SQL against production.
4. Business dashboard link requires a narrow two-line patch to its existing sensitive source; do not replace broad dashboard functions. New owner page is implemented separately.
5. Use the following root-only operational summary after migration. Never expose private requests or quotes through public endpoints.

```sql
BEGIN READ ONLY;
SELECT count(*) AS offers,count(*) FILTER(WHERE active) AS active_offers FROM teyza_registration.bs_offers;
SELECT state,count(*) FROM teyza_registration.bs_requests GROUP BY state;
SELECT count(*) AS automatic_matches FROM teyza_registration.bs_matches;
SELECT count(*) AS quotes FROM teyza_registration.bs_quotes;
SELECT state,count(*) FROM teyza_registration.bs_bookings GROUP BY state;
ROLLBACK;
```

Rollback: disable only the service handler and app feature flag. Keep state tables for audit and do not silently delete requests, bookings or existing supplier data. Preserve all existing checkout functionality outside this feature.
