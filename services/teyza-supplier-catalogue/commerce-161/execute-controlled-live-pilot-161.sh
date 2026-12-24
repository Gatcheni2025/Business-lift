#!/usr/bin/env bash
# One explicitly approved real Paystack payment and one capped supplier order.
# No public production checkout activation. Preserve actual financial records.
set -euo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat
[[ "$EUID" = 0 && "$#" = 3 && "$1" =~ ^[a-f0-9]{40}$ && "$2" =~ ^/root/teyza-paid-pilot-161-[A-Za-z0-9]{6}$ && "$3" =~ ^[1-9][0-9]{2,6}$ ]]
REF="$1"; P="$2"; AMOUNT="$3"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-supplier-catalogue"
test -d "$P"; test ! -L "$P"; test "$(stat -c '%u:%a' "$P")" = 0:700
for file in plan.json quote.json; do test -f "$P/$file"; test ! -L "$P/$file"; test "$(stat -c '%u:%a' "$P/$file")" = 0:600; done
for file in live-payment-reference.json pilot-database.txt approved-delivery.json quote-before-payment.json; do
 if test -e "$P/$file" || test -L "$P/$file"; then echo 'Pilot already prepared or attempted. Reconcile the private evidence; do not start a duplicate.'; exit 1; fi
done
test "$(runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
test -f /opt/teyza-registration-payment/private/paystack-secret
test ! -L /opt/teyza-registration-payment/private/paystack-secret
test "$(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-secret)" = 0:600
W=$(mktemp -d /tmp/teyza-controlled-pilot-161-XXXXXX)
DB=""
cleanup(){
 rc=$?
 if [[ -n "$DB" ]]; then
  runuser -u postgres -- psql -Xq -d "$DB" -v ON_ERROR_STOP=1 -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false,fulfilment_enabled=false WHERE id=1' || true
  echo "Durable private pilot database retained: $DB"
 fi
 rm -rf -- "$W"
 echo "Private pilot evidence retained: $P"
 if [[ "$rc" != 0 && -f "$P/live-payment-reference.json" ]]; then echo 'Do not start another payment. Reconcile the recorded reference first.'; fi
}
trap cleanup EXIT
chmod 0755 "$W"
mkdir -m 0755 "$W/commerce-159" "$W/commerce-160" "$W/commerce-161"
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
 chmod 0644 "$W/$1"
}
fetch commerce-159/schema.sql 71573c41536188eb2b1d5151bd68893bdb1dd467
fetch commerce-159/role.sql 56649f6e02b2bab70620b735cfdc0b91716bd313
fetch commerce-159/save-quote.sql ecda576164ec0352afe92e838e50087bf52bccf7
fetch commerce-160/cart-order.sql 7ddd90879a606d5dd72e5bec1fb1f3cfa46f39de
fetch commerce-161/fulfilment-journal.sql 600953637d843e7cf5fe0986e9e0b5132ba33ea6
fetch commerce-159/paystack-supplier-159.cjs dcaac609f0a5990b920469a7dbb7759d1a7293cd
fetch commerce-159/cj-live-fulfilment-159.cjs b2dc225e8356cda13dbe9ec31cb7421e0ac4cd6e
fetch commerce-159/cj-sandbox-fulfilment-159.cjs 5874d06be725ae64c8b0356008082e0f80d06495
fetch commerce-159/pricing.cjs 8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9
fetch commerce-159/delivery.cjs 0aca64bd56a1e43fde41c1c44bb74befd20c5c96
fetch commerce-159/checkout-quote.cjs e23737711bdb1dac3ad0336e4328025a6c7db5a6
fetch commerce-160/cart-quote.cjs 8d891e095f00eb593749ea16471565c27062a4e1
fetch commerce-161/cj-provider-acceptance.cjs f64e2680f415312c2f6831a2b75c5426561bda28
fetch commerce-161/paid-pilot-preflight.cjs 7c4f13c417f2c1d269da73e3ea672df8dd8fc53f
fetch commerce-161/controlled-live-pilot.cjs 3a5cfeda0887bb3fa22baa3397afee2a6c7bab93
fetch commerce-161/controlled-live-pilot.test.cjs 1439de7a17e41b0b34aa29b0cc809c13b78cf8b4
node --test "$W/commerce-161/controlled-live-pilot.test.cjs"
# Recheck current SKU and carrier immediately. Never charge above the approved
# amount; stop before any actual order or payment if the fresh proposal rises.
runuser -u teyza-cj-pilot -- env -i PATH=/usr/bin:/bin /usr/bin/node "$W/commerce-161/paid-pilot-preflight.cjs" read < "$P/plan.json" > "$P/quote-before-payment.json"
python3 -I - "$P" "$AMOUNT" <<'PY'
import json,sys,pathlib,getpass,re
p=pathlib.Path(sys.argv[1]);amount=int(sys.argv[2])
old=json.loads((p/'quote.json').read_text());q=json.loads((p/'quote-before-payment.json').read_text())
assert amount==old['proposedPilotCustomerChargeCents'] and q['proposedPilotCustomerChargeCents']<=amount and q['supplierPayableUsdCents']<=1500 and q['pilotId']==old['pilotId'],'The live amount changed; stop before payment.'
print('This is one REAL pilot. Complete only your own authorised Paystack payment. Supplier will be debited only after verification, up to the fresh quote (never more than USD 15).')
print(f"Product: {q['productTitle']}; approved Paystack charge: R{amount/100:.2f}; fresh CJ supplier total: USD {q['supplierPayableUsdCents']/100:.2f}; actual duties not assessed.")
print(f"Delivery postcode: {q['postalCode']}. Enter delivery details privately (typing is hidden).")
def field(label,optional=False):
 v=getpass.getpass(label).strip()
 if not v and not optional: raise SystemExit('Required delivery field missing.')
 return v
