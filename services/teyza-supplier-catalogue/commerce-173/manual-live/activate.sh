#!/usr/bin/env bash
# Build 173 server-only manual fulfilment. No supplier reservations/debits.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 ]] || exit 1
op=${1:-}
[[ $op == enable || $op == pause || $op == verify ]] || exit 1
REF=${2:-}
[[ "$REF" =~ ^[a-f0-9]{40}$ ]] || exit 1
repo=https://raw.githubusercontent.com/Gatcheni2025/Business-lift
base="$repo/$REF/services/teyza-supplier-catalogue/commerce-173/manual-live"
tmp=$(mktemp -d /root/teyza-manual173-XXXXXX)
echo "Private record $tmp"
fetch(){
 curl --disable --proto '=https' --tlsv1.2 --retry 2 --max-time 45 --max-filesize 1048576 -fsS "$1" -o "$2"
 echo "$3  $2" | sha256sum -c --status -
}
fetch "$repo/4113da2bca61067c7e1004b5053ed5170a223e65/services/teyza-supplier-catalogue/commerce-173/install-173.sh" "$tmp/original" aafc91f47dccd8b00645d1090e6adbd9e01dfffb5a5940474de919b0bae96725
sed '/^case "${1:-}" in/,$d' "$tmp/original" > "$tmp/lib"
source "$tmp/lib"
exec 9>/run/teyza-domestic-173-install.lock
flock -n 9 || fail 'Another deployment in progress'
live="$NEW/commerce-173-live"
config="$POLICY_DIR/manual-risk.json"
printf '%s\n' '{"schema":173,"enabled":true,"policy":"teyza_manual_risk_v1","stockReserved":false,"shortfall":"teyza","unavailable":"refund"}' > "$tmp/config"
drop_content > "$tmp/old"
sed -e 's|/commerce-173/server.cjs|/commerce-173-live/server.cjs|' -e "s|payment-policy:$POLICY|payment-policy:$config|" "$tmp/old" > "$tmp/live"
cat > "$tmp/hashes" <<'SUM'
cad069c9c4d534bef76e69660f14c17538548acdc104a3f48d8964110c3d5c21  guest-cart.cjs
0000d65df23bf5f4e5308ebc634a1baef54c9e4c8ca760c3ac6b25b977a3084f  quote.cjs
0c6b42e431a77fe42c127712a36162cf0531c59d3544e1ececb7a27161e9494a  quote.test.cjs
6eba46a0ddd8b5ce28012fbbad3efa2fde23abdf58df35d763e95669695bb69c  server.cjs
0d6d4ecf4148fce2308a5bba1256b4c11bebfbadea6d0f9201105172491880ba  server.test.cjs
SUM
swap_unit(){
 local path
 path=$(mktemp "$DROP_DIR/.manual173-XXXXXX")
 install -m 0644 -o root -g root "$1" "$path"
 mv -Tf "$path" "$DROP"
}
restore(){
 pause_new_payments
 if ! drop_is_ours; then
  cmp -s "$DROP" "$tmp/live" || fail 'Other service configuration detected. Payments paused.'
  swap_unit "$tmp/old"
 fi
 systemctl daemon-reload
 systemctl restart "$HTTP"
 wait_health new
 echo 'New payments paused. Reconcile any previously issued references in the order desk.'
}
if [[ $op == pause ]]; then restore; exit; fi
assert_live(){
 root_file "$DROP"; cmp "$tmp/live" "$DROP"
 root_file "$config"; cmp "$config" "$tmp/config"
 [[ $(stat -c %a "$config") == 600 ]]
 root_dir "$live"
 while read -r hash name; do root_file "$live/$name"; done < "$tmp/hashes"
 (cd "$live"; sha256sum --status -c "$tmp/hashes")
 [[ $(systemctl show "$HTTP" -p ExecStart --value) == *"argv[]=$NODE $live/server.cjs ;"* ]]
 [[ $(systemctl show "$HTTP" -p User --value) == "$HTTP_USER" ]]
 [[ $(systemctl show "$HTTP" -p Group --value) == "$HTTP_GROUP" ]]
 assert_other_services
 margin_meta
 [[ $(acl_get) == "$(acl_grant_expected)" ]]
 margin_service_access
 projection_check service
}
check_api(){
 python3 -I -c 'import json,sys
x=json.load(sys.stdin)
assert x["ok"] is True and x["quoteSchema"]==173 and x["supplier"]=="gadgetgyz"
assert x["quoteEnabled"] is True and x["checkoutEnabled"] is (sys.argv[1]=="on")
assert x["paymentPolicy"]=="teyza_manual_risk_v1" and x["stockReserved"] is False
assert x["fulfilmentMode"]=="manual" and x["automaticSupplierDebits"] is False and x["deliveryMode"]=="address_and_basket"
print("Manual supplier checkout enabled:",x["checkoutEnabled"],"Stock reserved:",x["stockReserved"])' "$1"
}
verify_live(){
 deployment_record
 assert_live
 check_flags
 local_get "$LOCAL_API" | check_api on
 get "$API" | check_api on
 echo 'GADGETGYZ LIVE PAYSTACK ENABLED. Manual fulfilment. No test charge or supplier order.'
}
if [[ $op == verify ]]; then verify_live; exit; fi
preflight
verify_installed
[[ $(pg -c 'SELECT manual_fulfilment_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1') == t ]]
[[ $(cat "$(cat "$RECORD")/source-ref") == 4113da2bca61067c7e1004b5053ed5170a223e65 ]]
root_dir "$DROP_DIR"; root_dir "$POLICY_DIR"
if [[ -e "$live" || -L "$live" ]]; then
 root_dir "$live"
 (cd "$live"; sha256sum --status -c "$tmp/hashes")
else
 stage=$(mktemp -d "$NEW/.stage173-XXXXXX")
 while read -r hash name; do
  fetch "$base/$name" "$stage/$name" "$hash"
  chmod 0644 "$stage/$name"
  "$NODE" --check "$stage/$name"
 done < "$tmp/hashes"
 chmod 0755 "$stage"
 mv -T "$stage" "$live"
fi
offline_spawn_probe "$live"
offline_node "$live" --test "$live/server.test.cjs"
if [[ -e "$config" || -L "$config" ]]; then
 root_file "$config"; cmp "$tmp/config" "$config"
else
 install -m 0600 "$tmp/config" "$config"
fi
verify_installed
cp -p "$DROP" "$tmp/previous.conf"
trap 'rc=$?; trap - EXIT INT TERM; echo "Activation failed, restoring quote service"; restore; exit "$rc"' EXIT
trap 'exit 1' INT TERM
swap_unit "$tmp/live"
systemctl daemon-reload
systemctl restart "$HTTP"
for i in {1..20}; do
 if local_get "$LOCAL_API" 2>/dev/null | check_api off >/dev/null 2>&1; then break; fi
 sleep 1
done
assert_live
assert_paused
local_get "$LOCAL_API" | check_api off
get "$API" | check_api off
[[ $(pg -c 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true, live_payments_enabled=true WHERE id=1 AND manual_fulfilment_enabled AND NOT fulfilment_enabled AND NOT checkout_enabled AND NOT live_payments_enabled RETURNING checkout_enabled AND live_payments_enabled') == t ]]
verify_live
trap - EXIT INT TERM
