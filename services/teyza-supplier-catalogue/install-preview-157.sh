#!/usr/bin/env bash
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
[[ $EUID = 0 ]] || exit 1
CODE=/opt/teyza-public-catalogue-151
DATA=/var/lib/teyza-public-catalogue-151
UNIT=teyza-public-catalogue-151.service
DROP=/etc/systemd/system/$UNIT.d/157-preview.conf
GRANT=/etc/teyza-public-preview-157.json
REF=f40170a5c0c3abcec14ab17accbbc401a7d187ef
WORK=$(mktemp -d /root/teyza-preview-157-XXXXXX)
STAGED=0
NEWIMAGES=()
cleanup(){
 rc=$?
 if [[ $rc != 0 && $STAGED = 1 ]]; then
  rm -f "$DROP" "$GRANT" "$CODE/public-preview-157.cjs"
  for img in "${NEWIMAGES[@]}"; do rm -f "$img"; done
  systemctl daemon-reload
  systemctl start "$UNIT" || true
  echo 'Preview installation rolled back.'
 fi
 rm -rf "$WORK"
}
trap cleanup EXIT
test "$(git hash-object "$CODE/public-catalogue-151.cjs")" = 87b95e2fc7ad7465828c0cb2a01c5d029af002b3
test ! -e "$DROP"; test ! -e "$GRANT"; test ! -e "$CODE/public-preview-157.cjs"
test -d "$DATA/images"; test ! -L "$DATA/images"
python3 -c 'from PIL import Image, ImageOps'
for f in public-preview-157.cjs public-preview-157.test.cjs; do
 curl --disable --proto '=https' -fsS --max-time 60 "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue/$f" -o "$WORK/$f"
done
test "$(git hash-object "$WORK/public-preview-157.cjs")" = f021d24c1985df195f94c1bcb38128d15832b347
test "$(git hash-object "$WORK/public-preview-157.test.cjs")" = be3299d4538238ddf8f53ac700885a770fc0d5ef
for f in manager.cjs catalogue.cjs qualification.cjs commercial.cjs; do
 test -f "$CODE/$f"; test ! -L "$CODE/$f"; test "$(stat -c %U "$CODE/$f")" = root
 cp "$CODE/$f" "$WORK/$f"
done
node --test "$WORK/public-preview-157.test.cjs"
node - "$WORK" <<'JS'
const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite');
const work=process.argv[2],M=require(work+'/manager.cjs');
const db=new DatabaseSync('/var/lib/teyza-supplier-manager/catalogue.sqlite',{readOnly:true});
try{
 db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000;');
 const rows=db.prepare("SELECT key,fingerprint,review,data FROM products WHERE provider='cj' AND mode='live'").all();
 const selected=[];
 for(const color of ['Brown','Black','Blue']){
  const matches=rows.map(r=>({...r,p:JSON.parse(r.data)})).filter(r=>r.p.title==="Ladies' Small Square Bag Two-tone Leather Crossbody Bag Large-capacity PU Crossbody Wallet Multi-functional For Women's Bag "+color);
  if(matches.length!==1)throw Error('Expected unique confirmed crossbody variant: '+color);
  const {key,fingerprint,review,p}=matches[0];
  if(!['pending','prepared'].includes(review)||p.stockQuantity<10||!M.isFresh(p.observedAt)||!M.isFresh(p.shipping?.quotedAt)||p.shipping?.maximumDays>21)throw Error('Variant is not currently eligible for preview: '+color);
  selected.push({key,fingerprint,imageUrl:p.imageUrl,color});
 }
 fs.writeFileSync(work+'/selected.json',JSON.stringify(selected),{mode:0o600,flag:'wx'});
 console.log('Three confirmed crossbody variants selected.');
}finally{db.close();}
JS
python3 - "$WORK" <<'PY'
import sys, os, json, io, hashlib, datetime, urllib.request, urllib.parse, warnings
from PIL import Image, ImageOps
from pathlib import Path
work=Path(sys.argv[1])
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs): return None
opener=urllib.request.build_opener(NoRedirect())
Image.MAX_IMAGE_PIXELS=20000000
warnings.simplefilter('error', Image.DecompressionBombWarning)
entries=[]
for item in json.loads((work/'selected.json').read_text()):
 u=urllib.parse.urlsplit(item['imageUrl'])
 host=u.hostname or ''
 if u.scheme!='https' or not (host=='cjdropshipping.com' or host.endswith('.cjdropshipping.com')) or u.port not in (None,443) or u.username or u.password or u.query or u.fragment:
  raise SystemExit('Image is not on an approved CJ HTTPS host.')
 with opener.open(urllib.request.Request(item['imageUrl'],headers={'User-Agent':'Teyza-catalogue-preview/157'}),timeout=25) as r:
  if r.status!=200 or r.geturl()!=item['imageUrl']:raise SystemExit('Unexpected image response')
  raw=r.read(8*1024*1024+1)
 if len(raw)>8*1024*1024:raise SystemExit('Image too large')
 with Image.open(io.BytesIO(raw)) as im:
  if im.format not in ('JPEG','PNG','WEBP'):raise SystemExit('Unexpected image format')
  im=ImageOps.exif_transpose(im).convert('RGB')
  im.thumbnail((1200,1200))
  out=io.BytesIO();im.save(out,format='JPEG',quality=88)
 data=out.getvalue()
 name=hashlib.sha256(data).hexdigest()+'.jpg'
 (work/name).write_bytes(data)
 # Operator expressly confirmed CJ listing/photo permission in this conversation.
 ev='Teyza operator confirmation 2026-12-22: CJ listing and photo permission for browse-only launch'
 entries.append(dict(key=item['key'],fingerprint=item['fingerprint'],imageFile=name,listingEvidence=ev,imageRightsEvidence=ev,expiresAt=(datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(days=7)).isoformat()))
 print('Validated authorised image:',item['color'])
(work/'grant.json').write_text(json.dumps(dict(schema=1,enabled=True,entries=entries)))
PY
STAGED=1
for img in "$WORK"/*.jpg; do
 dest="$DATA/images/$(basename "$img")"
 if [[ -e "$dest" ]]; then
  test ! -L "$dest"; cmp "$img" "$dest"
 else
  install -o root -g root -m 0644 "$img" "$dest"
  NEWIMAGES+=("$dest")
 fi
done
install -o root -g root -m 0644 "$WORK/public-preview-157.cjs" "$CODE/public-preview-157.cjs"
install -o root -g root -m 0600 "$WORK/grant.json" "$GRANT"
install -d -m 0755 "$(dirname "$DROP")"
printf '[Service]\nExecStart=\nExecStart=/usr/bin/node /opt/teyza-public-catalogue-151/public-preview-157.cjs\n' > "$DROP"
chmod 0644 "$DROP"
systemctl daemon-reload
systemctl start "$UNIT"
curl --disable --proto '=https' -fsS --max-time 25 'https://teyza.co.za/api/supplier-catalogue-v1.json' -o "$WORK/live.json"
node - "$WORK/live.json" <<'JS'
const j=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
if(j.orderable!==false||j.previewPublicationAllowed!==true||j.previews?.length!==3||j.previews.some(p=>p.orderable!==false||p.published!==true||p.priceCents!==undefined))throw Error('Live browse-only feed not verified');
console.log(JSON.stringify({previewProducts:j.previews.map(p=>p.title),orderable:j.orderable,pricedOffers:j.entries.length},null,2));
JS
echo BROWSE_ONLY_PREVIEW_157_LIVE