recipient=field('Recipient full name: ')
phone=field('Recipient ZA phone (+27 or 0...): ')
if re.fullmatch(r'0[1-9][0-9]{8}',phone):phone='+27'+phone[1:]
assert re.fullmatch(r'\+27[1-9][0-9]{8}',phone),'Invalid ZA phone.'
line1=field('Street address and number: ')
line2=field('Unit/suburb (optional): ',True)
city=field('City: ')
province=field('Province (full name, e.g. KwaZulu-Natal): ')
email=field('Paystack payer email you control: ')
assert re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email),'Invalid email.'
phrase=f'AUTHORISE R{amount/100:.2f} AND USD15 CAP'
print(f"By confirming, you authorise one real test purchase to that address, necessary delivery data shared with CJ, and Teyza covering import/returns. Type exactly: {phrase}")
with open('/dev/tty','r') as tty: entered=tty.readline().strip()
assert entered==phrase,'Pilot not approved; no payment was initiated.'
with (p/'approved-delivery.json').open('x') as f:json.dump({'email':email,'operatorApproved':True,'consentToActualDelivery':True,'address':{'recipient':recipient,'phone':phone,'line1':line1,'line2':line2,'city':city,'province':province,'postalCode':q['postalCode'],'country':'ZA'}},f)
PY
node - "$P" "$AMOUNT" "$W" <<'JS'
const fs=require('fs'),p=process.argv[2],amount=Number(process.argv[3]),{validateApproved}=require(process.argv[4]+'/commerce-161/controlled-live-pilot.cjs');
const read=f=>JSON.parse(fs.readFileSync(p+'/'+f,'utf8'));
validateApproved(read('quote.json'),read('quote-before-payment.json'),read('approved-delivery.json'),amount);
console.log('Private delivery and exact live amount confirmed.')
JS
DB="teyza_supplier_livepilot_$(openssl rand -hex 6)"
[[ "$DB" =~ ^teyza_supplier_livepilot_[a-f0-9]{12}$ ]]
runuser -u postgres -- createdb --template=template0 "$DB"
printf '%s\n' "$DB" > "$P/pilot-database.txt"
printf 'REVOKE CONNECT ON DATABASE :"db" FROM PUBLIC;\n' | runuser -u postgres -- psql -Xq -d postgres -v ON_ERROR_STOP=1 -v db="$DB"
for f in commerce-159/schema.sql commerce-159/role.sql commerce-159/save-quote.sql commerce-160/cart-order.sql commerce-161/fulfilment-journal.sql; do
 runuser -u postgres -- psql -Xq -d "$DB" -v ON_ERROR_STOP=1 < "$W/$f"
done
runuser -u postgres -- psql -Xq -d "$DB" -v ON_ERROR_STOP=1 -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,fulfilment_enabled=true WHERE id=1'
node "$W/commerce-161/controlled-live-pilot.cjs" "$P" "$DB" "$AMOUNT"
test "$(runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 -c 'SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')" = t
