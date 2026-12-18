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
