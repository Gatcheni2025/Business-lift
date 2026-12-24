#!/usr/bin/env bash
# Operator approved customer Paystack checkout with MANUAL Teyza fulfilment.
# Never enable automatic supplier orders, balance debits or legacy payment flags.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ $EUID = 0 && $# = 2 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"; REPORT="$2"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
CODE=/opt/teyza-supplier-checkout-161
NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
HTTP=teyza-supplier-http-161.service
BROKER=teyza-cj-quote-161.service
QUEUE=teyza-supplier-queue-161.service
COMMERCE=teyza-commerce.service
POLICY=/etc/teyza-supplier-manual-policy-161.json
QUSER=teyza_supplier_queue_http
KEY=/etc/teyza-supplier-queue-161.key
HT=/etc/nginx/teyza-supplier-queue-161.htpasswd
INCLUDE=/etc/nginx/teyza-supplier-queue-161-token.conf
MAIN_SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
W=$(mktemp -d /root/teyza-manual-checkout-161-XXXXXX)
MODIFIED=0; QROLE=0; QOS=0; SITE_MODIFIED=0; TERMS_MODIFIED=0; FLAGS_ACTIVATED=0
pg(){ runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 "$@"; }
cleanup(){
 rc=$?
 if [[ $rc != 0 ]]; then
  # No automatic fulfilment switch can ever be enabled. If activation was
  # attempted, pause new supplier payments; existing customer receipts persist.
  if [[ $FLAGS_ACTIVATED = 1 ]]; then
   pg -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false,manual_fulfilment_enabled=false,fulfilment_enabled=false WHERE id=1' || true
   # Keep the live verifier and protected paid-order queue available for any
   # payment initiated before the pause. Never strand an actual customer charge.
   journalctl -u "$HTTP" -u "$QUEUE" --since "5 minutes ago" --no-pager -n 15 || true
   echo 'Manual activation paused; existing Paystack reconciliation and admin queue retained.'
   echo 'Order desk: https://admin.teyza.co.za/admin/supplier-orders'
   echo "Private manual deployment backup: $W"
   unset QUEUE_PASSWORD REPEAT_PASSWORD
   return
  fi
  if [[ $MODIFIED = 1 ]]; then
   journalctl -u "$HTTP" -u "$BROKER" -u "$QUEUE" --since "5 minutes ago" --no-pager -n 25 || true
   systemctl disable --now "$QUEUE" >/dev/null 2>&1 || true
   systemctl stop "$HTTP" "$BROKER" || true
   cp -p "$W/http.original" "/etc/systemd/system/$HTTP"
   cp -p "$W/broker.original" "$CODE/commerce-161/cj-quote-broker.cjs"
   cp -p "$W/supplier-http.original" "$CODE/commerce-160/supplier-http.cjs"
   systemctl daemon-reload; systemctl start "$BROKER" "$HTTP" || true
   rm -f "/etc/systemd/system/$QUEUE" "$POLICY" "$KEY" "$HT" "$INCLUDE"
   systemctl daemon-reload
  fi
  if [[ $SITE_MODIFIED = 1 ]]; then
   cp --preserve=all "$W/admin.original" "$(cat "$W/admin-path")"
   nginx -t && systemctl reload nginx || true
  fi
  if [[ $TERMS_MODIFIED = 1 ]]; then
   cp --preserve=all "$W/terms.original" "$(cat "$W/terms-path")"
  fi
  if [[ $QROLE = 1 ]]; then pg -c 'REVOKE CONNECT ON DATABASE teyza_staff FROM teyza_supplier_queue_http; DROP ROLE IF EXISTS teyza_supplier_queue_http' || true; fi
  if [[ $QOS = 1 ]]; then userdel "$QUSER" || true; fi
  echo 'Manual checkout activation stopped safely; supplier real checkout remains off or paused. Existing commerce not modified.'
 fi
 unset QUEUE_PASSWORD REPEAT_PASSWORD
 echo "Private manual deployment backup: $W"
}
trap cleanup EXIT
systemctl is-active --quiet "$HTTP";systemctl is-active --quiet "$BROKER";systemctl is-active --quiet "$COMMERCE"
PID=$(systemctl show "$COMMERCE" -p MainPID --value);test "$PID" -gt 1
test "$(systemctl show "$HTTP" -p User --value)" = teyza_supplier_http
test "$(systemctl show "$BROKER" -p User --value)" = teyza-cj-pilot
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
test -x "$NODE"; test -f "$CODE/commerce-161/supplier-sidecar-161.cjs"
test "$(git hash-object "$CODE/commerce-161/supplier-sidecar-161.cjs")" = 9efba981587861f9a342299f6c8183d64bf256e4
test "$(git hash-object "$CODE/commerce-161/cj-quote-broker.cjs")" = 940cf4b5bd637d5cecd6ad00bf519abdd71b2a08
test "$(git hash-object "$CODE/commerce-160/supplier-http.cjs")" = 7f3f67c67e774822058999ee4ba78e37b3c09429
for p in "$POLICY" "$KEY" "$HT" "$INCLUDE" "/etc/systemd/system/$QUEUE"; do test ! -e "$p"; test ! -L "$p"; done
if getent passwd "$QUSER" >/dev/null || getent group "$QUSER" >/dev/null; then echo 'Queue user already exists'; exit 1; fi
test "$(pg -c "SELECT count(*) FROM pg_roles WHERE rolname='teyza_supplier_queue_http'")" = 0
if ss -ltnH 'sport = :18800' | grep -q .; then echo 'Queue listener port occupied'; exit 1; fi
test -f /opt/teyza-registration-payment/private/paystack-secret
test ! -L /opt/teyza-registration-payment/private/paystack-secret
test "$(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-secret)" = 0:600
nginx -t
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
mkdir -m 0700 "$W/commerce-159" "$W/commerce-160" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.cjs 0bf83bb90b9949b8b5add23fb0703d9467cda6c5
fetch commerce-159/pricing.cjs 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
fetch commerce-159/delivery.cjs 0aca64bd56a1e43fde41c1c44bb74befd20c5c96
fetch commerce-159/checkout-quote.cjs e23737711bdb1dac3ad0336e4328025a6c7db5a6
fetch commerce-159/paystack-supplier-159.cjs dcaac609f0a5990b920469a7dbb7759d1a7293cd
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 5874d06be725ae64c8b0356008082e0f80d06495
fetch commerce-160/indicative-estimates.cjs b749887f5edd516366d5b25d2cd526aa05b9b4ad
fetch commerce-160/cart-quote.cjs 8d891e095f00eb593749ea16471565c27062a4e1
fetch commerce-160/supplier-http.cjs e2f7a0c485bccd8a79107069882a3cb11c8b7b50
fetch commerce-160/supplier-http.test.cjs 45808baabf517cd05eac628d20652f5633519538
fetch commerce-160/pg-ledger.cjs 48d3d72f7727529b2a95902c807d9d3948bb9625
fetch commerce-161/cj-provider-acceptance.cjs f64e2680f415312c2f6831a2b75c5426561bda28
fetch commerce-161/cj-quote-broker.cjs f9c3a395a48e7b9f546343f0683376be9b2175e9
fetch commerce-161/cj-quote-broker.test.cjs 6eb77c8aa29c14e632f20b6f26a6bf2cb2c38135
fetch commerce-161/merchandise-preview.cjs 10260a2d00fb73161c8993d48d8318ead4f91162
fetch commerce-161/merchandise-preview.test.cjs b47d709f7cc0eba7f695934294ec79f79ab5b080
fetch commerce-161/merchandise-projector-161.cjs 8b38eb790874ea08f556114b8749c4ecf4e4a98e
fetch commerce-161/install-merchandise-161.sh 1ba87dd248eff133fa6c2aac3db8eb4d657b8442
fetch commerce-161/prepare-manual-policy.cjs 61163bdbb23f11f9b0348245af695229946b629a
fetch commerce-161/prepare-manual-policy.test.cjs ce0ab94ef2787471a85df3a4c92199dd49ebef95
fetch commerce-161/manual-cart-quote.cjs 9ee1798accf975e76340d81999c1ed8160971845
fetch commerce-161/manual-cart-quote.test.cjs ad275c3c4622f10f38b841c0f3106d243fa2634e
fetch commerce-161/manual-fulfilment.sql 365604ce8eb15d95c03ef68e1518d9ec6a7d55a7
fetch commerce-161/manual-fulfilment-fixture.sql 743852f08e5004d0af30f8c61b7c236c4c28ae24
fetch commerce-161/manual-live-sidecar.cjs bffe75ee60794f707152911364c78ff64bdf28cf
fetch commerce-161/manual-live-sidecar.test.cjs 809def6aaa2d644234d465ff2e9857573ddafa8d
fetch commerce-161/manual-queue-server.cjs f2d8e71f018227fa330a4b714efe1c29a48824b4
fetch commerce-161/manual-queue-server.test.cjs c00c79ba95c0f24ecc9e7fcea96c44a15373761a
fetch commerce-161/supplier-sidecar-161.cjs 9efba981587861f9a342299f6c8183d64bf256e4
fetch commerce-160/runtime.cjs 3a482288ac5fdda8f879cd6bee6c0db68e1fae65
fetch commerce-160/commercial-projection.cjs 2b8170cd22d2037d2ee43407604152df6607bf38
fetch commerce-160/cj-address-quote.cjs b47ca741d2a63264eabc10173cb90a0bbbdd2ca7
fetch commerce-159/commercial-shortlist.cjs 30d3e061e1b727dd88c8ed40854dcb374808ac54
"$NODE" --test "$W/commerce-160/supplier-http.test.cjs" "$W/commerce-161/cj-quote-broker.test.cjs" "$W/commerce-161/merchandise-preview.test.cjs" "$W/commerce-161/prepare-manual-policy.test.cjs" "$W/commerce-161/manual-cart-quote.test.cjs" "$W/commerce-161/manual-live-sidecar.test.cjs" "$W/commerce-161/manual-queue-server.test.cjs"
"$NODE" "$W/commerce-161/prepare-manual-policy.cjs" "$REPORT" "$W/policy.json"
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
# The existing public terms explicitly allow Teyza to assume seller responsibility.
roots=set(re.findall(r'(?m)^\s*root\s+(/var/www/[^;\s]+)\s*;',main.read_text()))
options=[pathlib.Path(x)/'terms.html' for x in roots if (pathlib.Path(x)/'terms.html').is_file()]
assert len(options)==1,'Public terms root not uniquely resolved'
terms=options[0];assert terms.is_file() and not terms.is_symlink() and terms.stat().st_uid==0
t=terms.read_text();m=list(re.finditer(r'<h2[^>]*>\s*5\. Payments and settlement\s*</h2>',t,re.I))
assert len(m)==1 and 'Teyza direct supplier orders' not in t,'Unexpected website terms source'
block="""<h3>Teyza direct supplier orders</h3><p>For products sold directly by Teyza SA (PTY) LTD through Teyza's supplier shop, Teyza is responsible to the customer for fulfilment, lawful returns and customer service. A product-only price is not a delivered quote. Before payment the live checkout calculates a fixed total in South African rand for the selected address, including freight and an import-cost provision. Teyza covers any additional import duty, VAT and clearance costs; the customer must not be required to pay more to receive the order. If a carrier contacts you for these charges, contact support@teyza.co.za with your order reference so Teyza can arrange payment or reimbursement.</p><p>Arrival dates are estimates, not guaranteed delivery dates. Teyza manually confirms and arranges supplier fulfilment after verified payment. If the product cannot be supplied at the quoted terms, Teyza will contact you and arrange a refund of the amount paid if fulfilment cannot proceed. Paystack processing is not proof of shipment. Contact support@teyza.co.za for returns, defects, incorrect items, refunds, tracking and cancellation requests. Teyza handles the supplier dispute and return process; CJ's own dispute period does not restrict your statutory consumer rights. Nothing here excludes cooling-off, refund, return or any other rights that apply under South African law.</p>"""
(w/'terms-path').write_text(str(terms)+'\n');(w/'terms.original').write_bytes(terms.read_bytes());(w/'terms.new').write_text(t[:m[0].start()]+block+t[m[0].start():])
PY
# SQL installation is additive and starts with manual checkout disabled.
pg < "$W/commerce-161/manual-fulfilment.sql"
pg < "$W/commerce-161/manual-fulfilment-fixture.sql"
test "$(pg -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled AND NOT manual_fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$QUSER"
QOS=1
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
cp -p "$CODE/commerce-161/cj-quote-broker.cjs" "$W/broker.original"
cp -p "$CODE/commerce-160/supplier-http.cjs" "$W/supplier-http.original"
MODIFIED=1
install -o root -g teyza-supplier-quote -m 0640 "$W/policy.json" "$POLICY"
install -o root -g root -m 0600 "$W/queue-key" "$KEY"
install -o root -g "$NGGROUP" -m 0640 "$W/htpasswd" "$HT"
install -o root -g root -m 0600 "$W/token.conf" "$INCLUDE"
# Only supplier-specific listener code and its read-only CJ broker are changed.
install -o root -g root -m 0644 "$W/commerce-160/supplier-http.cjs" "$CODE/commerce-160/"
for f in cj-quote-broker.cjs manual-cart-quote.cjs manual-live-sidecar.cjs manual-queue-server.cjs; do
 install -o root -g root -m 0644 "$W/commerce-161/$f" "$CODE/commerce-161/"
