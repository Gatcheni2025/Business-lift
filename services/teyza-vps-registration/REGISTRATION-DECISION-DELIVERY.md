# Registration decision delivery — candidate, not activated

031 creates a durable event only after a final Admin decision. 032 allows an isolated
worker to claim and settle those events. The old welcome outbox is not replayed.
No changes to billing or subscriptions. No credentials or live provider calls in CI.

Production acceptance is separate from deployment of the registration UI:
- Provision a dedicated unprivileged system user and local PostgreSQL peer-login
  role with only the two functions in 032. The role remains NOLOGIN by default.
  Check installed Node and pg resolution under that user.
- Keep the unit and timer disabled until owner-approved Zoho credentials and
  Meta-approved templates are available. Put provider secrets in a root-only
  systemd credential file, never Git, chat, command-line arguments, or logs.
- runtime.env must explicitly set TEYZA_DECISION_NOTIFICATIONS_ENABLED=true.
  The credential JSON must include enabled:true and rolloutStart (UTC ISO
  timestamp with seconds, ending Z), plus email and/or whatsapp objects.
  email: region, accountId, clientId, clientSecret, refreshToken.
  Sender is support@teyza.co.za. Confirm mailbox permissions.
  whatsapp: token, phoneNumberId, apiVersion, templates.
  Every template entry must have name, language, approvedContract:true,
  bodyFields:"businessName,detail". Verify the actual Meta template contract,
  no header or dynamic buttons, and exact two body variables. Do not set
  approvedContract=true merely because a marketing template exists.
- Required template keys and proposed body (not approval claims):
  approved_live: "Welcome to Teyza! {{1}} has been approved. {{2}}"
  approved_pending: "Welcome to Teyza! {{1}} has been approved. {{2}}"
  needs_correction: "Additional registration information is required for {{1}}. Reason: {{2}}"
  rejected: "The registration for {{1}} has not been approved. Reason: {{2}}"
  Each must include the fixed link https://teyza.co.za/business-registration-public.html
  and instruct the owner to sign in using their original account. Correction
  template must invite correction and resubmission; rejection must invite
  reviewing the reason and contacting support. Only use the accepted provider
  contract after verifying it. No marketing upsell.
- Use a deliberate rolloutStart so no older decisions are sent in bulk.
  Approve a controlled real applicant after activation, and confirm the
  email is received and Meta acceptance and signed delivery receipt are
  reconciled separately. Provider acceptance is not delivery.
- No "live" statement unless the public approved-listings endpoint returns the
  exact verified registration ID. A saved-address approval is not a published pin.
- A decision is checked against the current submission, and WhatsApp consent and
  phone verification are rechecked when claimed. The worker claims durably before
  contacting a provider. Never retry a sending/needs_review event automatically;
  resolve uncertain delivery manually first. No direct table access for worker.
