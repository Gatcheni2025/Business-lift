#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" = 0 && "$#" = 2 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"
REPORT="$2"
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
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 5874d06be725ae64c8b0356008082e0f80d06495
fetch commerce-159/cj-sandbox-fulfilment-159.test.cjs 6b4aa8cd9a5a219fbf738ec76c9b64366f716fda
fetch commerce-161/cj-provider-acceptance.cjs 606c031eab8540aef52817156258969c793f2621
fetch commerce-161/cj-provider-acceptance.test.cjs 5ebdedde87312facd10ec959baed42cbd3c432d9
node --test "$W/commerce-159/cj-sandbox-fulfilment-159.test.cjs" "$W/commerce-161/cj-provider-acceptance.test.cjs"
node "$W/commerce-161/cj-provider-acceptance.cjs" prepare "$REPORT" > "$P/input.json"
echo 'CJ SANDBOX ONLY. No repeat Paystack payment or freight check.'
runuser -u teyza-cj-pilot -- env -i PATH=/usr/bin:/bin /usr/bin/node "$W/commerce-161/cj-provider-acceptance.cjs" execute skip-freight < "$P/input.json" | tee "$P/result.jsonl"
