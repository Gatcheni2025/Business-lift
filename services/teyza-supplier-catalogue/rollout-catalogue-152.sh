#!/usr/bin/env bash
# One operator-run command for safe route repair, exact CJ refresh and readiness evidence.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
REF="${1:-}"
[[ "$EUID" = 0 && "$REF" =~ ^[a-f0-9]{40}$ ]] || { echo "Root and pinned commit required"; exit 1; }
REPO="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
SVC=teyza-cj-pilot
DATA=/var/lib/teyza-cj-pilot-144
STAGE="$DATA/staging"
KEYFILE="$DATA/cj-api.key"
PUBLIC=/opt/teyza-public-catalogue-151
WORK="$(mktemp -d /root/teyza-rollout-152-XXXXXX)"
CODE=""
INPUT=""
cleanup() {
  if [[ -n "$CODE" ]]; then rm -rf -- "$CODE"; fi
  # This directory contains no credential; remove only the operator-created result area.
  if [[ -n "$INPUT" ]]; then rm -rf -- "$INPUT"; fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT
fetch_verified() {
  local file="$1" expected="$2"
  curl --disable --proto '=https' -fsS --max-time 60 --max-filesize 300000 "$REPO/$file" -o "$WORK/$file"
  test "$(git hash-object "$WORK/$file")" = "$expected"
  echo "Verified: $file"
}
echo "=== TEYZA CATALOGUE ROLLOUT 152 ==="
for u in teyza-staff.service teyza-supplier-manager.service teyza-supplier-admin-145.socket teyza-supplier-admin-145.service teyza-cj-refresh-145.timer teyza-service-projection-147.timer teyza-finance-projection-150.timer; do
  printf '%s: ' "$u"
  systemctl is-active "$u"
done
test -d "$STAGE"
test -f "$KEYFILE"
test ! -L "$KEYFILE"
test "$(stat -c %a "$KEYFILE")" = 600
test "$(stat -c %U "$KEYFILE")" = "$SVC"
runuser -u "$SVC" -- test -r "$KEYFILE"
runuser -u "$SVC" -- test -w "$STAGE"
NODE="$(command -v node)"
"$NODE" -e 'require("node:sqlite"); if(+process.versions.node.split(".")[0]<22)process.exit(1)'
echo "=== VERIFY PINNED RECOVERY AND REVIEW CODE ==="
fetch_verified install-public-catalogue-recovery-152.py b4736862e662e07f7d9321bc6ce6902675a11099
fetch_verified test-public-catalogue-recovery-152.py 4ea7e487ea04a937d9f8ff10582986f55f1a9d61
fetch_verified refresh-existing-cj-152.cjs c45a59b2873af603461f71fff17ae039bc51e15e
fetch_verified refresh-existing-cj-152.test.cjs bbd57d8e9e54933f7df62a8e30d6744fb8b1569a
fetch_verified readiness-152.cjs 2917124068baf3bfbe7d513967f3e2cbf1b99182
fetch_verified readiness-152.test.cjs ebda537d3d62b09487a15fe9fc1991d6dd49922e
fetch_verified manager-scan-152.py 287497933731f455686eb883638983cf8503b669
for pair in catalogue.cjs:0bf83bb90b9949b8b5add23fb0703d9467cda6c5 manager.cjs:9e974b792db68779955d9dd11b9b4a56f187070a qualification.cjs:9d03c76e1c1106bc961d7a2a136a225265682ad3 commercial.cjs:f9c12ebcc3c1d4b57e3855a912c659a76288f975; do
  f="${pair%%:*}"; h="${pair#*:}"
  p="/opt/teyza-supplier-admin-145/$f"
  test -f "$p"; test ! -L "$p"; test "$(stat -c %U "$p")" = root
  test "$(git hash-object "$p")" = "$h"
  cp "$p" "$WORK/$f"
done
python3 "$WORK/test-public-catalogue-recovery-152.py"
"$NODE" --test "$WORK/refresh-existing-cj-152.test.cjs" "$WORK/readiness-152.test.cjs"
echo "=== STEP 1: PUBLIC ROUTE INSTALLATION, INITIAL PUBLICATION DISABLED ==="
if [[ ! -e "$PUBLIC" && ! -L "$PUBLIC" ]]; then
  python3 "$WORK/install-public-catalogue-recovery-152.py" install --ref "$REF"
else
  # Safe re-run after a successful route installation. Never overwrite a live publication policy.
  test "$(git hash-object "$PUBLIC/public-catalogue-151.cjs")" = 87b95e2fc7ad7465828c0cb2a01c5d029af002b3
  systemctl is-active teyza-public-catalogue-151.timer
fi
python3 - "$WORK" <<'PY'
import sys,json,pathlib,importlib.util
spec=importlib.util.spec_from_file_location('r',pathlib.Path(sys.argv[1])/'install-public-catalogue-recovery-152.py')
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
p=pathlib.Path('/etc/teyza-public-catalogue-151.json');r.trusted(p)
if json.loads(p.read_text())!={'schema':1,'enabled':False,'entries':[]}:raise SystemExit('STOP: Existing publication policy not empty and disabled; do not run this pilot.')
b=r.wait_http('https://teyza.co.za/api/supplier-catalogue-v1.json')
j=json.loads(b)
if j.get('schema')!=1 or j.get('scope')!='public_supplier_catalogue' or j.get('entries')!=[] or j.get('publicationAllowed') is not False or j.get('orderable') is not False:raise SystemExit('STOP: Unexpected public catalogue')
print('PUBLIC_ROUTE_LOCAL_HTTPS_VERIFIED; NO PRODUCTS PUBLISHED')
PY
echo "=== STEP 2: REFRESH EXACT EXISTING VARIANTS ==="
CODE="$(mktemp -d /opt/teyza-rollout-152-XXXXXX)"
chmod 0755 "$CODE"
for f in catalogue.cjs manager.cjs qualification.cjs commercial.cjs refresh-existing-cj-152.cjs; do
  install -o root -g root -m 0644 "$WORK/$f" "$CODE/$f"
done
INPUT="$(mktemp -d "$DATA/.rollout-152-XXXXXX")"
"$NODE" "$WORK/readiness-152.cjs" targets > "$WORK/targets.json"
install -o "$SVC" -g "$SVC" -m 0600 "$WORK/targets.json" "$INPUT/targets.json"
chown "$SVC:$SVC" "$INPUT"
chmod 0700 "$INPUT"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
runuser -u "$SVC" -- env -i PATH=/usr/bin:/bin HOME="$STAGE" /bin/bash -c 'cd "$1"; exec "$2" "$3" "$1" "$4" "$5"' _ "$STAGE" "$NODE" "$CODE/refresh-existing-cj-152.cjs" "$KEYFILE" "$INPUT/targets.json"
test -f "$INPUT/targets.json.result"
test ! -L "$INPUT/targets.json.result"
echo "=== STEP 3: IMPORT REFRESHED PRIVATE SNAPSHOT ==="
python3 "$WORK/manager-scan-152.py"
echo "=== STEPS 4-5: PRIVATE COMMERCIAL READINESS AND APPROVAL EVIDENCE ==="
"$NODE" "$WORK/readiness-152.cjs" report "$INPUT/targets.json.result" "$STARTED" | tee "$WORK/readiness.json"
# Keep one owner-only record so the operator need not repeat API requests to read results.
REPORT="$(mktemp /root/teyza-readiness-152-XXXXXX.json)"
install -o root -g root -m 0600 "$WORK/readiness.json" "$REPORT"
echo "Private operator report: $REPORT"
echo "=== STEP 6: PUBLIC APK API CONTRACT ==="
if curl --disable --proto '=https' -fsS --max-time 15 --max-filesize 200000 "https://teyza.co.za/api/supplier-catalogue-v1.json" -o "$WORK/external.json"; then
  "$NODE" - "$WORK/external.json" <<'JS'
const j=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
if(j.schema!==1||j.scope!=='public_supplier_catalogue'||j.publicationAllowed!==false||j.orderable!==false||!Array.isArray(j.entries)||j.entries.length)throw Error('Unexpected public HTTPS response');
console.log('PUBLIC_DOMAIN_API_VERIFIED_FROM_VPS; PHYSICAL_APK_TEST_PENDING');
JS
else
  echo "PUBLIC_DOMAIN_EXTERNAL_REQUEST_FAILED; LOCAL_HTTPS_VERIFIED; DNS/TLS/PROXY REVIEW REQUIRED"
fi
echo "=== STEP 7: EXISTING SERVICES AND PAYMENT SAFETY ==="
for u in teyza-staff.service teyza-supplier-manager.service teyza-supplier-admin-145.socket teyza-supplier-admin-145.service teyza-cj-refresh-145.timer teyza-service-projection-147.timer teyza-finance-projection-150.timer teyza-public-catalogue-151.timer; do
  printf '%s: ' "$u"; systemctl is-active "$u"
done
printf '\n%s\n' 'ROLLOUT_152_PRIVATE_REVIEW_COMPLETE' 'PUBLICATION_REQUIRES_EXPLICIT_PRODUCT_APPROVAL' 'SUPPLIER_CHECKOUT_AND_AUTOMATIC_PURCHASES_REMAIN_DISABLED'
