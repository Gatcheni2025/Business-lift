#!/usr/bin/env bash
# Replace stored freight estimates with product-only prices. Rights holds and
# freshness preserved; no checkout/payment activation or supplier order.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ "$EUID" = 0 && "$#" = 1 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"; BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
CODE=/opt/teyza-public-catalogue-151
G=/etc/teyza-public-preview-157.json
E=/etc/teyza-public-estimates-160.json
SERVICE=teyza-public-catalogue-151.service
DROP=/etc/systemd/system/$SERVICE.d/161-merchandise.conf
W=$(mktemp -d /root/teyza-merchandise-161-XXXXXX)
MODIFIED=0
cleanup(){
 rc=$?
 if [[ "$rc" != 0 && "$MODIFIED" = 1 ]]; then
  # Do not republish previously withheld marked products or cached freight.
  printf '[Service]\nExecStart=\nExecStart=/usr/bin/node /opt/teyza-public-catalogue-151/public-preview-157.cjs\n' > "$W/fallback.conf"
  install -o root -g root -m 0644 "$W/fallback.conf" "$DROP"
  systemctl daemon-reload; systemctl start "$SERVICE" || true
  echo 'Merchandise projection stopped; safely fell back to unpriced previews.'
 fi
 echo "Private prior grant backup: $W"
}
trap cleanup EXIT
for p in "$G" "$E"; do test -f "$p"; test ! -L "$p"; test "$(stat -c '%u:%a' "$p")" = 0:600; done
test "$(git hash-object "$CODE/public-preview-157.cjs")" = f021d24c1985df195f94c1bcb38128d15832b347
test "$(git hash-object "$CODE/commerce-159/pricing.cjs")" = 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
test "$(git hash-object "$CODE/commerce-160/indicative-estimates.cjs")" = b749887f5edd516366d5b25d2cd526aa05b9b4ad
test ! -e "$DROP"; test ! -L "$DROP"
test ! -L "$CODE/commerce-161"
mkdir -m 0700 "$W/commerce-159" "$W/commerce-160" "$W/commerce-161"
cp -p "$G" "$W/old-preview.json"; cp -p "$E" "$W/old-estimates.json"
cp "$CODE/commerce-159/pricing.cjs" "$W/commerce-159/"
cp "$CODE/commerce-160/indicative-estimates.cjs" "$W/commerce-160/"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 35 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch commerce-161/merchandise-preview.cjs 10260a2d00fb73161c8993d48d8318ead4f91162
fetch commerce-161/merchandise-preview.test.cjs b47d709f7cc0eba7f695934294ec79f79ab5b080
fetch commerce-161/merchandise-projector-161.cjs 8b38eb790874ea08f556114b8749c4ecf4e4a98e
node --test "$W/commerce-161/merchandise-preview.test.cjs"
node --check "$W/commerce-161/merchandise-projector-161.cjs"
node - "$W" <<'JS'
const fs=require('fs'),{DatabaseSync}=require('node:sqlite'),w=process.argv[2],{needsBrandReview}=require(w+'/commerce-161/merchandise-preview.cjs');
const preview=JSON.parse(fs.readFileSync(w+'/old-preview.json')),estimate=JSON.parse(fs.readFileSync(w+'/old-estimates.json'));
if(preview.enabled!==true||estimate.enabled!==true||!Array.isArray(preview.entries)||!Array.isArray(estimate.entries))throw Error('Unexpected grants');
const db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
const marked=new Set(),check=db.prepare('SELECT data FROM products WHERE key=?');
try{
 db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
 for(const e of [...preview.entries,...estimate.entries]){
  const row=check.get(e.key);if(row&&needsBrandReview(JSON.parse(row.data).title))marked.add(e.key);
 }
 db.exec('COMMIT');
}finally{db.close();}
preview.entries=preview.entries.filter(x=>!marked.has(x.key));
estimate.entries=estimate.entries.filter(x=>!marked.has(x.key));
fs.writeFileSync(w+'/preview.json',JSON.stringify(preview)+'\n',{flag:'wx',mode:0o600});
fs.writeFileSync(w+'/estimate.json',JSON.stringify(estimate)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({markedProductsHeld:marked.size,remainingMerchandiseGrants:estimate.entries.length}));
JS
cmp "$G" "$W/old-preview.json"; cmp "$E" "$W/old-estimates.json"
install -d -o root -g root -m 0755 "$CODE/commerce-161"
install -o root -g root -m 0644 "$W/commerce-161/merchandise-preview.cjs" "$W/commerce-161/merchandise-projector-161.cjs" "$CODE/commerce-161/"
MODIFIED=1
install -o root -g root -m 0600 "$W/preview.json" "$G.new-161"; mv -f "$G.new-161" "$G"
install -o root -g root -m 0600 "$W/estimate.json" "$E.new-161"; mv -f "$E.new-161" "$E"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/node /opt/teyza-public-catalogue-151/commerce-161/merchandise-projector-161.cjs\n' > "$W/drop.conf"
install -o root -g root -m 0644 "$W/drop.conf" "$DROP"
systemctl daemon-reload
systemctl start "$SERVICE"
curl --disable --proto '=https' -fsS --max-time 20 https://teyza.co.za/api/supplier-catalogue-v1.json -o "$W/live.json"
node - "$W/live.json" "$W" <<'JS'
const fs=require('fs'),j=JSON.parse(fs.readFileSync(process.argv[2])),w=process.argv[3],{needsBrandReview}=require(w+'/commerce-161/merchandise-preview.cjs');
const policyPath='/etc/teyza-supplier-manual-policy-161.json',policy=fs.existsSync(policyPath)?JSON.parse(fs.readFileSync(policyPath,'utf8')):null;
const allowed=new Set(policy?.offers?.filter(x=>x.approved===true&&Date.parse(x.expiresAt)>Date.now()).map(x=>x.id)??[]);
if(j.orderable!==false||'indicativeOffers' in j||j.entries.some(x=>x.orderable!==false)||(j.merchandiseOffers??[]).some(x=>(typeof x.checkoutCandidate!=='boolean'||x.checkoutCandidate===true&&!allowed.has(x.id))||x.priceScope!=='item_only_delivery_live'||x.orderable!==false||'freightCents' in x||needsBrandReview(x.title))||(j.previews??[]).some(x=>needsBrandReview(x.title)))throw Error('Public catalogue failed compliance checks');
console.log(JSON.stringify({productPrices:j.merchandiseOffers?.length??0,distinctParents:new Set(j.merchandiseOffers?.map(x=>x.parentGroup)??[]).size,markedProductsVisible:0,cachedFreightPublished:false,manualCandidates:j.merchandiseOffers?.filter(x=>x.checkoutCandidate).length??0}));
JS
echo 'PRODUCT-ONLY PRICES PUBLISHED; FREIGHT QUOTED LIVE AT FUTURE CHECKOUT; NO REAL PAYMENT'
