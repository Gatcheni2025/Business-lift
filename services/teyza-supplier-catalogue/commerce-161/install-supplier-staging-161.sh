#!/usr/bin/env bash
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ $EUID = 0 && $# = 3 && "$1" =~ ^[a-f0-9]{40}$ ]]
REF="$1"
PAYSTACK_RECEIPT="$2"
CJ_RECEIPT="$3"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
COMMERCE=teyza-commerce.service
HTTP=teyza-supplier-http-161.service
BROKER=teyza-cj-quote-161.service
CODE=/opt/teyza-supplier-checkout-161
ENVFILE=/etc/teyza-supplier-http-161.env
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
OSUSER=teyza_supplier_http
QUOTE_GROUP=teyza-supplier-quote
WORK=$(mktemp -d /root/teyza-supplier-stage-161-XXXXXX)
CREATED_ROLE=0
CREATED_USER=0
CREATED_GROUP=0
STAGED=0
SITE_CHANGED=0
cleanup(){
 rc=$?
 if [[ $rc != 0 ]]; then
  if [[ $SITE_CHANGED = 1 ]]; then
   cp --preserve=all "$WORK/site.original" "$SITE"
   nginx -t && systemctl reload nginx || true
  fi
  if [[ $STAGED = 1 ]]; then
   journalctl -u "$HTTP" -u "$BROKER" --since "5 minutes ago" --no-pager -n 18 || true
   systemctl disable --now "$HTTP" "$BROKER" >/dev/null 2>&1 || true
   rm -f "/etc/systemd/system/$HTTP" "/etc/systemd/system/$BROKER" "$ENVFILE"
   rm -rf -- "$CODE"
   systemctl daemon-reload
  fi
  if [[ $CREATED_ROLE = 1 ]]; then runuser -u postgres -- psql -Xq -d teyza_staff -v ON_ERROR_STOP=1 -c 'REVOKE CONNECT ON DATABASE teyza_staff FROM teyza_supplier_http; DROP ROLE IF EXISTS teyza_supplier_http' || true; fi
  if [[ $CREATED_USER = 1 ]]; then userdel "$OSUSER" || true; fi
  if [[ $CREATED_GROUP = 1 ]]; then groupdel "$QUOTE_GROUP" || true; fi
  echo 'Supplier staging stopped; live flags unchanged. Existing commerce retained. Additive supplier-only schema retained if applied.'
 fi
 echo "Private staging backup: $WORK"
}
trap cleanup EXIT
systemctl is-active --quiet "$COMMERCE"
PID=$(systemctl show "$COMMERCE" -p MainPID --value)
test "$PID" -gt 1
test "$(systemctl show "$COMMERCE" -p User --value)" = teyza_commerce_api
test -x "$NODE"
test "$(git hash-object /opt/teyza-approved-location/approved-location-entry.cjs)" = c29f5d954c9f571bf4f20a16d6b84ddf9899f383
test -f "$SITE"; test "$(stat -c %U "$SITE")" = root
test -f /opt/teyza-registration-payment/private/paystack-test-secret
test ! -L /opt/teyza-registration-payment/private/paystack-test-secret
test "$(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-test-secret)" = 0:600
for p in "$CODE" "$ENVFILE" "/etc/systemd/system/$HTTP" "/etc/systemd/system/$BROKER" /run/teyza-cj-quote; do test ! -e "$p"; test ! -L "$p"; done
if getent passwd "$OSUSER" >/dev/null; then echo "Supplier HTTP user already exists"; exit 1; fi
if getent group "$QUOTE_GROUP" >/dev/null; then echo "Supplier quote group already exists"; exit 1; fi
getent passwd teyza-cj-pilot >/dev/null
if ss -ltnH 'sport = :18799' | grep -q .; then echo 'Port 18799 already occupied'; exit 1; fi
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
nginx -t
pg(){ runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 "$@"; }
test "$(pg -c "SELECT count(*) FROM pg_roles WHERE rolname='teyza_supplier_http'")" = 0
existing=$(pg -c "SELECT to_regclass('teyza_supplier_commerce.settings') IS NOT NULL")
if [[ "$existing" = t ]]; then
 test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
 runuser -u postgres -- pg_dump --schema=teyza_supplier_commerce --no-owner --no-acl teyza_staff > "$WORK/supplier-schema-backup.sql"
