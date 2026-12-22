#!/usr/bin/env bash
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ $EUID = 0 ]]
COMMERCE=teyza-commerce.service
UNIT=teyza-business-services-158.service
UNITFILE=/etc/systemd/system/$UNIT
CODE=/opt/teyza-business-services-158
ENVFILE=/etc/teyza-business-services-158.env
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
REF=7c9360a118ebae06b9cc627a1c5067aa71f32432
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-vps-registration/commerce"
WORK=$(mktemp -d /root/teyza-services-sidecar-158-XXXXXX)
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
   systemctl disable --now "$UNIT" >/dev/null 2>&1 || true
   rm -f "$UNITFILE" "$ENVFILE"
   rm -rf "$CODE"
   systemctl daemon-reload
  fi
  echo 'Sidecar failed; existing commerce service and installed database retained.'
 fi
 echo "Private configuration backup: $WORK"
}
trap cleanup EXIT
systemctl is-active --quiet "$COMMERCE"
PID=$(systemctl show "$COMMERCE" -p MainPID --value)
test "$PID" -gt 1
test "$(systemctl show "$COMMERCE" -p User --value)" = teyza_commerce_api
test "$(git hash-object /opt/teyza-approved-location/approved-location-entry.cjs)" = c29f5d954c9f571bf4f20a16d6b84ddf9899f383
test -f "$SITE"; test "$(stat -c %U "$SITE")" = root
for path in "$UNITFILE" "$CODE" "$ENVFILE"; do test ! -e "$path"; test ! -L "$path"; done
if ss -ltnH 'sport = :18798' | grep -q .; then echo 'Port 18798 already occupied'; exit 1; fi
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
nginx -t
# Verify that the already committed schema is present; do not execute any migration.
test "$(runuser -u postgres -- psql -XAt -d teyza_staff -v ON_ERROR_STOP=1 -c "SELECT count(*)=6 AND NOT coalesce(bool_or(has_table_privilege('teyza_commerce_api',c.oid,'SELECT,INSERT,UPDATE,DELETE')),true) AND has_function_privilege('teyza_commerce_api','teyza_registration.bs_api(text,text,text,text,text,jsonb)','EXECUTE') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname IN ('bs_offers','bs_requests','bs_matches','bs_quotes','bs_bookings','bs_events')")" = t
for f in business-services-158.cjs business-services-158.test.cjs business-services-sidecar-158.cjs business-services-sidecar-158.test.cjs; do
 curl --disable --proto '=https' -fsS --max-time 60 "$BASE/$f" -o "$WORK/$f"
done
test "$(git hash-object "$WORK/business-services-158.cjs")" = db6792ee2a2696d998a900e9c638f6678d5546e0
test "$(git hash-object "$WORK/business-services-158.test.cjs")" = a0a5a4b9b8b68b610387bfb61570838e8bc63d49
test "$(git hash-object "$WORK/business-services-sidecar-158.cjs")" = bfdf46ddd17a07559bf2decb268508f9d23d1cac
test "$(git hash-object "$WORK/business-services-sidecar-158.test.cjs")" = fc19d1c839a9b532ac33f130e381b7ff75ec33e3
"$NODE" --test "$WORK/business-services-158.test.cjs" "$WORK/business-services-sidecar-158.test.cjs"
cp --preserve=all "$SITE" "$WORK/site.original"
python3 - "$WORK" <<'PY'
from pathlib import Path
import re,sys
w=Path(sys.argv[1])
site=(w/'site.original').read_bytes()
m=list(re.finditer(rb'(?m)^([ \t]*)location = /api/commerce/v1/catalogue[ \t]*\{',site))
assert len(m)==1 and b'/api/commerce/v1/services' not in site, 'Unexpected Nginx source'
m=m[0]
block=b"""location = /api/commerce/v1/services {
    client_max_body_size 12k;
    limit_except GET POST { deny all; }
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization $http_authorization;
    proxy_connect_timeout 5s;
    proxy_read_timeout 30s;
    proxy_send_timeout 30s;
    proxy_cache off;
    proxy_pass http://127.0.0.1:18798;
}
"""
insert=b''.join(m.group(1)+line+b'\n' for line in block.splitlines())
(w/'site.new').write_bytes(site[:m.start()]+insert+site[m.start():])
PY
STAGED=1
install -d -o root -g root -m 0755 "$CODE"
install -o root -g root -m 0644 "$WORK/business-services-158.cjs" "$WORK/business-services-sidecar-158.cjs" "$CODE/"
# Inherit only the existing public identity configuration and optional module search path.
# Never copy payment credentials, print values, or source the commerce environment.
python3 - "$PID" "$ENVFILE" <<'PY'
import os,re,sys
from pathlib import Path
pid,dest=sys.argv[1:]
env=dict(x.split(b'=',1) for x in Path('/proc/'+pid+'/environ').read_bytes().split(b'\0') if b'=' in x)
key=env.get(b'TEYZA_FIREBASE_WEB_API_KEY',b'')
if not re.fullmatch(rb'[A-Za-z0-9_-]{20,200}',key):
 raise SystemExit('Existing identity configuration unavailable; no new Google account or API key created.')
