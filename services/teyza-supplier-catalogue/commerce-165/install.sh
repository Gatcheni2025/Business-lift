#!/usr/bin/env bash
# Operator approved customer Paystack checkout with MANUAL Teyza fulfilment.
# Never enable automatic supplier orders, balance debits or legacy payment flags.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
REF=56dbb16cc42a5b7585530c68a45049daf4424963
[[ $EUID = 0 && $# = 0 ]] || exit 1
cd /
unset NODE_OPTIONS NODE_PATH
exec 9>/run/teyza-domestic-install.lock
flock -n 9 || { echo "A Teyza installer is already running. Finish that terminal first."; exit 1; }
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
CODE=/opt/teyza-supplier-checkout-161
NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
HTTP=teyza-supplier-http-161.service
QUEUE=teyza-supplier-queue-161.service
COMMERCE=teyza-commerce.service
QUSER=teyza_supplier_queue_http
KEY=/etc/teyza-supplier-queue-161.key
HT=/etc/nginx/teyza-supplier-queue-161.htpasswd
INCLUDE=/etc/nginx/teyza-supplier-queue-161-token.conf
MAIN_SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
W=$(mktemp -d /root/teyza-manual-checkout-161-XXXXXX)
MODIFIED=0; QROLE=0; QOS=0; SITE_MODIFIED=0; TERMS_MODIFIED=0; FLAGS_ACTIVATED=0
pg(){ runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 "$@"; }
NEW=/opt/teyza-domestic-165
GG=teyza-gadgetgyz-163.service
DROP=/etc/systemd/system/$GG.d/165-stock.conf
STOCK=/var/lib/teyza-gadgetgyz-163/checkout
TCG=/etc/teyza-carriers/courier-guy-live-key
PACK=/etc/teyza-carriers/gadgetgyz-parcels.json
STAGED=0; MIGRATED=0
cleanup(){
 rc=$?
 unset QUEUE_PASSWORD REPEAT_PASSWORD
 echo "Private deployment record: $W"
 if [[ $rc != 0 ]]; then
  set +e
  if [[ $FLAGS_ACTIVATED = 1 ]]; then
   pg -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false,manual_fulfilment_enabled=false,fulfilment_enabled=false WHERE id=1' && echo 'New payments paused; verification and the order desk retained.' || echo 'URGENT: could not verify payment pause. Check supplier settings immediately.'
   return
  fi
  if [[ $SITE_MODIFIED = 1 ]]; then
   cp --preserve=all "$W/admin.original" "$(cat "$W/admin-path")"
   nginx -t && systemctl reload nginx
  fi
  if [[ $MODIFIED = 1 ]]; then
   systemctl disable --now "$QUEUE"
   systemctl stop "$HTTP"
   cp -p "$W/http.original" "/etc/systemd/system/$HTTP"
   rm -f "/etc/systemd/system/$QUEUE" "$KEY" "$HT" "$INCLUDE"
  fi
  if [[ $QROLE = 1 ]]; then pg -c 'REVOKE CONNECT ON DATABASE teyza_staff FROM teyza_supplier_queue_http; DROP ROLE IF EXISTS teyza_supplier_queue_http'; fi
  if [[ $QOS = 1 ]]; then userdel "$QUSER"; fi
  if [[ $MIGRATED = 1 ]]; then pg -1 < "$W/prior-functions.sql"; fi
  if [[ $STAGED = 1 ]]; then
   rm -f "$DROP"
   mv "$NEW" "$W/staged-code"
   if [[ -d "$STOCK" ]]; then mv "$STOCK" "$W/staged-stock"; fi
  fi
  systemctl daemon-reload
  if [[ $MODIFIED = 1 ]]; then systemctl start "$HTTP"; fi
  echo 'Activation stopped before live payments.'
 fi
}
trap cleanup EXIT
trap 'echo "Check failed on line $LINENO" >&2' ERR
systemctl is-active --quiet "$HTTP"
systemctl is-active --quiet "$COMMERCE"
systemctl is-active --quiet teyza-gadgetgyz-163.timer
test "$(systemctl show "$GG" -p User --value)" = teyza-cj-pilot
test -d /var/lib/teyza-gadgetgyz-163
test "$(stat -c '%u' /var/lib/teyza-gadgetgyz-163)" = 0
test ! -L /var/lib/teyza-gadgetgyz-163
PID=$(systemctl show "$COMMERCE" -p MainPID --value);test "$PID" -gt 1
test "$(systemctl show "$HTTP" -p User --value)" = teyza_supplier_http
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
# Same validated module search path as the working staging HTTP service.
# Never import identity configuration or payment credentials into the desk.
DESK_MODULES=$(python3 -I - <<'PYTHON'
from pathlib import Path
import re
p=Path('/etc/teyza-supplier-http-161.env')
assert p.is_file() and not p.is_symlink() and p.stat().st_uid==0
lines=[s.split('=',1)[1] for s in p.read_text().splitlines() if s.startswith('NODE_PATH=')]
assert len(lines)<=1
if lines:
 assert all(re.fullmatch(r'/(?:opt|usr|var)/[A-Za-z0-9_./-]+',part) and '..' not in part.split('/') for part in lines[0].split(':')),'Unexpected module path'
 print(lines[0])
PYTHON
)
test -x "$NODE"; test -f "$CODE/commerce-161/supplier-sidecar-161.cjs"
test "$(git hash-object "$CODE/commerce-161/supplier-sidecar-161.cjs")" = 9efba981587861f9a342299f6c8183d64bf256e4
test "$(git hash-object "$CODE/commerce-160/supplier-http.cjs")" = 7f3f67c67e774822058999ee4ba78e37b3c09429
for p in "$NEW" "$DROP" "$STOCK" "$KEY" "$HT" "$INCLUDE" "/etc/systemd/system/$QUEUE"; do test ! -e "$p"; test ! -L "$p"; done
if getent passwd "$QUSER" >/dev/null || getent group "$QUSER" >/dev/null; then echo 'Queue user already exists'; exit 1; fi
test "$(pg -c "SELECT count(*) FROM pg_roles WHERE rolname='teyza_supplier_queue_http'")" = 0
if ss -ltnH 'sport = :18800' | grep -q .; then echo 'Queue listener port occupied'; exit 1; fi
test -f /opt/teyza-registration-payment/private/paystack-secret
test ! -L /opt/teyza-registration-payment/private/paystack-secret
test "$(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-secret)" = 0:600
nginx -t
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null

test "$(pg -c "SELECT NOT EXISTS (SELECT 1 FROM teyza_supplier_commerce.payments WHERE environment='live')")" = t
# Only upgrade a currently dormant supplier environment.
pg -c "SELECT pg_get_functiondef(p.oid)||';' FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_supplier_commerce' AND p.proname IN ('save_cart_quote','claim_order_payment','record_verified_payment')" > "$W/prior-functions.sql"
test "$(grep -c '^CREATE OR REPLACE FUNCTION' "$W/prior-functions.sql")" = 3
mkdir -p "$W/code/teyza-supplier-catalogue/"{commerce-159,commerce-160,commerce-165} "$W/code/teyza-vps-registration/commerce"
fetch(){
 local target="$W/code/$1"
 curl --disable --proto '=https' --retry 2 -fsS --max-time 45 "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/$1" -o "$target"
 test "$(git hash-object "$target")" = "$2"
}
fetch teyza-supplier-catalogue/catalogue.cjs 0bf83bb90b9949b8b5add23fb0703d9467cda6c5
fetch teyza-supplier-catalogue/commerce-159/pricing.cjs 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
fetch teyza-supplier-catalogue/commerce-159/delivery.cjs 0aca64bd56a1e43fde41c1c44bb74befd20c5c96
fetch teyza-supplier-catalogue/commerce-159/checkout-quote.cjs e23737711bdb1dac3ad0336e4328025a6c7db5a6
fetch teyza-supplier-catalogue/commerce-159/paystack-supplier-159.cjs 51ae1db228ce41d270b53fdede56601acfe649d4
fetch teyza-supplier-catalogue/commerce-160/cart-quote.cjs c4a52dc63103bccc5bca3997289b1e035e6e0f8e
fetch teyza-supplier-catalogue/commerce-160/supplier-http.cjs e2f7a0c485bccd8a79107069882a3cb11c8b7b50
fetch teyza-supplier-catalogue/commerce-160/pg-ledger.cjs 48d3d72f7727529b2a95902c807d9d3948bb9625
fetch teyza-supplier-catalogue/commerce-165/manual.sql 558e94c6b55103cdf00c8513044231aaa4b118be
fetch teyza-supplier-catalogue/commerce-165/domestic.cjs 68842f848f6d0b6dd7b11e26228d2a97839fd0db
fetch teyza-supplier-catalogue/commerce-165/domestic.test.cjs c510dcc87b12b90794e5368534195bfa9c099960
fetch teyza-supplier-catalogue/commerce-165/manual-queue-server.cjs 6395bcb4d6389d75b3f394e668f3fa338cfb4059
fetch teyza-supplier-catalogue/commerce-165/manual-queue-server.test.cjs 5f8f66d62696a7c1fcbcec4ba7043e2021456454
fetch teyza-supplier-catalogue/commerce-165/rates.cjs 8fd7d49f3e415ef03246113a638d18cfefed39ed
fetch teyza-supplier-catalogue/commerce-165/server.cjs 48fb6af6d47c716131c0ff9eb59bf58301feb19f
fetch teyza-vps-registration/commerce/courier-guy-quote-service.cjs ad502994406c4deaa9a30d1bb28ad2ee739066a7

C="$W/code/teyza-supplier-catalogue/commerce-165"
"$NODE" --check "$C/server.cjs"
"$NODE" --test "$C/"*.test.cjs
# Test only the rate endpoint on a public example route. No order or collection.
if [[ -f "$TCG" && ! -L "$TCG" && "$(stat -c '%u:%a' "$TCG")" = 0:600 ]]; then
 "$NODE" - "$W/code/teyza-vps-registration/commerce/courier-guy-quote-service.cjs" "$TCG" <<'JS'
const {createCourierGuyQuoteService}=require(process.argv[2]);
const addr=(street_address,local_area,city,zone,code)=>({street_address,local_area,city,zone,code,country:'ZA',type:'business'});
(async()=>{
 const secret=require('node:fs').readFileSync(process.argv[3],'utf8').trim();
 const courier=createCourierGuyQuoteService({secret,db:{query(){throw Error()}}});
 const response=await courier.liveRates({
  collection_address:addr('1 Palm Boulevard','Umhlanga Ridge','Umhlanga','KwaZulu-Natal','4319'),
  delivery_address:addr('83 Rivonia Road','Sandhurst','Sandton','Gauteng','2196'),
  parcels:[{submitted_length_cm:30,submitted_width_cm:20,submitted_height_cm:15,submitted_weight_kg:2}]
 });
 console.log('Courier Guy live rates OK. Example route only. ECO available:',response.rates.some(r=>r.serviceCode==='ECO'));
})().catch(()=>console.log('Courier Guy live rate check unsuccessful. Staff quotes available.'));
JS
else
 echo 'Courier Guy rate check skipped. Protected live credential not found or permissions differ.'
fi
python3 -I - <<'PY'
import csv,pathlib
p=pathlib.Path('/var/lib/teyza-gadgetgyz-163/private/current.csv')
if p.is_file() and not p.is_symlink():
 with p.open(encoding='utf-8-sig') as f:
  fields=next(csv.reader(f),[])
  print('Parcel fields:',[x for x in fields if any(k in x.lower() for k in ['weight','length','height','width','dimension','warehouse','dispatch','shipping'])])
PY
echo 'GadgetGyz manual fulfilment. Delivery is quoted per basket. No supplier debits or automatic orders.'
echo 'Keep this new private order desk password in your password manager.'
# Keep private credentials and staff permissions separate from public checkout.
read -r -s -p 'Choose a password for admin supplier order desk (at least 12 characters): ' QUEUE_PASSWORD </dev/tty; echo
read -r -s -p 'Repeat the order desk password: ' REPEAT_PASSWORD </dev/tty; echo
[[ ${#QUEUE_PASSWORD} -ge 12 && ${#QUEUE_PASSWORD} -le 120 && "$QUEUE_PASSWORD" = "$REPEAT_PASSWORD" ]]
unset REPEAT_PASSWORD
NGUSER=$(ps -eo user,comm | awk '$2=="nginx" && $1!="root"{print $1}' | sort -u)
[[ "$NGUSER" =~ ^[a-zA-Z0-9_-]+$ ]]
NGGROUP=$(id -gn "$NGUSER")
printf '%s\n' "$QUEUE_PASSWORD" | openssl passwd -6 -stdin | sed 's/^/supplier-operator:/' > "$W/htpasswd"
openssl rand -hex 32 > "$W/queue-key"
{ printf 'proxy_set_header X-Teyza-Queue-Key '; tr -d '\n' < "$W/queue-key"; printf ';\n'; } > "$W/token.conf"
# Identify the existing admin HTTPS server, without replacing existing routes.
python3 -I - "$W" "$MAIN_SITE" <<'PY'
import pathlib,re,sys
w=pathlib.Path(sys.argv[1]);main=pathlib.Path(sys.argv[2])
found=[]
for f in pathlib.Path('/etc/nginx/sites-enabled').iterdir():
 if not (f.is_symlink() or f.is_file()):continue
 p=f.resolve();s=p.read_text()
 starts=list(re.finditer(r'(?m)^\s*server\s*\{',s))
 for i,m in enumerate(starts):
  block=s[m.start():starts[i+1].start() if i+1<len(starts) else len(s)]
  names=list(re.finditer(r'(?m)^([ \t]*)server_name\s+(?:[^;\n]+\s+)?admin\.teyza\.co\.za(?:\s+[^;\n]+)?\s*;[^\n]*\n',block))
  if len(names)==1 and re.search(r'(?m)^\s*listen\s+(?:[^\s;]+:)?443\b',block):
   found.append((p,s,m.start()+names[0].end(),names[0].group(1)))
assert len(found)==1,'Could not uniquely identify existing Admin HTTPS server'
p,s,offset,indent=found[0]
assert '/admin/supplier-orders' not in s and p.is_file() and p.stat().st_uid==0,'Unexpected Admin route already installed'
route="""location = /admin/supplier-orders {
    satisfy all;
    auth_basic "Teyza supplier order desk";
    auth_basic_user_file /etc/nginx/teyza-supplier-queue-161.htpasswd;
    client_max_body_size 8k;
    limit_except GET POST { deny all; }
    proxy_http_version 1.1;
    proxy_set_header Authorization "";
    proxy_set_header X-Teyza-Queue-Operator $remote_user;
    include /etc/nginx/teyza-supplier-queue-161-token.conf;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache off;
    proxy_pass http://127.0.0.1:18800;
}
"""
insert=''.join(indent+line+'\n' for line in route.splitlines())
(w/'admin-path').write_text(str(p)+'\n');(w/'admin.original').write_bytes(p.read_bytes());(w/'admin.new').write_text(s[:offset]+insert+s[offset:])
PY
# Code files only. No provider credentials are copied to the private projection.
install -d -m 0755 "$NEW"
STAGED=1
cp -r "$W/code/." "$NEW/"
find "$NEW" -type d -exec chmod 0755 {} +
find "$NEW" -type f -exec chmod 0644 {} +
install -d -o teyza-cj-pilot -g teyza-supplier-quote -m 2750 "$STOCK"
chmod 2750 "$STOCK"
install -d -m 0755 "$(dirname "$DROP")"
printf '[Service]\nExecStartPost=%s %s/teyza-supplier-catalogue/commerce-165/domestic.cjs\n' "$NODE" "$NEW" > "$DROP"
systemctl daemon-reload
# Resolve stock from the existing authenticated feed. Never expose the feed credential.
systemctl start "$GG"
runuser -u teyza_supplier_http -g teyza-supplier-quote -- "$NODE" -e 'const s=require(process.argv[1]).inventory();console.log(JSON.stringify({eligibleGadgetGyz:s.products.size}))' "$NEW/teyza-supplier-catalogue/commerce-165/domestic.cjs"
pg < "$C/manual.sql"
MIGRATED=1
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled AND NOT manual_fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$QUSER"
QOS=1
runuser -u "$QUSER" -- env NODE_PATH="$DESK_MODULES" "$NODE" -e '
 const load=require("node:module").createRequire("/opt/teyza-approved-location/approved-location-entry.cjs");
 if(typeof load("pg").Pool!=="function")process.exit(1);
 console.log("Order desk PostgreSQL driver verified.");
'
pg <<'SQL'
BEGIN;
CREATE ROLE teyza_supplier_queue_http LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT teyza_supplier_manual_admin TO teyza_supplier_queue_http;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_supplier_queue_http;
COMMIT;
SQL
QROLE=1
test "$(runuser -u "$QUSER" -- psql -XAt -h /var/run/postgresql -U "$QUSER" -d teyza_staff -v ON_ERROR_STOP=1 -c "SELECT current_user='teyza_supplier_queue_http' AND pg_has_role(current_user,'teyza_supplier_manual_admin','USAGE')")" = t
cp -p "/etc/systemd/system/$HTTP" "$W/http.original"
MODIFIED=1
install -o root -g root -m 0600 "$W/queue-key" "$KEY"
install -o root -g "$NGGROUP" -m 0640 "$W/htpasswd" "$HT"
install -o root -g root -m 0600 "$W/token.conf" "$INCLUDE"
cat > "/etc/systemd/system/$QUEUE" <<'UNIT'
[Unit]
Description=Teyza protected manual supplier order desk
After=network.target postgresql.service

[Service]
Type=simple
User=teyza_supplier_queue_http
Group=teyza_supplier_queue_http
WorkingDirectory=/opt/teyza-domestic-165/teyza-supplier-catalogue
LoadCredential=queue-key:/etc/teyza-supplier-queue-161.key
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-domestic-165/teyza-supplier-catalogue/commerce-165/manual-queue-server.cjs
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
if [[ -n "$DESK_MODULES" ]]; then
 printf '\n[Service]\nEnvironment="NODE_PATH=%s"\n' "$DESK_MODULES" >> "/etc/systemd/system/$QUEUE"
fi
cat > "/etc/systemd/system/$HTTP" <<'UNIT'
[Unit]
Description=Teyza supplier checkout 165 GADGETGYZ MANUAL FULFILMENT ONLY
After=network.target postgresql.service teyza-supplier-queue-161.service
Wants=teyza-supplier-queue-161.service

[Service]
Type=simple
User=teyza_supplier_http
Group=teyza-supplier-quote
WorkingDirectory=/opt/teyza-domestic-165/teyza-supplier-catalogue
EnvironmentFile=/etc/teyza-supplier-http-161.env
LoadCredential=paystack-live-secret:/opt/teyza-registration-payment/private/paystack-secret
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-domestic-165/teyza-supplier-catalogue/commerce-165/server.cjs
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
if [[ -f "$TCG" && -f "$PACK" ]]; then
 for f in "$TCG" "$PACK"; do test ! -L "$f"; test "$(stat -c '%u:%a' "$f")" = 0:600; done
 sed -i '/^LoadCredential=paystack-live-secret:/a LoadCredential=courier-key:/etc/teyza-carriers/courier-guy-live-key\nLoadCredential=parcel-profiles:/etc/teyza-carriers/gadgetgyz-parcels.json' "/etc/systemd/system/$HTTP"
 echo 'Courier Guy rates configured for confirmed parcels. Unmatched baskets require actual staff quotes.'
else
 echo 'No complete Courier Guy packing profile. Use the order desk to quote each basket before payment.'
fi
chmod 0644 "/etc/systemd/system/$QUEUE" "/etc/systemd/system/$HTTP"
systemctl daemon-reload
systemctl reset-failed "$QUEUE" "$HTTP" 2>/dev/null || true
systemctl start "$QUEUE"
systemctl restart "$HTTP"
for i in $(seq 1 15); do
 if curl --disable -fsS --max-time 3 http://127.0.0.1:18800/health -o /dev/null 2>/dev/null && curl --disable -fsS --max-time 3 http://127.0.0.1:18799/api/commerce/v1/supplier-checkout -o /dev/null 2>/dev/null; then break; fi
 sleep 1
done
for service in "$QUEUE" "$HTTP"; do
 if ! systemctl is-active --quiet "$service"; then
  echo "$service did not start"
  journalctl -u "$service" --since '1 minute ago' -o cat --no-pager | grep -E 'startup rejected|manualCheckoutStartupStopped|Failed at step' | tail -3 || true
  exit 1
 fi
done
curl --disable -fsS --max-time 5 http://127.0.0.1:18800/health -o /dev/null
curl --disable -fsS --max-time 5 http://127.0.0.1:18799/api/commerce/v1/supplier-checkout -o /dev/null
check_health(){
 local enabled="$1"
 curl --disable -fsS --max-time 20 https://teyza.co.za/api/commerce/v1/supplier-checkout -o "$W/health.json"
 "$NODE" - "$W/health.json" "$enabled" <<'JS'
const fs=require('fs'),j=JSON.parse(fs.readFileSync(process.argv[2]));
if(j.supplier!=="gadgetgyz"||!(j.eligibleItems>0)||j.deliveryMode!=="address_and_basket"||j.ok!==true||j.schema!==1||j.checkoutEnabled!==(process.argv[3]==='true')||j.fulfilmentMode!=='manual'||j.automaticSupplierDebits!==false)process.exit(1);
console.log(JSON.stringify(j));
JS
 test "$(curl --disable -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"action":"quote","data":{}}' https://teyza.co.za/api/commerce/v1/supplier-checkout)" = 401
}
check_health false
# Expose the admin queue on its dedicated HTTPS host, protected by existing
# Admin access control AND separate Basic authentication. Key hidden in include.
ADMIN_SITE=$(cat "$W/admin-path")
cmp "$ADMIN_SITE" "$W/admin.original"
SITE_MODIFIED=1
cp --preserve=all "$ADMIN_SITE" "$ADMIN_SITE.manual-161.tmp"
cat "$W/admin.new" > "$ADMIN_SITE.manual-161.tmp"
mv -f "$ADMIN_SITE.manual-161.tmp" "$ADMIN_SITE"
nginx -t
systemctl reload nginx
DENIED=$(curl --disable -sS --max-time 20 -o /dev/null -w '%{http_code}' https://admin.teyza.co.za/admin/supplier-orders)
[[ "$DENIED" = 401 || "$DENIED" = 403 ]]
printf '%s' "$QUEUE_PASSWORD" | python3 -I -c 'import sys,base64,urllib.request; p=sys.stdin.read();h=base64.b64encode(("supplier-operator:"+p).encode()).decode();r=urllib.request.Request("https://admin.teyza.co.za/admin/supplier-orders",headers={"Authorization":"Basic "+h});d=urllib.request.build_opener(type("NoRedirect",(urllib.request.HTTPRedirectHandler,),{"redirect_request":lambda *args:None})()).open(r,timeout=20).read(1024*1024);assert b"Teyza supplier orders" in d;print("Protected supplier order desk verified.")'
unset QUEUE_PASSWORD

systemctl enable "$QUEUE" "$HTTP"
FLAGS_ACTIVATED=1
test "$(pg -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,manual_fulfilment_enabled=true,fulfilment_enabled=false,updated_at=clock_timestamp() WHERE id=1 AND NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled RETURNING 1')" = 1
check_health true
test "$(pg -c 'SELECT checkout_enabled AND live_payments_enabled AND manual_fulfilment_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
test "$(systemctl show "$COMMERCE" -p MainPID --value)" = "$PID"
curl --disable -fsS --max-time 15 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
echo 'GADGETGYZ MANUAL CHECKOUT LIVE. Delivery priced separately. No supplier debit or test charge.'
echo 'Admin order desk: https://admin.teyza.co.za/admin/supplier-orders (user: supplier-operator)'