fi
# Read only the root-owned evidence from the two successful previous tests.
# This is not a live admission receipt or proof of paid real fulfilment.
python3 -I - "$PAYSTACK_RECEIPT" "$CJ_RECEIPT" "$WORK/provider-test-evidence.json" <<'PYRECEIPT'
import json,os,pathlib,re,stat,sys
def records(name,pattern):
 p=pathlib.Path(name); assert re.fullmatch(pattern,name)
 fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
 with os.fdopen(fd) as f:
  st=os.fstat(f.fileno());assert stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_mode&0o077==0 and st.st_size<65536
  return [json.loads(x) for x in f if x.startswith('{')]
ps=records(sys.argv[1],r'/root/teyza-cj-sandbox-evidence-[A-Za-z0-9]{6}/paystack-prior\.jsonl')
cj=records(sys.argv[2],r'/root/teyza-cj-sandbox-evidence-[A-Za-z0-9]{6}/reconcile-[A-Za-z0-9]{6}\.jsonl')
assert len(ps)==1 and ps[0]['paystackTestProviderVerified'] is True and ps[0]['mode']=='test' and ps[0]['amountCents']==2000 and ps[0]['currency']=='ZAR' and ps[0]['status']=='success' and ps[0]['customerCharged'] is False
r=cj[-1];assert all(r[k] is True for k in ['cjSandboxAccepted','sandboxConfirmed','simulatedPayment','simulatedTracking','simulatedDelivery']) and r['mode']=='test' and r['actualSupplierPaid'] is False and r['actualFulfilled'] is False
with open(sys.argv[3],'x') as out:json.dump({'schema':1,'paystackProviderVerified':True,'testDatabaseReceiptNotProvided':True,'cjSandboxVerified':True,'paidLiveTestVerified':False,'customerCheckoutEnabled':False,'paystackTestReference':ps[0]['reference'],'cjSandboxOrder':r['providerOrderId']},out)
print('Previous Paystack TEST and CJ SANDBOX provider receipts verified; neither test repeated.')
PYRECEIPT
mkdir -m 0700 "$WORK/commerce-159" "$WORK/commerce-160" "$WORK/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$WORK/$1"
 test "$(git hash-object "$WORK/$1")" = "$2"
}
fetch catalogue.cjs 0bf83bb90b9949b8b5add23fb0703d9467cda6c5
fetch commerce-159/schema.sql 71573c41536188eb2b1d5151bd68893bdb1dd467
fetch commerce-159/role.sql 56649f6e02b2bab70620b735cfdc0b91716bd313
fetch commerce-159/save-quote.sql ecda576164ec0352afe92e838e50087bf52bccf7
fetch commerce-159/pricing.cjs 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
fetch commerce-159/delivery.cjs 0aca64bd56a1e43fde41c1c44bb74befd20c5c96
fetch commerce-159/checkout-quote.cjs e23737711bdb1dac3ad0336e4328025a6c7db5a6
fetch commerce-159/commercial-shortlist.cjs 30d3e061e1b727dd88c8ed40854dcb374808ac54
fetch commerce-159/paystack-supplier-159.cjs dcaac609f0a5990b920469a7dbb7759d1a7293cd
fetch commerce-160/cart-order.sql 7ddd90879a606d5dd72e5bec1fb1f3cfa46f39de
fetch commerce-160/cart-quote.cjs 8d891e095f00eb593749ea16471565c27062a4e1
fetch commerce-160/cart-quote.test.cjs 8ba712e2a9415c50fa6396ba213ab2757bff5bd9
fetch commerce-160/pg-ledger.cjs 48d3d72f7727529b2a95902c807d9d3948bb9625
fetch commerce-160/commercial-projection.cjs 2b8170cd22d2037d2ee43407604152df6607bf38
fetch commerce-160/cj-address-quote.cjs b47ca741d2a63264eabc10173cb90a0bbbdd2ca7
fetch commerce-160/runtime.cjs 3a482288ac5fdda8f879cd6bee6c0db68e1fae65
fetch commerce-160/supplier-http.cjs 7f3f67c67e774822058999ee4ba78e37b3c09429
fetch commerce-160/supplier-http.test.cjs 45808baabf517cd05eac628d20652f5633519538
fetch commerce-161/fulfilment-journal.sql 600953637d843e7cf5fe0986e9e0b5132ba33ea6
fetch commerce-161/cj-quote-broker.cjs 940cf4b5bd637d5cecd6ad00bf519abdd71b2a08
fetch commerce-161/supplier-sidecar-161.cjs 9efba981587861f9a342299f6c8183d64bf256e4
fetch commerce-161/supplier-sidecar-161.test.cjs 5f5a6ec3cd8e81c7e7acc8311e33ea178144e222
"$NODE" --test "$WORK/commerce-160/cart-quote.test.cjs" "$WORK/commerce-160/supplier-http.test.cjs" "$WORK/commerce-161/supplier-sidecar-161.test.cjs"
cp --preserve=all "$SITE" "$WORK/site.original"
python3 - "$WORK" <<'PY'
from pathlib import Path
import re,sys
w=Path(sys.argv[1]);site=(w/'site.original').read_bytes()
m=list(re.finditer(rb'(?m)^([ \t]*)location = /api/commerce/v1/catalogue[ \t]*\{',site))
routes=['supplier-checkout','supplier-return','supplier-webhook']
assert len(m)==1 and not any(('/api/commerce/v1/'+r).encode() in site for r in routes),'Unexpected Nginx source'
m=m[0];blocks=[]
for route,methods,size in [('supplier-checkout','GET POST','32k'),('supplier-return','GET','1k'),('supplier-webhook','POST','1m')]:
 b=f"""location = /api/commerce/v1/{route} {{
    client_max_body_size {size};
    limit_except {methods} {{ deny all; }}
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization $http_authorization;
    proxy_connect_timeout 5s;
    proxy_read_timeout 60s;
    proxy_send_timeout 60s;
    proxy_cache off;
    proxy_pass http://127.0.0.1:18799;
}}
"""
 blocks.append(b.encode())