lines=[b'TEYZA_FIREBASE_WEB_API_KEY='+key]
nodepath=env.get(b'NODE_PATH',b'')
if nodepath:
 if not all(re.fullmatch(rb'/(?:opt|usr|var)/[A-Za-z0-9_./-]+',p) and b'..' not in p.split(b'/') for p in nodepath.split(b':')):
  raise SystemExit('Unrecognised existing Node module path.')
 lines.append(b'NODE_PATH='+nodepath)
fd=os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'wb') as f:f.write(b'\n'.join(lines)+b'\n')
print('Existing identity configuration reused privately.')
PY
cat > "$UNITFILE" <<'UNIT'
[Unit]
Description=Teyza Business Services 158 (quotations and bookings, checkout disabled)
After=network.target postgresql.service

[Service]
Type=simple
User=teyza_commerce_api
Group=teyza_commerce_api
WorkingDirectory=/opt/teyza-business-services-158
EnvironmentFile=/etc/teyza-business-services-158.env
ExecStart=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node /opt/teyza-business-services-158/business-services-sidecar-158.cjs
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
chmod 0644 "$UNITFILE"
systemctl daemon-reload
systemctl start "$UNIT"
check_health(){
 curl --disable -fsS --max-time 15 "$1" -o "$WORK/health.json"
 "$NODE" - "$WORK/health.json" <<'JS'
const j=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
if(j.ok!==true||j.schema!==1||j.checkoutEnabled!==false||j.serviceRequestsEnabled!==true)process.exit(1);
console.log(JSON.stringify(j));
JS
 test "$(curl --disable -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"action":"service_my_requests","data":{}}' "$1")" = 401
}
for i in $(seq 1 15); do
 if curl --disable -fsS --max-time 3 http://127.0.0.1:18798/api/commerce/v1/services -o /dev/null 2>/dev/null; then break; fi
 sleep 1
done
systemctl is-active --quiet "$UNIT"
check_health http://127.0.0.1:18798/api/commerce/v1/services
test "$(curl --disable -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:18798/api/commerce/v1/payment)" = 404
cmp "$SITE" "$WORK/site.original"
SITE_CHANGED=1
cp --preserve=all "$SITE" "$SITE.158-sidecar.tmp"
cat "$WORK/site.new" > "$SITE.158-sidecar.tmp"
mv -f "$SITE.158-sidecar.tmp" "$SITE"
nginx -t
systemctl reload nginx
check_health https://teyza.co.za/api/commerce/v1/services
curl --disable -fsS --max-time 15 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
test "$(systemctl show "$COMMERCE" -p MainPID --value)" = "$PID"
systemctl enable "$UNIT"
echo 'BUSINESS_SERVICES_158_SIDECAR_LIVE; CHECKOUT_DISABLED; COMMERCE_NOT_RESTARTED; NO BOOKING OR PAYMENT CREATED'
