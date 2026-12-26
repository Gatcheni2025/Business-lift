# Teyza GadgetGyz 173 — quote-only VPS deployment

This is the server-side companion to the official app update. The shopper's authenticated basket and consented full South African address go to the **Teyza server**. It checks the current protected inventory and 7% margin approval, requests an actual matching GadgetGyz guest-cart delivery quotation, returns exact approved product line prices, delivery service/fee/ETA, and total. **No supplier order, stock reservation, payment initialization, or debit is performed.** A guest-cart rate is not proof of the approved reseller account's costs/terms, ability to reserve stock, or ability to fulfil at that price. This release must stay quote-only.

## Operator steps (VPS SSH Bash, not Windows PowerShell)

The exact final commit, installer SHA-256, and manifest SHA-256 will be supplied after the combined source is reviewed/pinned. Do not run unpinned HEAD or a script from an unfamiliar source.

Set the three exact values supplied by the reviewer. Use the read-only preflight first:

```bash
sudo bash -c '
set -euo pipefail; umask 077
REF="<REVIEWED_FULL_COMMIT_SHA>"
INSTALLER_SHA="<REVIEWED_INSTALLER_SHA256>"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue/commerce-173"
F=$(mktemp /root/teyza-173-installer-XXXXXX)
trap "rm -f \"$F\"" EXIT
curl --disable --proto "=https" --tlsv1.2 --retry 2 -fsS --max-time 30 "$BASE/install-173.sh" -o "$F"
test "$(sha256sum "$F" | cut -d " " -f1)" = "$INSTALLER_SHA"
bash "$F" preflight
'
```

The read-only preflight checks an actual isolated Node child spawn as the supplier service user from the known legacy runtime directory (not the SSH caller home), existing supplier HTTP/queue and Local services, immutable previously deployed source hashes, private credential **metadata only**, read-only supplier settings and aggregate payment counts, fresh price/stock projection summaries, public/private supplier health, and the nginx configuration. It does not request a cart quote, initialize a payment, stop a service, change a flag, or deploy a file. If it reports source/config drift, review that drift rather than weakening a hash or service check.

If the current 170 retail price projection is readable only by its producer/nginx group, preflight validates price content as root and reports that one traverse-only ACL is required. It checks the existing producer ownership, exact file modes and ACLs, and requires `getfacl` and `setfacl` to be present. It never grants access itself. The installer grants only the specific supplier HTTP user directory traversal (`--x`), not listing/writing, nginx group membership, or access to private `dashboard.html` (0640). Retail `prices.json` remains mode 0644, and the directory-only ACL persists across each existing atomic price refresh. If an unexpected ACL exists or the utilities are absent, stop for review; do not widen modes.

Only after the reviewed preflight and explicit operator authorization, run the same pinned bootstrap with the final line changed to:

```bash
bash "$F" install "$REF" "<REVIEWED_DEPLOYMENT_MANIFEST_SHA256>"
```

That install stages a new immutable code tree at `/opt/teyza-domestic-173`, with exact reviewed source and existing deployed dependency hashes. It runs the server's offline fixture tests without service credentials; no live supplier or Paystack call. It stores a private root-only deployment receipt in `/root/teyza-domestic-173-*` and verifies that the staged files match the pinned manifest before switching the HTTP listener. It stops only `teyza-supplier-http-161.service` to close legacy admission, pauses only `teyza_supplier_commerce.settings.checkout_enabled` and `live_payments_enabled`, and adds exactly one service drop-in for the new entrypoint and a root-only OFF policy:

```json
{"schema":173,"enabled":false}
```

The existing service identity, port, environment, credentials, supplier manual queue, payment webhook/return/reconciliation routes, database schemas, refund/manual order records, approved prices, stock/margin timers, nginx and unrelated services remain in place. The installer never re-enables payments. No new Google Cloud service is created.

Expected success: `GADGETGYZ 173 QUOTE-ONLY READY`. Public and loopback health must report manual fulfillment, `quoteSchema:173`, `quoteEnabled:true` when price/stock evidence is fresh, and `checkoutEnabled:false`; automatic supplier debits are false. Verify the new app opens the real Shop, resolves an appropriate item, signs in, supplies an authorized business/test address, grants quote-only consent, and automatically shows returned item prices, delivery cost/service/ETA and total. Do **not** use actual customer payment data.

Re-run the exact pinned bootstrap with `bash "$F" verify` to check live health, deployed manifest and code bytes, policy and paused flags. `bash "$F" payment-preflight` is read-only; it intentionally stops with exit code 2 and explains that payment activation is not authorized in this release. It does not create a quote or test charge. Actual no-payment app/guest-carrier acceptance requires the shopper's explicit consent, using a permitted test address; it is not performed by the installer.

## Rollback and existing payments

A pre-switch failure retains the original service/configuration and removes only a traverse ACL this installation added, after checking its exact current entries. A pre-existing matching ACL is retained. If ACL drift is detected, it is reported rather than stripped. A switch failure attempts to restore the original service command in its original systemd fragment, removing **only** the exact 173 drop-in after verifying the targeted new-payment pause. The original pre-install flag values are retained privately for audit, but are **never automatically restored**. If the payment pause or service/config integrity cannot be established, the installer leaves the supplier HTTP service stopped for operator review rather than knowingly reopen the old payment path. The manual queue and unrelated services/records remain untouched. Review the logged private deployment record for recovery; do not blindly delete or overwrite staged directories.

For an explicit emergency rollback of an installed 173 quote-only release, run the pinned bootstrap with `bash "$F" rollback`. It restores original 165 service runtime with new-payment flags OFF and keeps staged code and the OFF policy for evidence. This is not a re-enable procedure.

Already-issued Paystack references may still receive a late payment; no installer can revoke an already issued hosted URL. Exact payment verification/webhooks/reconciliation remain available. Because new-payment flags are paused, newly verified pending payments can be recorded as `paid_review`, with the existing manual queue showing review required rather than automatically fulfilling. Reconcile existing reference and actual provider status; do not issue a duplicate payment or duplicate supplier order. In legacy fallback, previously initialized exact references may still be re-visible; new initialization remains blocked. The new 173 handler explicitly blocks legacy checkout/new initialization and suppresses hosted checkout URLs when quote-only.

## Payment activation prerequisites (separate future reviewed release)

- Confirm approved reseller pricing and terms, explicit permission for API/quote use, exact supplier basket and full-address carrier fee + returned ETA through the approved account (not only a guest preview), and policy for imports/fees/returns.
- Confirm actual provider stock reservation and expiry/idempotency, order allocation/prepaid or credit terms, and no automatic supplier debit; supplier fulfillment remains manual.
- Confirm actual authorized no-charge signed-in quote with approved prices/margins and delivery; complete physical device acceptance and existing outstanding production owner/merchant gates.
- Review the production reservation/admission adapter and durable payable per-line snapshot, revalidation of unit prices/stock/expiry, correct customer payment/reconciliation behavior, and explicitly approve a separate activation. The protected policy is OFF and the server cannot accept a manually fabricated ON document without a reviewed production admission adapter.

The installer runs the unchanged process-isolated Node fixtures from the verified root-owned staged directory rather than an inherited SSH home that may not be traversable by the supplier service UID. The test suite `node --test commerce-173/server.test.cjs` exercises the quote fixtures plus trusted injected payable test policy/reservation without real credentials, money, or orders. The installer fixture `bash install-173.test.sh` tests manifest and health rejection, targeted pause SQL, fallback and failure handling with mock service/database commands plus narrow ACL grant/rollback, existing ACL preservation and atomic file replacement with mocked ACL tools. The production host is not changed by these local tests.