insert=b''.join(m.group(1)+line+b'\n' for line in b''.join(blocks).splitlines())
(w/'site.new').write_bytes(site[:m.start()]+insert+site[m.start():])
PY
# Existing supplier schema only; no change to merchant, registration or membership.
for f in commerce-159/schema.sql commerce-159/role.sql commerce-159/save-quote.sql commerce-160/cart-order.sql commerce-161/fulfilment-journal.sql; do
 pg < "$WORK/$f"
done
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
groupadd --system "$QUOTE_GROUP"
CREATED_GROUP=1
useradd --system --no-create-home --shell /usr/sbin/nologin --gid "$QUOTE_GROUP" "$OSUSER"
CREATED_USER=1
pg <<'SQL'
BEGIN;
CREATE ROLE teyza_supplier_http LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT teyza_supplier_checkout_api TO teyza_supplier_http;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_supplier_http;
COMMIT;
SQL
CREATED_ROLE=1
# Existing peer authentication only; do not edit PostgreSQL authentication.
test "$(runuser -u "$OSUSER" -- psql -XAt -h /var/run/postgresql -U "$OSUSER" -d teyza_staff -v ON_ERROR_STOP=1 -c "SELECT current_user='teyza_supplier_http' AND pg_has_role(current_user,'teyza_supplier_checkout_api','USAGE')")" = t
STAGED=1
install -d -o root -g root -m 0755 "$CODE" "$CODE/commerce-159" "$CODE/commerce-160" "$CODE/commerce-161"
install -o root -g root -m 0644 "$WORK/catalogue.cjs" "$CODE/"
for d in commerce-159 commerce-160 commerce-161; do
 install -o root -g root -m 0644 "$WORK/$d/"*.cjs "$CODE/$d/"
done
# Copy only existing public Firebase identity configuration and module search path.
python3 - "$PID" "$ENVFILE" <<'PY'
import os,re,sys
from pathlib import Path
pid,dest=sys.argv[1:]
env=dict(x.split(b'=',1) for x in Path('/proc/'+pid+'/environ').read_bytes().split(b'\0') if b'=' in x)
key=env.get(b'TEYZA_FIREBASE_WEB_API_KEY',b'')
assert re.fullmatch(rb'[A-Za-z0-9_-]{20,200}',key),'Existing identity configuration unavailable'
lines=[b'TEYZA_FIREBASE_WEB_API_KEY='+key]
nodepath=env.get(b'NODE_PATH',b'')
if nodepath:
 assert all(re.fullmatch(rb'/(?:opt|usr|var)/[A-Za-z0-9_./-]+',p) and b'..' not in p.split(b'/') for p in nodepath.split(b':')),'Unexpected module path'
 lines.append(b'NODE_PATH='+nodepath)
