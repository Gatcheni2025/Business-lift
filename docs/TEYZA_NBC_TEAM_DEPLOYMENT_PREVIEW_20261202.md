# NBC controlled production deployment preview — 2 December 2026

Validated application: `0dd13d6c81ea4e944f583960381aed713a129b3d` (PR #257). 521 backend tests, 48 browser scenarios, registration rules and isolated Firestore/province validation passed. Government township round-trip failed (0/9 provinces); keep independently reviewed provincial locations only. Android PR preview failed resolving Kotlin DSL 6.5.7; no Android/iOS deployment is in this plan.

Production preflight supplied by operator: 114/114 source members; all four managed assets; 24/24 query plans; active rules hash and 170-file Hosting manifest; outbox clear and all NBC gates closed. Five new NBC workers are intentionally absent. Existing direct business email remains untouched.

This separate tooling branch does not change the validated application commit. Run the local tests and the plan-only command with the two prior JSON evidence files. It rechecks live inventory, source, Hosting, rules and controls, captures existing mobile and webhook rollback source generations and hashes, creates two local source ZIPs from the exact app Git tree, verifies every ZIP member, and stages only four gzip Admin assets. It does not upload, deploy, enable controls, read a secret payload, send messages or change permissions. The proposed runtime/trigger identities are drawn from existing comparable functions, not authorised for reuse. Policy Troubleshooter v3 examines required reference permissions; unknown, denied or API unavailable is a blocker, never a pass. Review least privilege (prefer dedicated identities), verify new target invoker policies and scheduler identity separately after creation. No automatic grants. Existing function updates must use buildConfig.source-only patches; workers individually named; no root firebase deploy. New worker secret binding uses only the existing access token reference, not its value. No employee approvals or activation are included. Actual named-function deployment runner and post-create validation remain a separate approved step.

Expected local command:
`node --test tools/admin-release/nbc-team-deployment-preview.test.cjs`

`node tools/admin-release/nbc-team-deployment-preview.cjs --plan-only "<provenance.json>" "<readiness.json>"`

Only share the redacted plan summary; no raw environment values, tokens or customer records. Keep both packages and plan.json locally for the controlled release. A nonzero exit is a stop condition, not an instruction to grant roles or rerun blindly.