done
cat > "/etc/systemd/system/$QUEUE" <<'UNIT'
[Unit]
Description=Teyza protected manual supplier order desk
After=network.target postgresql.service

[Service]
Type=simple
User=teyza_supplier_queue_http
Group=teyza_supplier_queue_http
WorkingDirectory=/opt/teyza-supplier-checkout-161
EnvironmentFile=/etc/teyza-supplier-http-161.env
LoadCredential=queue-key:/etc/teyza-supplier-queue-161.key
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-supplier-checkout-161/commerce-161/manual-queue-server.cjs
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
cat > "/etc/systemd/system/$HTTP" <<'UNIT'
[Unit]
Description=Teyza supplier checkout 161 MANUAL FULFILMENT ONLY
After=network.target postgresql.service teyza-cj-quote-161.service teyza-supplier-queue-161.service
Wants=teyza-cj-quote-161.service teyza-supplier-queue-161.service

[Service]
Type=simple
User=teyza_supplier_http
Group=teyza-supplier-quote
WorkingDirectory=/opt/teyza-supplier-checkout-161
EnvironmentFile=/etc/teyza-supplier-http-161.env
LoadCredential=paystack-live-secret:/opt/teyza-registration-payment/private/paystack-secret
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-supplier-checkout-161/commerce-161/manual-live-sidecar.cjs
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
chmod 0644 "/etc/systemd/system/$QUEUE" "/etc/systemd/system/$HTTP"
systemctl daemon-reload
systemctl restart "$BROKER"
systemctl start "$QUEUE"
systemctl restart "$HTTP"
for i in $(seq 1 15); do
 if curl --disable -fsS --max-time 3 http://127.0.0.1:18800/health -o /dev/null 2>/dev/null && curl --disable -fsS --max-time 3 http://127.0.0.1:18799/api/commerce/v1/supplier-checkout -o /dev/null 2>/dev/null; then break; fi
 sleep 1
