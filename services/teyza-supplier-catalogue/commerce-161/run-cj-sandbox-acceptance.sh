#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" = 0 && "$#" = 3 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"
REPORT="$2"
TEST_REFERENCE="$3"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
W=$(mktemp -d /tmp/teyza-cj-sandbox-XXXXXX)
P=$(mktemp -d /root/teyza-cj-sandbox-evidence-XXXXXX)
cleanup(){ rm -rf -- "$W"; echo "Private sandbox acceptance evidence: $P"; }
trap cleanup EXIT
chmod 0755 "$W"
mkdir -m 0755 "$W/commerce-159" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 30 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
 chmod 0644 "$W/$1"
}
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 2ba2d9c27373948904dee7165fee3dd01b175ad9
fetch commerce-161/cj-provider-acceptance.cjs 83a1cda8f66550cd3c82d6f28ac070d6d313834f
fetch commerce-161/cj-provider-acceptance.test.cjs b18a25cd9be4ae3e9dd1368545cfe356aca497d8
fetch commerce-159/paystack-supplier-159.cjs dcaac609f0a5990b920469a7dbb7759d1a7293cd
fetch commerce-161/verify-prior-paystack-test.cjs e0a842f70230c1d0b25633e20ff7ca2db3585cf1
node --test "$W/commerce-161/cj-provider-acceptance.test.cjs"
if node "$W/commerce-161/verify-prior-paystack-test.cjs" "$TEST_REFERENCE" | tee "$P/paystack-prior.jsonl"; then :; else echo "Prior test not yet verified; continuing separate no-charge CJ sandbox." ; fi
node "$W/commerce-161/cj-provider-acceptance.cjs" prepare "$REPORT" > "$P/input.json"
echo 'CJ SANDBOX ONLY: simulated payment and tracking; no real supplier charge or shipment.'
runuser -u teyza-cj-pilot -- env -i PATH=/usr/bin:/bin /usr/bin/node "$W/commerce-161/cj-provider-acceptance.cjs" execute < "$P/input.json" | tee "$P/result.jsonl"