fd=os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'wb') as f:f.write(b'\n'.join(lines)+b'\n')
PY
cat > "/etc/systemd/system/$BROKER" <<'UNIT'
[Unit]
Description=Teyza CJ read-only quotation broker 161
After=network.target

[Service]
Type=simple
User=teyza-cj-pilot
Group=teyza-supplier-quote
RuntimeDirectory=teyza-cj-quote
RuntimeDirectoryMode=0750
WorkingDirectory=/opt/teyza-supplier-checkout-161
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-supplier-checkout-161/commerce-161/cj-quote-broker.cjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/teyza-cj-pilot-144/staging
PrivateTmp=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
cat > "/etc/systemd/system/$HTTP" <<'UNIT'
[Unit]
Description=Teyza isolated supplier checkout 161 STAGING ONLY
After=network.target postgresql.service teyza-cj-quote-161.service
Wants=teyza-cj-quote-161.service

[Service]
Type=simple
User=teyza_supplier_http
Group=teyza-supplier-quote
WorkingDirectory=/opt/teyza-supplier-checkout-161
EnvironmentFile=/etc/teyza-supplier-http-161.env
ExecStartPre=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-supplier-checkout-161/commerce-161/supplier-sidecar-161.cjs check-role
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-supplier-checkout-161/commerce-161/supplier-sidecar-161.cjs
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
[Install]
WantedBy=multi-user.target
UNIT
chmod 0644 "/etc/systemd/system/$HTTP" "/etc/systemd/system/$BROKER"
systemctl daemon-reload
systemctl reset-failed "$HTTP" "$BROKER" || true
echo "Starting read-only broker and credential-free staging sidecar."
systemctl start "$BROKER"
systemctl start "$HTTP"
check_health(){
 local base="$1"
 curl --disable -fsS --max-time 15 "$base/api/commerce/v1/supplier-checkout" -o "$WORK/health.json"
 "$NODE" - "$WORK/health.json" <<'JS'
const j=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
if(j.ok!==true||j.schema!==1||j.checkoutEnabled!==false)process.exit(1);
console.log(JSON.stringify(j));
JS
 test "$(curl --disable -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"action":"quote","data":{}}' "$base/api/commerce/v1/supplier-checkout")" = 401
 test "$(curl --disable -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' "$base/api/commerce/v1/supplier-webhook")" = 401
 curl --disable -fsS --max-time 15 "$base/api/commerce/v1/supplier-return?reference=fixture-not-payment" -o "$WORK/return.html"
 grep -q 'does not confirm payment' "$WORK/return.html"
 if grep -q 'fixture-not-payment' "$WORK/return.html"; then echo 'Unexpected return reflection'; exit 1; fi
}
for i in $(seq 1 15); do
 if curl --disable -fsS --max-time 3 http://127.0.0.1:18799/api/commerce/v1/supplier-checkout -o /dev/null 2>/dev/null; then break; fi
 sleep 1
done
systemctl is-active --quiet "$BROKER"
systemctl is-active --quiet "$HTTP"
test -S /run/teyza-cj-quote/quote.sock
test "$(stat -c '%a' /run/teyza-cj-quote/quote.sock)" = 660
check_health http://127.0.0.1:18799
test "$(curl --disable -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:18799/api/commerce/v1/payment)" = 404
cmp "$SITE" "$WORK/site.original"
SITE_CHANGED=1
cp --preserve=all "$SITE" "$SITE.161-stage.tmp"
cat "$WORK/site.new" > "$SITE.161-stage.tmp"
mv -f "$SITE.161-stage.tmp" "$SITE"
nginx -t
systemctl reload nginx
check_health https://teyza.co.za
curl --disable -fsS --max-time 15 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
test "$(systemctl show "$COMMERCE" -p MainPID --value)" = "$PID"
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
systemctl enable "$BROKER" "$HTTP"
echo 'SUPPLIER STAGING READY; VERIFIED RETURN ROUTE; LIVE CHECKOUT DISABLED; NO REAL PAYMENT OR SUPPLIER ORDER'
