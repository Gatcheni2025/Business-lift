#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$EUID" = 0 && "$#" = 3 && "$1" =~ ^[a-f0-9]{40}$ && "$3" =~ ^[A-Za-z0-9_-]{1,80}$ ]] || exit 1
REF="$1"; REPORT="$2"; SKU="$3"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
systemctl is-active --quiet teyza-supplier-http-161.service
systemctl is-active --quiet teyza-cj-quote-161.service
test "$(runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
read -r -p 'Pilot delivery postal code [4001]: ' POSTAL </dev/tty
POSTAL=${POSTAL:-4001}
[[ "$POSTAL" =~ ^[0-9]{4}$ && "$POSTAL" != 0000 ]]
W=$(mktemp -d /tmp/teyza-paid-pilot-161-XXXXXX)
P=$(mktemp -d /root/teyza-paid-pilot-161-XXXXXX)
trap 'rm -rf -- "$W"; echo "Private pilot quote plan: $P"' EXIT
chmod 0755 "$W"
mkdir -m 0755 "$W/commerce-159" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 30 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
 chmod 0644 "$W/$1"
}
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 5874d06be725ae64c8b0356008082e0f80d06495
fetch commerce-161/cj-provider-acceptance.cjs f64e2680f415312c2f6831a2b75c5426561bda28
fetch commerce-161/paid-pilot-preflight.cjs 7c4f13c417f2c1d269da73e3ea672df8dd8fc53f
fetch commerce-161/paid-pilot-preflight.test.cjs d8aa4b1e551a1bd7c6d1ff181515092d632a7591
node --test "$W/commerce-161/paid-pilot-preflight.test.cjs"
node "$W/commerce-161/paid-pilot-preflight.cjs" prepare "$REPORT" "$POSTAL" "$SKU" > "$P/plan.json"
runuser -u teyza-cj-pilot -- env -i PATH=/usr/bin:/bin /usr/bin/node "$W/commerce-161/paid-pilot-preflight.cjs" read < "$P/plan.json" > "$P/quote.json"
node - "$P/quote.json" <<'JS'
const fs=require('fs'),q=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
if(q.finalChargeApproved!==false||q.livePaymentInitialized!==false||q.actualSupplierOrderCreated!==false||q.supplierPayableUsdCents>1500)process.exit(1);
console.log(JSON.stringify({product:q.productTitle,sku:q.sku,postalCode:q.postalCode,quantity:1,stock:q.directStock,unitUsd:q.supplierUnitUsdCents/100,freightUsd:q.supplierFreightUsdCents/100,supplierTotalUsd:q.supplierPayableUsdCents/100,maxSupplierDebitUsd:15,transitDays:q.transitDays,quotedAt:q.quotedAt,fxBudgetRandPerUSD:q.fxBudgetCentsPerUSD/100,proposedImportReserveRand:q.merchantImportReserveCents/100,proposedOneTimeLivePaystackChargeRand:q.proposedPilotCustomerChargeCents/100,actualDutiesConfirmed:false,finalChargeApproved:false,paymentInitiated:false,orderCreated:false}));
JS
echo 'READ-ONLY LIVE QUOTE READY; NO PAYMENT OR ORDER CREATED. FINAL CHARGE APPROVAL REQUIRED.'
