#!/usr/bin/env bash
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat
[[ "$EUID" = 0 && "$#" = 1 && "$1" =~ ^[a-f0-9]{40}$ ]] || exit 1
REF="$1"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
W=$(mktemp -d /root/teyza-supplier-payment-test-XXXXXX)
DB="teyza_supplier_qa_$(openssl rand -hex 6)"
[[ "$DB" =~ ^teyza_supplier_qa_[a-f0-9]{12}$ ]]
CREATED=0
cleanup(){
 rc=$?
 if [ "$CREATED" = 1 ]; then runuser -u postgres -- dropdb --if-exists "$DB" || true; fi
 rm -rf -- "$W"
 exit "$rc"
}
trap cleanup EXIT
test -f /opt/teyza-registration-payment/private/paystack-test-secret
test ! -L /opt/teyza-registration-payment/private/paystack-test-secret
test "$(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-test-secret)" = '0:600'
test "$(runuser -u postgres -- psql -XqAt -d teyza_staff -c "SELECT count(*) FROM pg_roles WHERE rolname='teyza_supplier_checkout_api' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole")" = 1
mkdir -p "$W/commerce-159" "$W/commerce-160" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch commerce-159/schema.sql 71573c41536188eb2b1d5151bd68893bdb1dd467
fetch commerce-159/role.sql 56649f6e02b2bab70620b735cfdc0b91716bd313
fetch commerce-159/save-quote.sql ecda576164ec0352afe92e838e50087bf52bccf7
fetch commerce-160/cart-order.sql a99f583a75a4d176a3ed571b16d1424a1160b4d2

fetch commerce-159/paystack-supplier-159.cjs dcaac609f0a5990b920469a7dbb7759d1a7293cd
fetch commerce-161/paystack-provider-acceptance.cjs dbb0bf6a076af31aba0ad57c08e0dbb9f25602c4
node --check "$W/commerce-161/paystack-provider-acceptance.cjs"
runuser -u postgres -- createdb --template=template0 "$DB"
CREATED=1
printf 'REVOKE CONNECT ON DATABASE :"db" FROM PUBLIC;\n' | runuser -u postgres -- psql -Xq -d postgres -v ON_ERROR_STOP=1 -v db="$DB"
for migration in commerce-159/schema.sql commerce-159/role.sql commerce-159/save-quote.sql commerce-160/cart-order.sql; do
 runuser -u postgres -- psql -Xq -d "$DB" -v ON_ERROR_STOP=1 < "$W/$migration"
done
runuser -u postgres -- psql -Xq -d "$DB" -v ON_ERROR_STOP=1 -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=false,fulfilment_enabled=false WHERE id=1'
echo 'Disposable database ready. Existing production payment and supplier settings unchanged.'
node "$W/commerce-161/paystack-provider-acceptance.cjs" "$DB"