done
systemctl is-active --quiet "$BROKER";systemctl is-active --quiet "$QUEUE";systemctl is-active --quiet "$HTTP"
check_health(){
 local enabled="$1"
 curl --disable -fsS --max-time 20 https://teyza.co.za/api/commerce/v1/supplier-checkout -o "$W/health.json"
 "$NODE" - "$W/health.json" "$enabled" <<'JS'
const fs=require('fs'),j=JSON.parse(fs.readFileSync(process.argv[2]));
if(j.ok!==true||j.schema!==1||j.checkoutEnabled!==(process.argv[3]==='true')||j.fulfilmentMode!=='manual'||j.automaticSupplierDebits!==false)process.exit(1);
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
printf '%s' "$QUEUE_PASSWORD" | python3 -I -c 'import sys,base64,urllib.request; p=sys.stdin.read();h=base64.b64encode(("supplier-operator:"+p).encode()).decode();r=urllib.request.Request("https://admin.teyza.co.za/admin/supplier-orders",headers={"Authorization":"Basic "+h});d=urllib.request.urlopen(r,timeout=20).read(1024*1024);assert b"Teyza supplier orders" in d;print("Protected supplier order desk verified.")'
unset QUEUE_PASSWORD
TERMS=$(cat "$W/terms-path")
cmp "$TERMS" "$W/terms.original";TERMS_MODIFIED=1
cp --preserve=all "$TERMS" "$TERMS.manual-161.tmp";cat "$W/terms.new" > "$TERMS.manual-161.tmp";mv -f "$TERMS.manual-161.tmp" "$TERMS"
curl --disable -fsS --max-time 15 https://teyza.co.za/terms.html -o "$W/terms-served.html";grep -q 'Teyza direct supplier orders' "$W/terms-served.html"
# Switch public product cards to merchandise-only prices, remove four marked
# listings, and mark approved manual candidates. Health remains false.
bash "$W/commerce-161/install-merchandise-161.sh" "$REF"
curl --disable -fsS --max-time 20 https://teyza.co.za/api/supplier-catalogue-v1.json -o "$W/live-feed.json"
"$NODE" - "$W/live-feed.json" "$W/policy.json" <<'JS'
const fs=require('fs'),j=JSON.parse(fs.readFileSync(process.argv[2])),p=JSON.parse(fs.readFileSync(process.argv[3])),allowed=new Set(p.offers.map(x=>x.id)),r=j.merchandiseOffers??[],c=r.filter(x=>x.checkoutCandidate===true);
if(j.orderable!==false||'indicativeOffers' in j||!r.length||!c.length||c.some(x=>!allowed.has(x.id)||x.orderable!==false||'freightCents' in x))throw Error('Manual catalogue readiness not verified');
console.log(JSON.stringify({merchandiseVariants:r.length,manualPaymentCandidates:c.length,manualCandidateParents:new Set(c.map(x=>x.parentGroup)).size}));
JS
# Public payment readiness only after protected order desk, fresh catalogue
# policy, terms and isolated sidecar have all passed. The automatic flag stays off.
FLAGS_ACTIVATED=1
pg -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,manual_fulfilment_enabled=true,fulfilment_enabled=false,manual_daily_order_limit=10,manual_max_order_cents=300000,updated_at=clock_timestamp() WHERE id=1'
check_health true
test "$(pg -c 'SELECT checkout_enabled AND live_payments_enabled AND manual_fulfilment_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
test "$(systemctl show "$COMMERCE" -p MainPID --value)" = "$PID"
curl --disable -fsS --max-time 15 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
systemctl enable "$QUEUE" "$HTTP" "$BROKER"
echo 'MANUAL SUPPLIER CHECKOUT LIVE; PAYSTACK LIVE; PROTECTED ADMIN QUEUE VERIFIED; NO AUTOMATIC CJ DEBIT OR TEST CHARGE'
echo 'Admin order desk: https://admin.teyza.co.za/admin/supplier-orders (user: supplier-operator)'
