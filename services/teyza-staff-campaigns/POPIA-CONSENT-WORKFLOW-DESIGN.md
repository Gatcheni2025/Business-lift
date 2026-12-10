# Consent workflow — proposed, no outbound activation

The individual Zoho correspondence release is separate. Do not send first-contact
directory consent emails via Zoho Mail or Brevo unless the chosen provider confirms
in writing that the specific proposed use, source of addresses and scale are allowed.
POPIA section 69(2) and Regulation 6 as amended 17 April 2025 govern the one-time
approach, but do not override provider terms. Sources:
- https://lawlibrary.org.za/akn/za/act/gn/2018/r1383/eng%402025-04-17
- https://popia.co.za/section-69-direct-marketing-by-means-of-unsolicited-electronic-communications/
- https://www.zoho.com/mail/help/usage-policy.html
- https://www.zoho.com/policy.html

## Consent capture (design, not installed)

Prefer an accessible opt-in page within Teyza business registration, or a link
shared during genuine requested correspondence. Identify TEYZA SA (PTY) LTD,
its verified postal/contact details, representative, proposed goods/services,
specific email channel, voluntary yes/no choices, date, and withdrawal path.
Legal review of current Form 4 and actual company details is required before use.
No marketing offer, preselected choice, or condition of ordinary registration.

Maintain a separate consent ledger, rather than the existing single-send business
mail queue. Deduplicate by verified data subject across businesses, exact address
and all channels. Import and reconcile prior requests/refusals/opt-outs before
any first-contact eligibility determination. Unknown records do not establish
absence of earlier contact. Store request reservation time, actual provider
acceptance time (consent_request_sent_at), provider message ID, consultant ID,
subject identity, exact address, source, channel, wording version and hash.
Reserve atomically before dispatch, unique subject and recipient locks. An
ambiguous outcome locks further unsolicited requests; never automatically retry.
No bulk operations. Do not mark onboarding email_sent on consent-request acceptance.

A signed opaque token links to a first-party HTTPS consent page; store a digest
and bind it to a particular request, recipient, purpose, version and expiry.
Separate affirmative/negative actions, POST on an explicit human confirmation;
GET/HEAD must not change state because email scanners follow links. No recipient
address or personal details in URLs. Replay-safe and refuse grant after refusal
or withdrawal unless a fresh independently initiated opt-in has been verified
under an explicit reviewed policy. A new request must not be sent automatically.
Persist immutable evidence of the decision, consent text and timestamp.
Match YES/NO/STOP replies to the exact recipient and message thread; ignore
auto-responses, forwarded content and quoted text; uncertain replies go to
human review. Refusal/STOP immediately suppresses future marketing in both
providers and all existing send paths, with an atomic check immediately before
dispatch; revoke exact-address permission and preserve audit history.
An affirmative choice authorizes only the selected channel and stated purposes.
Only after verified consent, and provider eligibility, unlock the separate
opted-in Brevo onboarding offer. Do not auto-send while scope, authorization,
or suppression state is uncertain.

No first-contact sending code, public endpoints, secrets, or new permissions
are activated by this design document or the Zoho deployment installer.
