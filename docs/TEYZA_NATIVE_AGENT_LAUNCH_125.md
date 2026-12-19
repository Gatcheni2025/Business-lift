# Build 125: controlled launch gates

Do not enable full registration or release the signed app on the strength of
a successful installer or CI result alone. New agent/owner identity uses VPS
PostgreSQL, Twilio Verify, Zoho invitations, and opaque native credentials;
no new Google Cloud service is required.

## Separate registration paths

- **Self-registration via the app:** preserve the existing redirect to the registration page and Google/Apple authentication, with the existing self-registration card flow.
- **Agent-assisted:** VPS-native Twilio OTP verification, welcome and private password setup after successful OTP, subsequent mobile-number/password sign-in, and **no R0 card verification**. Membership activation is only after independent business approval and the owner’s consent. Existing account conflicts must not create duplicate identities or reset passwords.

## Current evidence (19 December 2026)

- Native agent sign-in, admin provisioning, invitation relay and restricted
  HTTPS ingress were deployed. A test agent successfully signed in.
- An owner successfully received an OTP, but the number matched existing
  Teyza history. Duplicate protection blocked a new registration. The
  existing-account feedback installer passed with camera policy preserved.
- Three private photo slots (ID/passport, owner photo, business frontage)
  and the scanner/encryption/owner-only access tests passed. A genuinely new
  owner's live upload and subsequent review are still required.
- The restricted pilot has a single agent and consenting mobile number,
  for two hours. Full registration and general owner login remain closed.
- Candidate CI run 50465742262 passed; this is not a signed mobile release.
  The existing signed workflow and mobile status client still need the
  native build-125 integration.

## Final production acceptance

1. Run the read-only launch audit. Check all relevant private services,
   HTTPS readiness, exact pilot bindings, and unauthenticated denial.
2. If needed, replace the one pilot number with a consenting, distinct new
   owner via the interactive rotation command. Do not send SMS during
   preparation or disclose credentials in chat. A database history check
   is not proof that all legacy identities are absent; retain the actual
   post-OTP conflict protection.
3. Test the public agent registration page from the premises on a mobile
   device. The owner privately receives and enters their OTP, creates a
   password, and uploads the three photos. Test camera and file picker,
   consent, correct slot and round-trip status; do not share ID photos,
   password or verification code with the agent or in chat.
4. Connect and validate real Admin review of native identity/evidence and
   address, including company documents when required. No invented map
   pin, duplicate owner, or auto approval. Verify the exact business and
   the owner association, including rejection and review states.
5. Connect the native owner to the existing agent approval-first membership
   activation and idempotent reconciliation. No R0 or card entry during
   agent registration. After approval, obtain the owner’s consent and offer
   activation at the applicable agreed tier price. Prevent double collection
   and registration-triggered charges. Do not charge a real customer while
   testing or alter the independent self-registration card flow.
6. Implement and exercise native sign-in, status retrieval, token storage,
   expiry and revocation in the mobile app, keeping legacy sign-in separate.
   Confirm existing owners can still access their business.
7. Only after these gates pass, prepare signed Android APK/AAB and iOS
   TestFlight build 125 with CI and independent production verification.
   Enable public registration deliberately, monitor, and retain rollback.

Preparation is not publication. The audit and optional strictly scoped
rotation do not approve a business, create an identity, send an invitation,
send SMS, submit a photo, or trigger any payment.


## WhatsApp-first owner pilot (candidate)

- Existing SMS verification continues by default. After explicit registration-specific WhatsApp consent, the dedicated native Verify service requests WhatsApp. Twilio Verify, not an application retry loop or Messaging Service fallback toggle, manages its supported SMS fallback. Ask Twilio to enable fallback for numbers without WhatsApp if not available on the service.
- Connect the Teyza-owned WhatsApp sender, confirm the provider's approved Copy Code authentication template and SMS channel on the **dedicated** Verify service, then submit the two pinned transactional notification templates. Both must be approved as UTILITY before activating the sender. No OTP or customer message is sent during inspection, template submission, or installation.
- The invitation contains a short-lived, one-use case link, not an OTP, bearer session, or password-reset credential. Only after successful new-owner OTP admission does the welcome instruct the owner to create their password in the verified browser. No new-owner welcome for existing-account conflicts. If a message submission is ambiguous, do not automatically retry. The screen and manual private invitation remain available.
- The installer leaves public full registration, owner login and unimplemented approval/activation routes closed. Only a consenting pilot owner can test delivery and password setup. No change to the self-registration card/social-authentication flow.
