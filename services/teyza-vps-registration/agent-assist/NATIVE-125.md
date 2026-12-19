# Release 125: VPS-native authentication candidate

The new authentication implementation is isolated and disabled. It uses
opaque VPS-issued tokens, private PostgreSQL session digests, durable scrypt
password credentials, the already-provisioned Twilio Verify service, and
explicit server-side account eligibility checks. It does not call Firebase,
Google Cloud or any new cloud provider. Existing social and direct sign-in
paths are not modified. A Firebase token cannot authenticate to the native
session service.

Implemented here: session issue/lookup/revoke, owner OTP/password adapter,
separate owner and agent session roles, credential version and suspension
checks, and local contract tests. SQL is additive with no runtime grants;
the disposable database workflow validates schema constraints. No production
installer, public ingress, agent credential provisioning, mobile login or
live deployment is enabled by this commit.

## Mandatory integration before turning on any live route

1. Verify the actual VPS schema, existing staff roles and registration
   services; validate the migration on a disposable database.
2. Bind the existing Twilio service using the private VPS configuration;
   verify metadata without requesting SMS.
3. Implement and review Admin-controlled native agent credential provisioning
   and secure email delivery; obtain current canonical deletion/closure and
   account conflict policy checks, and grant only necessary database access.
4. Route owner phone admission and evidence actions through a distinct
   native principal and server-side binding. Do not label a new VPS account
   as a Firebase-authenticated user or exchange native tokens for Firebase
   tokens. Keep existing social auth in its current, separate flow.
5. Connect approval, consent, and existing payment reconciliation. No payment
   may be triggered merely by creating an identity/registration.
6. Update the mobile and web session clients, including verified status lookup,
   password/OTP sign-in, secure storage, session expiry and revocation. Verify
   old account and R0-first registration regression.
7. Run production end-to-end on an explicitly approved test agent and owner
   phone; verify actual evidence, independent approval and payment test
   outcome without charging a real customer. Only then enable readiness
   and trigger signed Android/iOS build 125.

CI fixtures are not production validation. The current signed release
workflow must not be modified to bypass its live-readiness gates.
