#!/usr/bin/env bash
# Explicit browse-only estimate publication. Never modifies orders, payments,
# membership, existing commercial priced grants or the stock freshness gate.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
[[ "$EUID" = 0 && "$#" = 2 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"; REPORT="$2"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
CODE=/opt/teyza-public-catalogue-151
DATA=/var/lib/teyza-public-catalogue-151
SERVICE=teyza-public-catalogue-151.service
G=/etc/teyza-public-preview-157.json
E=/etc/teyza-public-estimates-160.json
DROP=/etc/systemd/system/$SERVICE.d/160-estimates.conf
WORK=$(mktemp -d /root/teyza-estimates-160-XXXXXX)
MODIFIED=0; NEWIMAGES=()
cleanup(){
 rc=$?
 if [[ "$rc" != 0 && "$MODIFIED" = 1 ]]; then
  install -o root -g root -m 0600 "$WORK/old-preview.json" "$G.rollback-160"; mv -f "$G.rollback-160" "$G"
  if test -e "$WORK/old-estimate.json"; then install -o root -g root -m 0600 "$WORK/old-estimate.json" "$E.rollback-160"; mv -f "$E.rollback-160" "$E"; else rm -f "$E"; fi
  if test -e "$WORK/old-drop.conf"; then install -o root -g root -m 0644 "$WORK/old-drop.conf" "$DROP"; else rm -f "$DROP"; fi
  for img in "${NEWIMAGES[@]}"; do rm -f -- "$img"; done
  systemctl daemon-reload; systemctl start "$SERVICE" || true
  echo 'Indicative catalogue rollback completed.' >&2
 fi
 rm -rf -- "$WORK"
}
trap cleanup EXIT
test -f "$G"; test ! -L "$G"
test -d "$DATA/images"; test ! -L "$DATA/images"
test "$(git hash-object "$CODE/public-preview-157.cjs")" = f021d24c1985df195f94c1bcb38128d15832b347
test -f "$CODE/manager.cjs"; test ! -L "$CODE/manager.cjs"
python3 -c 'from PIL import Image, ImageOps'
mkdir -p "$WORK/code/commerce-159" "$WORK/code/commerce-160"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 60 "$BASE/$1" -o "$WORK/code/$1"
 test "$(git hash-object "$WORK/code/$1")" = "$2"
}
fetch commerce-159/pricing.cjs 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
fetch commerce-160/prepare-estimate-grants.py d1fe7189493797635063c9db8ab68255ba407e3f
fetch commerce-160/indicative-estimates.cjs b749887f5edd516366d5b25d2cd526aa05b9b4ad
fetch commerce-160/indicative-estimates.test.cjs a94e8a8f514c88682079cafe90364318e77df771
fetch commerce-160/estimate-projector-160.cjs b936c96ffc33a81ba078736e6e8edcdb4b2d1789
node --test "$WORK/code/commerce-160/indicative-estimates.test.cjs"
node --check "$WORK/code/commerce-160/estimate-projector-160.cjs"
INITIAL_GRANT=$(git hash-object "$G")
python3 -I "$WORK/code/commerce-160/prepare-estimate-grants.py" "$REPORT" "$WORK"
test "$(git hash-object "$G")" = "$INITIAL_GRANT"
cp -p "$G" "$WORK/old-preview.json"
if [[ -e "$E" ]]; then test ! -L "$E"; cp -p "$E" "$WORK/old-estimate.json"; fi
if [[ -e "$DROP" ]]; then test ! -L "$DROP"; cp -p "$DROP" "$WORK/old-drop.conf"; fi
for dir in commerce-159 commerce-160; do
 test ! -L "$CODE/$dir"; install -d -o root -g root -m 0755 "$CODE/$dir"
done
for file in commerce-159/pricing.cjs commerce-160/indicative-estimates.cjs commerce-160/estimate-projector-160.cjs; do
 dest="$CODE/$file"
 if [[ -e "$dest" ]]; then test ! -L "$dest"; cmp "$WORK/code/$file" "$dest"; else install -o root -g root -m 0644 "$WORK/code/$file" "$dest"; fi
done
MODIFIED=1
shopt -s nullglob
for img in "$WORK"/images/*.jpg; do
 dest="$DATA/images/$(basename "$img")"
 if [[ -e "$dest" ]]; then test ! -L "$dest"; cmp "$img" "$dest"; else install -o root -g root -m 0644 "$img" "$dest"; NEWIMAGES+=("$dest"); fi
done
install -o root -g root -m 0600 "$WORK/preview.json" "$G.new-160"; mv -f "$G.new-160" "$G"
install -o root -g root -m 0600 "$WORK/estimate.json" "$E.new-160"; mv -f "$E.new-160" "$E"
install -d -o root -g root -m 0755 "$(dirname "$DROP")"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/node /opt/teyza-public-catalogue-151/commerce-160/estimate-projector-160.cjs\n' > "$WORK/drop.conf"
install -o root -g root -m 0644 "$WORK/drop.conf" "$DROP"
systemctl daemon-reload; systemctl start "$SERVICE"
curl --disable --proto '=https' -fsS --max-time 20 'https://teyza.co.za/api/supplier-catalogue-v1.json' -o "$WORK/live.json"
node - "$WORK/live.json" "$WORK/estimate.json" <<'JS'
const fs=require('fs'),live=JSON.parse(fs.readFileSync(process.argv[2])),expected=JSON.parse(fs.readFileSync(process.argv[3]));
const got=live.indicativeOffers;
if(live.orderable!==false||!Array.isArray(got)||got.length!==expected.entries.length||!expected.entries.every(e=>got.some(x=>x.id===e.key&&x.parentGroup===e.parentGroup&&x.importPending===true&&x.orderable===false&&x.priceScope==='excludes_import_costs')))throw Error('Indicative feed not verified');
console.log(JSON.stringify({indicativePricedVariants:got.length,distinctParents:new Set(got.map(x=>x.parentGroup)).size,previewVariants:live.previews?.length||0,importConfirmed:false,checkoutEnabled:false}));
JS
echo 'INDICATIVE SUPPLIER PRICES PUBLISHED; NO CHECKOUT ENABLED'
