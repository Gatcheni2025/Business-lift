#!/usr/bin/env bash
# One bounded private sourcing run on existing VPS. No public config, order or payment writes.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
REF="${1:-}"
[[ "$EUID" = 0 && "$REF" =~ ^[a-f0-9]{40}$ ]] || { echo 'Root and pinned commit required'; exit 1; }
REPO="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
SVC=teyza-cj-pilot
STAGE=/var/lib/teyza-cj-pilot-144/staging
NODE="$(command -v node)"
WORK="$(mktemp -d /root/teyza-sourcing-157-XXXXXX)"
CODE=""
TARGET=""
cleanup(){ if [ -n "$TARGET" ]; then rm -f -- "$TARGET"; fi; if [ -n "$CODE" ]; then rm -rf -- "$CODE"; fi; rm -rf -- "$WORK"; }
trap cleanup EXIT
for u in teyza-staff.service teyza-supplier-manager.service teyza-supplier-admin-145.socket teyza-cj-refresh-145.timer teyza-public-catalogue-151.timer teyza-business-corrections-154.timer; do
  printf '%s: ' "$u"; systemctl is-active "$u"
done
test -d "$STAGE"; test ! -L "$STAGE"
runuser -u "$SVC" -- test -r /var/lib/teyza-cj-pilot-144/cj-api.key
runuser -u "$SVC" -- test -w "$STAGE"
"$NODE" -e 'require("node:sqlite");if(+process.versions.node.split(".")[0]<22)process.exit(1)'
fetch_verified(){
  curl --disable --proto '=https' -fsS --max-time 60 --max-filesize 300000 "$REPO/$1" -o "$WORK/$1"
  test "$(git hash-object "$WORK/$1")" = "$2"
  printf 'Verified: %s\n' "$1"
}
fetch_verified sourcing-157.cjs ff8e1562a6b292f293edb41a0bb4a69f714b1d8d
fetch_verified sourcing-157.test.cjs e8d5110ec009cd3421bc96f20efff186f7931d63
fetch_verified sourcing-156.cjs f391b82f3929784b5481127d25c4d8be9e22e2ef
fetch_verified sourcing-156-report.cjs d682657a0aa0100d0395f69679d668d7d34b5b21
fetch_verified manager-scan-152.py 287497933731f455686eb883638983cf8503b669
for item in catalogue.cjs:0bf83bb90b9949b8b5add23fb0703d9467cda6c5 manager.cjs:9e974b792db68779955d9dd11b9b4a56f187070a qualification.cjs:9d03c76e1c1106bc961d7a2a136a225265682ad3 commercial.cjs:f9c12ebcc3c1d4b57e3855a912c659a76288f975; do
  f="${item%%:*}"; p="/opt/teyza-supplier-admin-145/$f"
  test -f "$p"; test ! -L "$p"; test "$(stat -c %U "$p")" = root
  test "$(git hash-object "$p")" = "${item#*:}"
  cp "$p" "$WORK/$f"
done
"$NODE" --test "$WORK/sourcing-157.test.cjs"
"$NODE" --check "$WORK/sourcing-156-report.cjs"
CODE="$(mktemp -d /opt/teyza-sourcing-157-XXXXXX)"
chmod 0755 "$CODE"
for f in catalogue.cjs manager.cjs sourcing-156.cjs sourcing-157.cjs; do install -o root -g root -m 0644 "$WORK/$f" "$CODE/$f"; done
# Only exact private supplier IDs already observed in the manager are used.
"$NODE" - "$WORK" <<'JS'
const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite');
const work=process.argv[2],{selectTargets}=require(work+'/sourcing-157.cjs');
const db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
try{
 db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
 const rows=db.prepare("SELECT data FROM products WHERE provider='cj' AND mode='live'").all().map(r=>JSON.parse(r.data));
 const targets=selectTargets(rows);
 if(!targets.length)throw Error('No existing real CJ products');
 fs.writeFileSync(work+'/targets.json',JSON.stringify(targets),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({existingCandidates:rows.length,targeted:targets.length,priority:'year_round_stock_first'}));
}finally{db.close();}
JS
TARGET="$STAGE/sourcing-157-targets-$("$NODE" -e 'console.log(require("node:crypto").randomUUID())').json"
# Unique name; service account gets only supplier ID/SKU and minimal rank inputs.
test ! -e "$TARGET"
install -o "$SVC" -g "$(id -gn "$SVC")" -m 0600 "$WORK/targets.json" "$TARGET"
echo '=== TARGETED CJ RECHECK: UP TO FIVE VARIANTS PER PARENT / 115 REQUESTS MAX ==='
runuser -u "$SVC" -- env -i PATH=/usr/bin:/bin HOME="$STAGE" /bin/bash -c 'cd "$1"; exec "$2" "$3" "$4"' _ "$STAGE" "$NODE" "$CODE/sourcing-157.cjs" "$TARGET" | tee "$WORK/run.json"
SNAPSHOT="$("$NODE" -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(!/^cj-expanded-[a-f0-9-]{36}\.json$/.test(j.snapshot)||j.publicationAllowed!==false||j.orderable!==false)process.exit(1);console.log(j.snapshot)' "$WORK/run.json")"
echo '=== IMPORT PRIVATE SNAPSHOT ==='
python3 "$WORK/manager-scan-152.py"
echo '=== CURRENT LOGISTICS SHORTLIST (NOT FINAL RETAIL PRICES) ==='
REPORT="$(mktemp /root/teyza-sourcing-report-157-XXXXXX.json)"
"$NODE" "$WORK/sourcing-156-report.cjs" "$SNAPSHOT" | tee "$REPORT"
echo "Private report: $REPORT"
echo '=== LIVE PUBLIC CATALOGUE STATUS ==='
if curl --disable --proto '=https' -fsS --max-time 15 --max-filesize 200000 'https://teyza.co.za/api/supplier-catalogue-v1.json' -o "$WORK/public.json"; then
 "$NODE" -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(r.schema!==1||!Array.isArray(r.entries)||r.orderable!==false)process.exit(1);console.log(JSON.stringify({published:r.entries.length,orderable:r.orderable}))' "$WORK/public.json"
else echo 'Public endpoint could not be independently read from VPS'; fi
for u in teyza-staff.service teyza-supplier-manager.service teyza-supplier-admin-145.socket teyza-cj-refresh-145.timer teyza-public-catalogue-151.timer teyza-business-corrections-154.timer; do printf '%s: ' "$u";systemctl is-active "$u";done
echo 'SOURCING_157_COMPLETE; PRIVATE_REVIEW_ONLY; NO PAYMENT, PURCHASE OR PUBLICATION CHANGE'
