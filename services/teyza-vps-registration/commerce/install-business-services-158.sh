#!/usr/bin/env bash
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ $EUID = 0 ]]
UNIT=teyza-commerce.service
ENTRY=/opt/teyza-approved-location/approved-location-entry.cjs
MODULE=/opt/teyza-approved-location/business-services-158.cjs
NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
REF=788d9089d3cf90124fe0d2ebbe5d1a967663940a
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-vps-registration/commerce"
WORK=$(mktemp -d /root/teyza-services-158-XXXXXX)
CHANGED=0
DB_INSTALLED=0
rollback() {
  rc=$?
  if [[ $rc != 0 ]]; then
    if [[ $CHANGED = 1 ]]; then
      echo 'Deployment failed: restoring original commerce and Nginx files.'
      cp --preserve=all "$WORK/entry.original" "$ENTRY"
      cp --preserve=all "$WORK/site.original" "$SITE"
      rm -f "$MODULE"
      nginx -t && systemctl reload nginx || true
      systemctl restart "$UNIT" || true
      systemctl is-active "$UNIT" || true
    fi
    if [[ $DB_INSTALLED = 1 ]]; then
      echo 'Additive services schema retained; no booking data removed. Do not rerun until reviewed.'
    fi
    echo "Diagnostic and backup directory: $WORK"
  else
    echo "Private original-file backup directory: $WORK"
  fi
}
trap rollback EXIT
systemctl is-active --quiet "$UNIT"
test "$(systemctl show "$UNIT" -p User --value)" = teyza_commerce_api
test -f "$ENTRY"; test ! -L "$ENTRY"; test "$(stat -c %U "$ENTRY")" = root
test -f "$SITE"; test "$(stat -c %U "$SITE")" = root
test "$(git hash-object "$ENTRY")" = c29f5d954c9f571bf4f20a16d6b84ddf9899f383
test ! -e "$MODULE"; test ! -L "$MODULE"
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
nginx -t
for f in 036_business_services.sql business-services-158.cjs business-services-158.test.cjs; do
  curl --disable --proto '=https' -fsS --max-time 60 "$BASE/$f" -o "$WORK/$f"
done
test "$(git hash-object "$WORK/036_business_services.sql")" = 6b3b8ed0aaee0a2ce180835b6fb571b5149e3ea4
test "$(git hash-object "$WORK/business-services-158.cjs")" = db6792ee2a2696d998a900e9c638f6678d5546e0
test "$(git hash-object "$WORK/business-services-158.test.cjs")" = a0a5a4b9b8b68b610387bfb61570838e8bc63d49
"$NODE" --test "$WORK/business-services-158.test.cjs"
cp --preserve=all "$ENTRY" "$WORK/entry.original"
cp --preserve=all "$SITE" "$WORK/site.original"
python3 - "$WORK" <<'PY'
from pathlib import Path
import sys,re
w=Path(sys.argv[1])
old=(w/'entry.original').read_bytes()
anchor=b"  const server=createAdServer(createAdHandler({db,verify,scan:createProcessor('/run/teyza-real-evidence/image.sock'),other:createLocationHandler({db,verify,merchant})}));"
assert old.count(anchor)==1 and b'createBusinessServicesHandler' not in old, 'Unexpected runtime source'
new=b"""  const {createBusinessServicesHandler}=require('./business-services-158.cjs');
  const serviceHandler=createBusinessServicesHandler({db,verify,enabled:true,other:createLocationHandler({db,verify,merchant})});
  const server=createAdServer(createAdHandler({db,verify,scan:createProcessor('/run/teyza-real-evidence/image.sock'),other:serviceHandler}));"""
(w/'entry.new').write_bytes(old.replace(anchor,new))
site=(w/'site.original').read_bytes()
matches=list(re.finditer(rb'(?m)^([ \t]*)location = /api/commerce/v1/catalogue[ \t]*\{',site))
assert len(matches)==1 and b'/api/commerce/v1/services' not in site, 'Unexpected Nginx source'
m=matches[0]; indent=m.group(1)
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
    proxy_pass http://127.0.0.1:18791;
}
"""
insert=b''.join(indent+line+b'\n' for line in block.splitlines())
(w/'site.new').write_bytes(site[:m.start()]+insert+site[m.start():])
PY
"$NODE" --check "$WORK/entry.new" 2>/dev/null || { cp "$WORK/entry.new" "$WORK/entry-check.cjs"; "$NODE" --check "$WORK/entry-check.cjs"; }
# No existing service tables may be overwritten. All migration statements execute in one transaction.
test "$(runuser -u postgres -- psql -XAt -d teyza_staff -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname IN ('bs_offers','bs_requests','bs_matches','bs_quotes','bs_bookings','bs_events')")" = 0
runuser -u postgres -- env PGOPTIONS='-c lock_timeout=5000 -c statement_timeout=60000' psql -X -d teyza_staff -v ON_ERROR_STOP=1 < "$WORK/036_business_services.sql"
DB_INSTALLED=1
test "$(runuser -u postgres -- psql -XAt -d teyza_staff -v ON_ERROR_STOP=1 -c "SELECT has_function_privilege('teyza_commerce_api','teyza_registration.bs_api(text,text,text,text,text,jsonb)','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname IN ('bs_offers','bs_requests','bs_matches','bs_quotes','bs_bookings','bs_events') AND has_table_privilege('teyza_commerce_api',c.oid,'SELECT,INSERT,UPDATE,DELETE'))")" = t
# Abort rather than overwrite a concurrent change.
cmp "$ENTRY" "$WORK/entry.original"
cmp "$SITE" "$WORK/site.original"
CHANGED=1
install -o root -g root -m 0644 "$WORK/business-services-158.cjs" "$MODULE"
# Preserve original file ownership and access modes.
cp --preserve=all "$ENTRY" "$ENTRY.158.tmp"
cat "$WORK/entry.new" > "$ENTRY.158.tmp"
mv -f "$ENTRY.158.tmp" "$ENTRY"
cp --preserve=all "$SITE" "$SITE.158.tmp"
cat "$WORK/site.new" > "$SITE.158.tmp"
mv -f "$SITE.158.tmp" "$SITE"
nginx -t
systemctl restart "$UNIT"
for i in $(seq 1 15); do
  if curl --disable -fsS --max-time 3 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null; then break; fi
  sleep 1
done
systemctl is-active --quiet "$UNIT"
curl --disable -fsS --max-time 10 http://127.0.0.1:18791/api/commerce/v1/health -o /dev/null
check_health(){
  curl --disable -fsS --max-time 15 "$1" -o "$WORK/health.json"
  "$NODE" - "$WORK/health.json" <<'JS'
const j=JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
if(j.ok!==true||j.schema!==1||j.checkoutEnabled!==false||j.serviceRequestsEnabled!==true)process.exit(1);
console.log(JSON.stringify(j));
JS
  test "$(curl --disable -sS --max-time 15 -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"action":"service_my_requests","data":{}}' "$1")" = 401
}
check_health http://127.0.0.1:18791/api/commerce/v1/services
systemctl reload nginx
check_health https://teyza.co.za/api/commerce/v1/services
curl --disable -fsS --max-time 15 https://teyza.co.za/api/commerce/v1/health -o /dev/null
echo 'BUSINESS_SERVICES_158_ENDPOINT_LIVE; CHECKOUT_DISABLED; NO PAYMENT OR BOOKING CREATED'
