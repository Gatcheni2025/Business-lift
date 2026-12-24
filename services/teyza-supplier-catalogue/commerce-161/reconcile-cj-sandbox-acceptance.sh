#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" = 0 && "$#" = 2 && "$1" =~ ^[a-f0-9]{40}$ && "$2" =~ ^/root/teyza-cj-sandbox-evidence-[A-Za-z0-9]{6}$ ]] || exit 1
REF="$1"
P="$2"
test -d "$P"
test ! -L "$P"
test "$(stat -c '%u:%a' "$P")" = "0:700"
for f in input.json result.jsonl; do
 test -f "$P/$f"; test ! -L "$P/$f"; test "$(stat -c '%u:%a' "$P/$f")" = "0:600"
done
python3 -I - "$P" <<'PY'
import json,pathlib,re,sys
p=pathlib.Path(sys.argv[1]);i=json.loads((p/'input.json').read_text())
assert i['mode']=='test' and re.fullmatch(r'[a-f0-9-]{36}',i['orderId'])
r=[json.loads(line) for line in (p/'result.jsonl').read_text().splitlines() if line.startswith('{')]
assert len(r)==1 and r[0]['sandboxCreateAcknowledged'] is True and r[0]['needsReview'] is True and r[0]['orderNumber']=='teyza-sb-'+i['orderId']
print('Existing sandbox create acknowledgement matches private input; not creating a replacement.')
PY
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
W=$(mktemp -d /tmp/teyza-cj-reconcile-XXXXXX)
REC=$(mktemp "$P/reconcile-XXXXXX.jsonl")
trap 'rm -rf -- "$W"; echo "Private reconciliation evidence: $REC"' EXIT
chmod 0755 "$W"
mkdir -m 0755 "$W/commerce-159" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 30 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
 chmod 0644 "$W/$1"
}
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 2ba2d9c27373948904dee7165fee3dd01b175ad9
fetch commerce-159/cj-sandbox-fulfilment-159.test.cjs 6b4aa8cd9a5a219fbf738ec76c9b64366f716fda
fetch commerce-161/cj-provider-acceptance.cjs 83a1cda8f66550cd3c82d6f28ac070d6d313834f
fetch commerce-161/cj-provider-acceptance.test.cjs b18a25cd9be4ae3e9dd1368545cfe356aca497d8
node --test "$W/commerce-159/cj-sandbox-fulfilment-159.test.cjs" "$W/commerce-161/cj-provider-acceptance.test.cjs" >/dev/null
echo 'SAFE RESUME: same sandbox order only. No live checkout, no real money.'
runuser -u teyza-cj-pilot -- env -i PATH=/usr/bin:/bin /usr/bin/node "$W/commerce-161/cj-provider-acceptance.cjs" execute resume-existing < "$P/input.json" | tee "$REC"
