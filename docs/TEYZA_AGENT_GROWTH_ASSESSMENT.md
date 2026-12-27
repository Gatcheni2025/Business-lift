# Teyza Business Growth — native agent dashboard candidate

The approved web agent dashboard at `https://teyza.co.za/agent-registration.html` gains a Growth Academy panel after ordinary native agent sign-in. The original registration form, GPS, independent OTP, owner verification, duplicate checks, approval, membership/payment logic and existing customer accounts stay unchanged. A new mobile Agent Workspace button opens the same official portal; native web sign-in remains separate from legacy mobile identity, no token sharing. Signed app build not part of this web installation.

## Scope and privacy

- Assessment and owner-reviewed consent are required for storage. Separate opt-ins for each report channel, consultation follow-up and registration. No marketing opt-in or campaigns; no promotional messages may use the collected contact details. Share only with the consenting owner.
- Only optional, necessary email/WhatsApp for the permitted uses; no ID, OTP, card, password or private registration evidence. Do not type confidential information into notes.
- Prepared reports use the owner-safe summary and client mail/WhatsApp drafts. Agent sends manually; server logs preparation only, never assumes delivery. No automated messages or charges.
- Reuse the existing opaque native agent session. PostgreSQL functions verify current approved agent identity on every request, restrict reads/writes to the same agent, and never grant direct table access. No browser storage or third-party analytics. The sidecar is loopback-only, same-origin and rate limited. Logs exclude assessment bodies and tokens.
- Proposed maximum 180-day assessment retention, automatic hourly purge. Existing registration data remains governed by its own policy; encrypted backup retention and privacy notice must be reviewed by the Information Officer before real use. Record withdrawal to remove contact details and prevent follow-up/sharing; deletion is separate. Supervisor access via an approved admin privacy workflow is not exposed as a new UI.
- Individual eligible businesses may continue into the existing registration form, subject to the original active enrollment gate. Existing/pending accounts do not create duplicates. Company registration remains subject to the existing company process. No OTP is sent by the assessment; the owner must give fresh registration consent and personally complete verification. Association uses the existing native registration case ID with server-side same-agent and business name checks.
- Dates are agreed by the owner (7, 30 or 60 day shortcuts); reminders appear on the agent’s dashboard, not automatic outbound communications. Follow-up logs measure progress, outcome, next action and rescheduling. No forced sales, guaranteed results or automatic sign-up.

## Deployment and acceptance

The pinned installer has preflight, install and verify modes. It requires the exact existing live native enrollment script (blob 13c047da2fe0a16d6c3795fbbeb625c0770955e1), site and nginx configuration; it stops if they differ. It verifies immutable source hashes, runs JS checks/Node tests, executes SQL in a rollback-only transaction before installation, backs up the native web script and nginx include, installs an additive sidecar, verifies anonymous and foreign-origin denial and existing registration readiness. It restores the original web/nginx files on failure and retains additive SQL for review; never drop real records automatically. If live script differs, reconcile production code using read-only checks before a new pinned installer.

The SQL release gate defaults closed. After installation, PostgreSQL administrators may insert only chosen approved native agent UIDs into `teyza_agent_assist.growth_pilot_agents` (check `teyza_agent_assist.native_agent_eligible(uid)` before adding); all other approved agents cannot create or read growth records. After documented acceptance and privacy review, set the singleton `teyza_agent_assist.growth_release_control.enabled` to true. Return it to false and remove pilot entries to close the feature; existing registration is unaffected. No changes to the existing registration release control.

Before any real records:

1. Information Officer confirms notice, lawful purpose, 180-day retention and backup handling; staff access and owner rights process are operational. 
2. Use two approved pilot agents and a fictional owner record. Verify distinct sessions, list visibility, denied cross-agent get/follow/share/delete/link and denial after sign-out/revocation. Confirm no record is created without assessment and review permissions.
3. Exercise six training scenarios (visibility, conversion, unknown costs, capacity, retention, expansion), missing cost input and negative contribution. Verify recommendation and report match owner findings.
4. Confirm email/WhatsApp buttons appear only with respective consent. Use fictional contact values and do not send. Verify prepared drafts exclude contact/private cost data and no message is sent by server. Confirm the audit marks preparation only.
5. Schedule, complete and reschedule a follow-up, confirm due date and history persist across sessions. Withdraw permission; confirm contact cleared, share and follow-up denied; delete a fictional record.
6. With a consenting new business owner in a separate approved pilot, verify prefill, explicit registration consent and correct case linkage. Owner OTP, evidence and Admin review remain separate; no charge. Do not test OTP/payment without a live, authorised owner.
7. Verify unauthenticated and non-agent denial on public endpoint and existing agent registration/readiness. Only after review release for all agents. The native Flutter button requires a subsequent tested signed mobile build.

Local validation: four Node test suites (multiple assertions), JS syntax and Python syntax. Actual PostgreSQL, native portal owner pilot, existing registration and signed-app tests require the deployment environment and are not claimed complete.
