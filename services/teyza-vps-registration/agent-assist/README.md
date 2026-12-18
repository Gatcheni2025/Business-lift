# Agent-assisted registration (staged)

The new route is isolated from deployed services. Agent and owner pages and an Admin form are implemented; HTTP runtime and live PostgreSQL/Firebase/Twilio adapters have not been deployed. Readiness stays false until verified on the VPS.

## Workflow

1. Authorised Admin creates a field-agent record with name, email, phone and territory. Bind verified email/password sign-in to the Admin-created profile. Send a private password-setup invitation; never issue a shared or plaintext password. Leave existing legacy agent records intact.
2. Agent captures business name, role/category, about, legal type, address, fresh GPS and intended membership. The owner consents to contact and location capture.
3. Existing Twilio Verify transport sends one code directly to the owner; agent receives a private expiring invitation, never OTP or login credential.
4. Owner enters OTP on their own phone. Resolve the canonical Firebase owner UID with conflict checks before issuing an owner custom token. No fake emails, silent phone-based merges or automatic historical account recovery.
5. Owner privately completes ID/passport, selfie, shop photo, company evidence where required, location review and terms in the existing verification pipeline. Agent sees progress only.
6. Admin reviews and approves. Owner remains inactive for paid services until accepting activation and the provider confirms payment. Confirmed assisted path: Listing R59, Plus R99 on activation and monthly renewal; preserve the current direct signup pricing and R0-first flow.
At step 4, after the first successful OTP, owner creates a password; later OTP remains available for login and recovery. Both paths must use the same UID. Password login requires a secure credential mechanism; Firebase native email/password cannot accept a phone number as the email. Never fabricate email aliases or store plaintext passwords.

## Integration gates

- verify: server-verified Firebase project, signature, expiry, revocation and account disabled state. agentProfile validates Admin provision plus approved agent, adminProfile validates explicit management permission.
- repository: private PostgreSQL transactions and unique agent phone digest; atomic per-agent/per-phone SMS send throttle; invitation hash and 10-minute expiry; exclusive OTP attempt reservation (maximum five), one-time proof consumption; no credentials or tokens logged. Keep case details private, enforce retention and staff roles. No retry after uncertain provider response.
- otp: reuse existing Twilio Verify after consent; explicit configuration readiness must account for overlapping direct-registration challenges on the same phone and Verify service; verify provider challenge and matching phone. No SMS in fixtures. registrationAdapter resumes one canonical owner idempotently; conflicts and deletion holds go to assisted review.
- ownerPasswords: wire the isolated credential handler to private durable storage and server-verified fresh OTP proofs; readiness requires an explicit production-ready adapter. Subsequent OTP login contracts, persistent challenge storage and gated native sign-in are staged; live canonical identity and evidence adapters remain required.
- activationOffer: approved identity does not mean paid membership. Integrate exact price, consent, existing Paystack reconciliation, and confirmed receipt; no automatic activation on approval. Agent cannot see banking details.
- Reuse existing private evidence pipeline. All app and commerce status authorisation must accept the same phone identity before enabling the route. The client cannot confer approval.
- The live audit confirms owner_intake accepts only social providers and requires email. Do not relax those checks or use fabricated emails. The new private schema and repository are additive staging work; the canonical phone-only admission and final-status paths must be integrated separately. Run disposable PostgreSQL schema tests before even installing the inactive schema. The initial six tables were installed on the VPS after preflight. The subsequent owner-login challenge migration is still staged. Do not mount the route or send OTPs or charges merely because stub tests pass.

Run: node --test services/teyza-vps-registration/agent-assist/*.test.cjs
Fixtures are in-memory only and submit no external SMS or payment calls.

The Firebase identity adapter now verifies the existing project and current user, re-checks the private phone binding and eligibility before token issuance, and requires an unexpired database OTP proof or current credential version. It cannot mint a token for a new user, merge a legacy account or grant business access. Remaining mandatory adapters: new verified owner admission, staff-session authorization, shared legacy/deletion conflict checks, evidence and billing projection.

## Phone verification / approval / payment bridge candidate

The following additions are **not installed**; default runtime readiness remains false.

- `phone-intake-bridge.sql` and `phone-intake-adapter.cjs`: project a provider-confirmed OTP into the existing intake, using a nullable email only for a separately bound phone-only principal. Do not infer ownership using a matching phone/email alone. Firebase create and SQL commit are not a distributed transaction: if admission fails after creating a Firebase user, quarantine for independent reconciliation; do not automatically delete or reuse it.
- `phone-review-bridge.sql`: preserve existing evidence and independent review, require a separately audited historical clearance linked to an accepted source and evidence snapshot. The Admin transport/UI for this decision is still required.
- `approval-payment-bridge.sql` and `membership-worker-agent.cjs`: defer first collection until approval and explicit owner activation; use only the existing payment worker and reconciliation. Billing email is a payment receipt/contact field, not an authentication credential. Existing direct R0-first and approved old checkouts stay unchanged.
- Native final-status projection accepts the phone principal only with explicit readiness. Owner status/activation endpoints require a bound custom identity. The complete web evidence actions, owner activation UI, cancellation/retry policies, Admin transport, and live runtime/role configuration must be integrated before enabling any phone sign-in.

**Release gates:** exercise the new SQL in a disposable copy of the live schema, then verify existing social login and payment regression, owner OTP/password, ID/passport/selfie/address, independent Admin approval, checkout, reconciled paid receipt, duplicate prevention and renewal cancel; no live provider calls in automated tests. Keep the direct R0 path and existing owner access monitor intact. No signed store build should advertise enabled agent registration until this is complete.

### Controlled VPS bridge installation

After the base Admin directory is installed, the pinned deployment helper now
accepts `bridge-install`. It first rolls back the four candidate migrations
with an additional existing-owner, membership, payment and eligibility
comparison, then creates a private schema-only backup and repeats the same
transaction before committing. The existing payment worker receives only
the new boolean eligibility helper permission; its view access is exercised
under its actual role. No phone admission, activation or historical clearance
grant is enabled. This is a database installation, **not** runtime deployment.
The unchanged direct route must remain operational during the remaining
integration. Do not enable phone readiness or replace the payment worker
until the private runtime and end-to-end tests are complete.

### Runtime and signing preparation

The VPS operator has confirmed `BRIDGE_INSTALLED`. The composed
`runtime.cjs` is a private integration module, not a deployed listener.
It authenticates approved agent profiles against Firebase password sign-in
and preserves the existing independent VPS Admin session boundary. It
requires a distinct Twilio Verify service SID (same Twilio account is fine),
a metadata-only service preflight, the existing private phone HMAC, and
explicit owner-closure/eligibility and trusted ingress adapters. The
`admin-phone-review.cjs` action records the reviewed evidence snapshot
only; it does not approve a business. It still needs the Admin transport
and its narrow SQL grant. The owner activation webpage uses the verified
owner session, explicit recurring consent, and the existing reconciled
membership projection. No card data is captured in the browser or app.

The native app routes phone-only owner status to the phone-specific
endpoint; it never falls back from an unmatched phone UID to a social
registration. The candidate signed workflow is deliberately gated by
operator confirmation of a complete live test and the read-only public
readiness response. It creates private Android and iOS QA artifacts and
can upload a verified signed IPA to TestFlight. The new runtime and evidence
flow, staff review transport, agent credential provisioning, closure checks,
payment worker and checkout page deployment are still required before
turning on the live gate. Do not treat a successful CI fixture as live proof.
