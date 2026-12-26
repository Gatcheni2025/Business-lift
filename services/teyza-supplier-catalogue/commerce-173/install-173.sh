#!/usr/bin/env bash
# GadgetGyz 173 quote-only release. No payment or supplier order is enabled here.
# This installer changes only the supplier HTTP service and its two new-payment
# admission flags. Existing manual order desk, payment reconciliation, nginx,
# stock/margin timers and unrelated services are deliberately untouched.
set -Eeuo pipefail
umask 077
export SYSTEMD_PAGER=cat PAGER=cat LC_ALL=C
unset NODE_OPTIONS NODE_PATH

NODE=/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node
HTTP=teyza-supplier-http-161.service
QUEUE=teyza-supplier-queue-161.service
LOCAL=teyza-commerce.service
GG=teyza-gadgetgyz-163.service
HTTP_USER=teyza_supplier_http
HTTP_GROUP=teyza-supplier-quote
OLD_ROOT=/opt/teyza-domestic-165
NEW_ROOT=/opt/teyza-domestic-173
OLD="$OLD_ROOT/teyza-supplier-catalogue"
NEW="$NEW_ROOT/teyza-supplier-catalogue"
POLICY_DIR=/etc/teyza-supplier-173
POLICY="$POLICY_DIR/payment-policy.json"
RECORD="$POLICY_DIR/install-record"
DROP_DIR="/etc/systemd/system/$HTTP.d"
DROP="$DROP_DIR/zzzz-teyza-173-quote-only.conf"
STOCK=/var/lib/teyza-gadgetgyz-163/checkout/stock.json
MARGIN_DIR=/var/lib/teyza-margin170
PRICES=$MARGIN_DIR/prices.json
DASHBOARD=$MARGIN_DIR/dashboard.html
ROUTE=/api/commerce/v1/supplier-checkout
API="https://teyza.co.za$ROUTE"
LOCAL_API="http://127.0.0.1:18799$ROUTE"
POLICY_JSON='{"schema":173,"enabled":false}'
NEW_RUNTIME_FILES=(guest-cart.cjs quote.cjs server.cjs quote.test.cjs server.test.cjs)
W=''
SWITCH_STARTED=0
DROP_WRITTEN=0
INSTALL_DONE=0
STAGE=''
LOCAL_PID=''
QUEUE_PID=''
ACL_CHANGED=0

fail(){ printf '%s\n' "STOPPED: $*" >&2; exit 1; }
require_root(){ [[ $EUID == 0 ]] || fail 'Run via sudo on the Teyza VPS.'; }
pg(){ runuser -u postgres -- psql -XqAt -d teyza_staff -v ON_ERROR_STOP=1 "$@"; }
get(){ curl --disable --proto '=https' --tlsv1.2 -fsS --max-time 15 "$1"; }
local_get(){ curl --disable --proto '=http' -fsS --max-time 5 "$1"; }
root_file(){
  local f="$1"
  [[ -f "$f" && ! -L "$f" && $(stat -c '%u' "$f") == 0 ]] || fail "Expected root-owned non-symlink file: $f"
  local m
  m=$(stat -c '%a' "$f")
  (( (8#$m & 8#022) == 0 )) || fail "Unsafe file permission: $f"
}
root_dir(){
  local d="$1"
  [[ -d "$d" && ! -L "$d" && $(stat -c '%u' "$d") == 0 ]] || fail "Expected root-owned non-symlink directory: $d"
  local m
  m=$(stat -c '%a' "$d")
  (( (8#$m & 8#022) == 0 )) || fail "Unsafe directory permission: $d"
}
# runuser preserves the SSH caller's working directory. A service UID may
# execute Node itself but fail to spawn the isolated test child (EACCES) if
# that inherited home directory is not traversable. Choose an audited working
# directory before dropping privilege, not a weaker Node test isolation mode.
offline_node(){
  local work="$1"; shift
  root_dir "$work"
  [[ $(realpath -- "$work") == "$work" ]] || fail 'Noncanonical offline working directory'
  runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -x "$work" || fail 'Supplier service cannot traverse offline working directory'
  (cd -- "$work" && runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- env -i PATH=/usr/bin:/bin "$NODE" "$@")
}
offline_spawn_probe(){
  offline_node "$1" -e '
const {spawnSync}=require("node:child_process");
const result=spawnSync(process.execPath,["-e","process.stdout.write(\"supplier-offline-child-ok\")"],{encoding:"utf8",timeout:5000});
if(result.error||result.status!==0||result.stdout!=="supplier-offline-child-ok"){
 console.error("Offline node child spawn failed:",result.error?.code||result.status);
 process.exitCode=1;
}else console.log("OFFLINE SUPPLIER NODE CHILD SPAWN VERIFIED.");
'
}
# Every executable dependency is copied, never symlinked, from known deployed
# 165 code. Two reviewed rates.cjs variants exist (before and after Bob Go).
# Any other change stops before payment flags or units are modified.
legacy_hashes(){
  cat <<'EOF'
0bf83bb90b9949b8b5add23fb0703d9467cda6c5 teyza-supplier-catalogue/catalogue.cjs
8ed57c49e26a5a4a76d43cd8b219bd1f9ce3e7e9 teyza-supplier-catalogue/commerce-159/pricing.cjs
0aca64bd56a1e43fde41c1c44bb74befd20c5c96 teyza-supplier-catalogue/commerce-159/delivery.cjs
e23737711bdb1dac3ad0336e4328025a6c7db5a6 teyza-supplier-catalogue/commerce-159/checkout-quote.cjs
51ae1db228ce41d270b53fdede56601acfe649d4 teyza-supplier-catalogue/commerce-159/paystack-supplier-159.cjs
c4a52dc63103bccc5bca3997289b1e035e6e0f8e teyza-supplier-catalogue/commerce-160/cart-quote.cjs
e2f7a0c485bccd8a79107069882a3cb11c8b7b50 teyza-supplier-catalogue/commerce-160/supplier-http.cjs
48d3d72f7727529b2a95902c807d9d3948bb9625 teyza-supplier-catalogue/commerce-160/pg-ledger.cjs
68842f848f6d0b6dd7b11e26228d2a97839fd0db teyza-supplier-catalogue/commerce-165/domestic.cjs
48fb6af6d47c716131c0ff9eb59bf58301feb19f teyza-supplier-catalogue/commerce-165/server.cjs
8fd7d49f3e415ef03246113a638d18cfefed39ed,9ecd134310073861581a6f844710be0c2f357934 teyza-supplier-catalogue/commerce-165/rates.cjs
ad502994406c4deaa9a30d1bb28ad2ee739066a7 teyza-vps-registration/commerce/courier-guy-quote-service.cjs
EOF
  if [[ -e "$OLD/commerce-165/bobgo.cjs" || -L "$OLD/commerce-165/bobgo.cjs" ]]; then
    printf '%s\n' '2326eff3fd3bdfadf4b300db1341559a21bce622 teyza-supplier-catalogue/commerce-165/bobgo.cjs'
  fi
}
verify_legacy(){
  local expected rel f actual mode="${1:-read}"
  root_dir "$OLD_ROOT"; root_dir "$OLD"
  while read -r expected rel; do
    f="$OLD_ROOT/$rel"
    root_file "$f"
    # No traversal through a symlinked intermediary directory.
    [[ $(realpath -- "$f") == "$f" ]] || fail "Noncanonical dependency: $rel"
    actual=$(git hash-object "$f")
    [[ ",$expected," == *",$actual,"* ]] || fail "Legacy source drift: $rel ($actual); review before updating."
    if [[ "$mode" == copy ]]; then
      [[ -n ${STAGE:-} ]] || fail "Missing staging path"
      install -d -m 0755 "$STAGE/${rel%/*}"
      install -o root -g root -m 0644 "$f" "$STAGE/$rel"
      [[ $(git hash-object "$STAGE/$rel") == "$actual" ]] || fail "Dependency copy mismatch: $rel"
      printf "%s  %s\n" "$(sha256sum "$STAGE/$rel" | cut -d " " -f1)" "$rel" >> "$W/legacy-staged.sha256"
    elif [[ "$mode" == compare ]]; then
      [[ -n ${STAGE:-} && -f "$STAGE/$rel" && $(git hash-object "$STAGE/$rel") == "$actual" ]] || fail "Legacy dependency changed since tests: $rel"
    fi
  done < <(legacy_hashes)
  # Bob Go-enabled rates import its code only if the credential exists.
  if [[ $(git hash-object "$OLD/commerce-165/rates.cjs") == 9ecd134310073861581a6f844710be0c2f357934 ]]; then
    root_file "$OLD/commerce-165/bobgo.cjs"
  fi
}
effective_runtime(){
  local which="$1" target
  if [[ "$which" == legacy ]]; then
    target="$OLD/commerce-165/server.cjs"
  else target="$NEW/commerce-173/server.cjs"; fi
  # This is a single exact effective ExecStart; do not inspect credential values.
  local exec
  exec=$(systemctl show "$HTTP" -p ExecStart --value)
  [[ "$exec" == *"argv[]=$NODE $target ;"* ]] || fail "Unexpected effective supplier HTTP command ($which)."
  [[ $(systemctl show "$HTTP" -p User --value) == "$HTTP_USER" ]] || fail 'Unexpected HTTP service user'
  [[ $(systemctl show "$HTTP" -p Group --value) == "$HTTP_GROUP" ]] || fail 'Unexpected HTTP service group'
}
health_assert(){
  # Accept JSON on stdin only. Never print entire health body or any data fields.
  python3 -I -c 'import json,sys
m=sys.argv[1];d=json.load(sys.stdin)
assert d.get("ok") is True and d.get("schema")==1
assert d.get("supplier")=="gadgetgyz" and d.get("fulfilmentMode")=="manual"
assert d.get("deliveryMode")=="address_and_basket" and d.get("automaticSupplierDebits") is False
if m in ("new","legacy_paused"): assert d.get("checkoutEnabled") is False
if m=="new":
 assert d.get("quoteSchema")==173 and d.get("quoteEnabled") is True
if m=="legacy": assert type(d.get("checkoutEnabled")) is bool
print("supplier health:",m,"quoteEnabled=",d.get("quoteEnabled",False),"checkoutEnabled=",d.get("checkoutEnabled"),"manual=True")' "$1"
}
health(){
  local mode="$1"
  local_get "$LOCAL_API" | health_assert "$mode"
  get "$API" | health_assert "$mode"
}
wait_health(){
  local mode="$1" i
  for i in $(seq 1 20); do
    if systemctl is-active --quiet "$HTTP" && health "$mode" >/dev/null 2>&1; then
      health "$mode"
      return 0
    fi
    sleep 1
  done
  echo 'Supplier endpoint did not reach the expected readiness.' >&2
  return 1
}
# Only the public retail-price file is required by supplier HTTP. 170 publishes
# it atomically as 0644 inside a teyza-cj-pilot-owned 2750 directory. A directory-only
# named traverse ACL survives replacements without exposing the 0640 dashboard.
acl_get(){ getfacl --omit-header --absolute-names --numeric -- "$MARGIN_DIR" | sed '/^$/d'; }
acl_base(){ printf 'user::rwx\ngroup::r-x\nother::---\n'; }
acl_grant_expected(){ printf 'user::rwx\nuser:%s:--x\ngroup::r-x\nmask::r-x\nother::---\n' "$(id -u "$HTTP_USER")"; }
margin_meta(){
  command -v getfacl >/dev/null && command -v setfacl >/dev/null || fail 'ACL utilities absent: install reviewed Ubuntu acl package separately; no changes made.'
  [[ -d "$MARGIN_DIR" && ! -L "$MARGIN_DIR" && $(stat -c '%u:%a' "$MARGIN_DIR") == "$(id -u teyza-cj-pilot):2750" ]] || fail 'Unexpected margin directory ownership/mode'
  [[ $(realpath -- "$MARGIN_DIR") == "$MARGIN_DIR" ]] || fail 'Noncanonical margin directory'
  local g f ng
  g=$(stat -c '%g' "$MARGIN_DIR")
  ng=$(ps -C nginx -o egid=,args= | awk '$2=="nginx:" && $3=="worker" && $4=="process" {print $1}' | sort -u)
  [[ "$ng" =~ ^[0-9]+$ && "$g" == "$ng" ]] || fail 'Margin group does not match actual nginx workers'
  [[ "$g" != "$(id -g "$HTTP_USER")" ]] || fail 'Unexpected private margin dashboard group'
  for f in "$PRICES" "$DASHBOARD"; do
    [[ -f "$f" && ! -L "$f" && $(stat -c '%u:%g' "$f") == "$(id -u teyza-cj-pilot):$g" ]] || fail 'Unexpected margin projection ownership'
  done
  [[ $(stat -c '%a' "$PRICES") == 644 && $(stat -c '%a' "$DASHBOARD") == 640 ]] || fail 'Unexpected margin projection mode'
  # Reject any extra ACL rather than altering its mask or broadening access.
  [[ $(getfacl --omit-header --absolute-names --numeric -- "$PRICES" | sed '/^$/d') == $'user::rw-\ngroup::r--\nother::r--' ]] || fail 'Unexpected public pricing ACL'
  [[ $(getfacl --omit-header --absolute-names --numeric -- "$DASHBOARD" | sed '/^$/d') == $'user::rw-\ngroup::r--\nother::---' ]] || fail 'Unexpected private dashboard ACL'
  [[ $(acl_get) == "$(acl_base)" || $(acl_get) == "$(acl_grant_expected)" ]] || fail 'Conflicting margin directory ACL; no permissions changed'
}
margin_service_access(){
  runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$PRICES" || return 1
  ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$DASHBOARD" || return 1
  ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$MARGIN_DIR" || return 1
  ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -w "$MARGIN_DIR" || return 1
  ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -w "$PRICES" || return 1
}
margin_preflight(){
  margin_meta
  # If the narrowly scoped permission is not installed yet, validate the
  # producer-owned projection as root without changing permissions. Stock still validates
  # under the actual service user separately.
  if [[ $(acl_get) == "$(acl_grant_expected)" ]]; then
    margin_service_access || fail 'Existing margin traverse ACL does not isolate dashboard and permit price reads'
    projection_check service
  else
    ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$MARGIN_DIR" || fail 'Unexpected existing margin directory read access'
    ! runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$DASHBOARD" || fail 'Unexpected private dashboard access'
    runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$STOCK" || fail 'Stock projection unreadable by service'
    projection_check root
    echo 'Margin projection verified as root; install requires one traverse-only supplier ACL (no dashboard access).'
  fi
}
margin_acl_install(){
  margin_meta
  acl_get > "$W/margin-acl.before"
  if [[ $(acl_get) == "$(acl_base)" ]]; then
    acl_grant_expected > "$W/margin-acl.installed"
    ACL_CHANGED=1
    setfacl -n -m "u:$(id -u "$HTTP_USER"):--x,m::r-x" -- "$MARGIN_DIR"
  else
    # An identical pre-existing named ACL is retained and never undone by us.
    cp "$W/margin-acl.before" "$W/margin-acl.installed"
  fi
  [[ $(acl_get) == "$(acl_grant_expected)" ]] || fail 'Unexpected applied margin ACL'
  margin_service_access || fail 'Supplier service price isolation check failed'
  projection_check service
  echo 'MARGIN RETAIL PRICE ACCESS VERIFIED: traverse-only, private dashboard unreadable, writes denied.'
}
margin_acl_restore(){
  local prior="$1"
  [[ -f "$prior/margin-acl.before" && -f "$prior/margin-acl.installed" ]] || return 1
  [[ $(cat "$prior/margin-acl.before") == "$(cat "$prior/margin-acl.installed")" ]] && return 0
  [[ $(cat "$prior/margin-acl.before") == "$(acl_base)" && $(cat "$prior/margin-acl.installed") == "$(acl_grant_expected)" ]] || return 1
  [[ -d "$MARGIN_DIR" && ! -L "$MARGIN_DIR" && $(realpath -- "$MARGIN_DIR") == "$MARGIN_DIR" && $(stat -c '%u:%a' "$MARGIN_DIR") == "$(id -u teyza-cj-pilot):2750" ]] || return 1
  [[ $(acl_get) == "$(acl_base)" ]] && return 0
  [[ $(acl_get) == "$(acl_grant_expected)" ]] || return 1
  # Only the known installer-created entry and mask are removed. Use -b only
  # after exact ACL equality; it cannot strip someone else's named entries.
  setfacl -b -- "$MARGIN_DIR" || return 1
  [[ $(acl_get) == "$(acl_base)" ]]
}
# The projected stock/pricing files contain no customer address or payment data.
# Read exactly the approved projections under the real service identity, never
# private supplier feed credentials. Report counts and expiry only.
projection_check(){
  local -a read_cmd=(python3 -I - "$STOCK" "$PRICES")
  if [[ ${1:-service} == service ]]; then read_cmd=(runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- "${read_cmd[@]}"); fi
  "${read_cmd[@]}" <<'PY' 
import os,stat,sys,json,datetime
def read(p,limit):
 fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
 with os.fdopen(fd,'rb') as f:
  st=os.fstat(f.fileno())
  assert stat.S_ISREG(st.st_mode) and not st.st_mode & 0o022 and st.st_size<=limit,p
  data=f.read(limit+1)
 assert len(data)<=limit
 return json.loads(data)
now=datetime.datetime.now(datetime.timezone.utc)
s=read(sys.argv[1],48*1024*1024)
p=read(sys.argv[2],3*1024*1024)
assert isinstance(s.get('products'),list) and len(s['products'])>0
assert type(s.get('start')) in (int,float) and type(s.get('end')) in (int,float)
assert s['start']<=now.timestamp()*1000<s['end'] and s['end']-s['start']<=1800000
assert p.get('schema')==170 and p.get('currency')=='ZAR'
parse=lambda v:datetime.datetime.fromisoformat(v.replace('Z','+00:00'))
start,end=parse(p['generatedAt']),parse(p['validUntil'])
assert start<=now<end and 0<(end-start).total_seconds()<=600
entries=p.get('entries')
assert isinstance(entries,list) and len(entries)>0
assert all(type(x) is dict and x.get('marginVerified') is True and x.get('minimumBps')==700 for x in entries)
ids={x.get('id') for x in entries}
assert len(ids)==len(entries) and len(ids.intersection(x.get('id') for x in s['products']))>0
print('fresh projections: stock=',len(s['products']),'approved prices=',len(entries),'price expiry=',end.isoformat())
PY
}
flags_read(){
  # Explicit read-only transaction; never return rows with PII/order IDs.
  pg <<'SQL'
BEGIN READ ONLY;
SELECT count(*)=1 AND NOT coalesce(bool_or(fulfilment_enabled),true) FROM teyza_supplier_commerce.settings WHERE id=1;
SELECT json_build_object('checkoutEnabled',checkout_enabled,'livePaymentsEnabled',live_payments_enabled,'manualFulfilmentEnabled',manual_fulfilment_enabled,'automaticFulfilmentEnabled',fulfilment_enabled) FROM teyza_supplier_commerce.settings WHERE id=1;
SELECT json_build_object('pendingLivePayments',count(*) FILTER (WHERE state IN ('initializing','checkout_open','payment_unknown')),'liveVerifiedPayments',count(*) FILTER (WHERE verified_at IS NOT NULL)) FROM teyza_supplier_commerce.payments WHERE environment='live';
COMMIT;
SQL
}
check_flags(){
  local out
  out=$(flags_read)
  [[ $(head -n1 <<<"$out") == t ]] || fail 'Unexpected supplier settings or automatic fulfilment enabled'
  tail -n+2 <<<"$out"
}
assert_paused(){
  [[ $(pg -c 'BEGIN READ ONLY; SELECT NOT checkout_enabled AND NOT live_payments_enabled AND NOT fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1; COMMIT;') == t ]] || fail 'New supplier payment flags are not paused'
}
pause_new_payments(){
  # Only the two supplier admission flags change. Existing amounts, rows and
  # manual fulfilment state are never edited. A late verified payment becomes
  # paid_review, so an operator must reconcile it without charging it again.
  local result
  result=$(pg <<'SQL'
BEGIN;
SELECT count(*)=1 AND NOT coalesce(bool_or(fulfilment_enabled),true) FROM teyza_supplier_commerce.settings WHERE id=1;
UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false
WHERE id=1 AND NOT fulfilment_enabled RETURNING NOT checkout_enabled AND NOT live_payments_enabled;
COMMIT;
SQL
)
  [[ "$result" == $'t\nt' ]] || fail 'Could not confirm targeted supplier payment pause'
  assert_paused
}
drop_content(){
  cat <<EOF
[Service]
WorkingDirectory=$NEW
ExecStart=
ExecStart=$NODE $NEW/commerce-173/server.cjs
LoadCredential=payment-policy:$POLICY
ReadOnlyPaths=$MARGIN_DIR
EOF
}
drop_is_ours(){
  [[ -f "$DROP" && ! -L "$DROP" && $(stat -c '%u' "$DROP") == 0 ]] && cmp -s "$DROP" <(drop_content)
}
policy_is_off(){
  [[ -f "$POLICY" && ! -L "$POLICY" && $(stat -c '%u:%a' "$POLICY") == 0:600 ]] && cmp -s "$POLICY" <(printf '%s\n' "$POLICY_JSON")
}
assert_other_services(){
  systemctl is-active --quiet "$QUEUE"
  systemctl is-active --quiet "$LOCAL"
  systemctl is-active --quiet teyza-gadgetgyz-163.timer
  local q l
  q=$(systemctl show "$QUEUE" -p MainPID --value); l=$(systemctl show "$LOCAL" -p MainPID --value)
  [[ "$q" =~ ^[0-9]+$ && "$l" =~ ^[0-9]+$ && "$q" -gt 1 && "$l" -gt 1 ]] || fail 'Expected running queue and local commerce processes'
  if [[ -n "$QUEUE_PID" && "$q" != "$QUEUE_PID" ]] || [[ -n "$LOCAL_PID" && "$l" != "$LOCAL_PID" ]]; then
    fail 'Queue or Local service restarted; review independently. This installer does not restart them.'
  fi
  QUEUE_PID="$q"; LOCAL_PID="$l"
  local_get http://127.0.0.1:18800/health | python3 -I -c 'import json,sys;assert json.load(sys.stdin).get("manualQueueReady") is True'
  local_get http://127.0.0.1:18791/api/commerce/v1/health >/dev/null
}
preflight(){
  require_root
  command -v git >/dev/null; command -v python3 >/dev/null
  [[ -x "$NODE" ]] || fail 'Pinned Node runtime missing'
  [[ $(systemctl show "$GG" -p User --value) == teyza-cj-pilot ]] || fail 'Unexpected GadgetGyz refresh service user'
  root_file "/etc/systemd/system/$HTTP"
  [[ $(systemctl show "$HTTP" -p FragmentPath --value) == "/etc/systemd/system/$HTTP" ]] || fail 'Unexpected supplier service fragment'
  [[ $(stat -c '%u:%a' /opt/teyza-registration-payment/private/paystack-secret) == 0:600 && ! -L /opt/teyza-registration-payment/private/paystack-secret ]] || fail 'Existing protected Paystack credential metadata differs'
  root_file /etc/teyza-supplier-http-161.env
  systemctl is-active --quiet "$HTTP"
  assert_other_services
  check_flags
  if drop_is_ours; then
    effective_runtime new
    policy_is_off || fail 'Payment policy is not the exact OFF policy'
    deployment_record
    assert_paused
    health new
  else
    [[ ! -e "$DROP" && ! -L "$DROP" ]] || fail 'Conflicting 173 drop-in; no files modified'
    effective_runtime legacy
    health legacy
  fi
  verify_legacy
  offline_spawn_probe "$OLD"
  margin_preflight
  nginx -t
  echo 'READ-ONLY PREFLIGHT PASSED: no payment, supplier call, flags, service or file changes.'
}
manifest_validate(){
  local manifest="$1"
  python3 -I - "$manifest" "${NEW_RUNTIME_FILES[@]}" <<'PY'
import re,sys,pathlib
p=pathlib.Path(sys.argv[1]); expected=set(sys.argv[2:])
assert p.stat().st_size<4096
seen={}
for line in p.read_text(encoding='ascii').splitlines():
 m=re.fullmatch(r'([a-f0-9]{64})  ([a-z0-9.-]+)',line)
 assert m and m[2] in expected and m[2] not in seen,'Unexpected deployment manifest entry'
 seen[m[2]]=m[1]
assert set(seen)==expected,'Missing deployment manifest files'
for name,digest in sorted(seen.items()):print(digest,name)
PY
}
# Restore legacy *runtime* only; never reopen its new-payment path.
# In the unlikely event the DB cannot be confirmed paused, leave the HTTP
# service stopped rather than inadvertently exposing the old checkout route.
restore_paused_legacy(){
  if ! systemctl stop "$HTTP"; then
    (pause_new_payments) || echo 'URGENT: payment pause also failed, investigate immediately.' >&2
    echo 'Supplier service could not be stopped; new-payment flags checked/paused where possible. Review service before restarting.' >&2
    return 1
  fi
  if ! (pause_new_payments); then
    echo 'URGENT: unable to verify supplier payment pause; HTTP left stopped. Existing queue and records retained.' >&2
    return 1
  fi
  if [[ -e "$DROP" || -L "$DROP" ]]; then
    drop_is_ours || { echo 'Unexpected drop-in content; HTTP left stopped for review.' >&2; return 1; }
    rm -- "$DROP" || return 1
  fi
  systemctl daemon-reload || return 1
  if ! (effective_runtime legacy); then
    echo 'Unexpected fallback command; HTTP left stopped.' >&2; return 1
  fi
  assert_paused
  systemctl start "$HTTP" || return 1
  wait_health legacy_paused || return 1
  assert_other_services
  echo 'Legacy verification/webhook/reconciliation service restored, NEW supplier payments PAUSED. No flags re-enabled.'
}
cleanup(){
  local rc=$?
  trap - EXIT ERR
  if [[ $rc != 0 ]]; then
    set +e
    if [[ $SWITCH_STARTED == 1 && $INSTALL_DONE == 0 ]]; then
      echo 'Activation failed; restoring supplier runtime with new payments paused.' >&2
      if ! (restore_paused_legacy); then
        echo 'URGENT: automatic fallback incomplete; check supplier service. Do not restore payment flags blindly.' >&2
      fi
    fi
    if [[ $ACL_CHANGED == 1 && $INSTALL_DONE == 0 ]]; then
      (margin_acl_restore "$W") || echo 'URGENT: margin ACL restoration blocked by drift; review private record, do not remove broad ACL.' >&2
    fi
    [[ -z "$W" ]] || printf 'Private deployment record: %s\n' "$W"
  fi
  exit "$rc"
}
install_quote(){
  require_root
  local ref="${1:-}" manifest_sha="${2:-}"
  [[ $# == 2 && "$ref" =~ ^[a-f0-9]{40}$ && "$manifest_sha" =~ ^[a-f0-9]{64}$ ]] || fail 'install requires reviewed commit SHA and SHA256 of deployment-manifest.sha256'
  exec 9>/run/teyza-domestic-173-install.lock
  flock -n 9 || fail 'Another supplier installation is running'
  preflight
  [[ ! -e "$NEW_ROOT" && ! -L "$NEW_ROOT" && ! -e "$POLICY_DIR" && ! -L "$POLICY_DIR" && ! -e "$DROP" && ! -L "$DROP" ]] || fail 'Existing deployment detected; use verify or rollback, do not overwrite.'
  [[ ! -L "$DROP_DIR" && (! -e "$DROP_DIR" || -d "$DROP_DIR") ]] || fail 'Unexpected drop-in directory'
  W=$(mktemp -d /root/teyza-domestic-173-XXXXXXXX)
  trap cleanup EXIT
  trap 'echo "Installation check failed at line $LINENO" >&2' ERR
  STAGE=$(mktemp -d /opt/.teyza-domestic-173-stage-XXXXXXXX)
  chmod 0755 "$STAGE"
  local base="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$ref/services/teyza-supplier-catalogue/commerce-173"
  curl --disable --proto '=https' --tlsv1.2 --retry 2 -fsS --max-time 30 --max-filesize 4096 "$base/deployment-manifest.sha256" -o "$W/deployment-manifest.sha256"
  [[ $(sha256sum "$W/deployment-manifest.sha256" | cut -d ' ' -f1) == "$manifest_sha" ]] || fail 'Deployment manifest digest mismatch'
  manifest_validate "$W/deployment-manifest.sha256" >"$W/manifest.validated"
  : > "$W/legacy-staged.sha256"
  verify_legacy copy
  install -d -m 0755 "$STAGE/teyza-supplier-catalogue/commerce-173"
  local digest name target
  while read -r digest name; do
    target="$STAGE/teyza-supplier-catalogue/commerce-173/$name"
    curl --disable --proto '=https' --tlsv1.2 --retry 2 -fsS --max-time 30 --max-filesize 1048576 "$base/$name" -o "$target"
    [[ $(sha256sum "$target" | cut -d ' ' -f1) == "$digest" ]] || fail "Source digest mismatch: $name"
    chmod 0644 "$target"
    "$NODE" --check "$target"
  done <"$W/manifest.validated"
  # Offline fixture tests only, as unprivileged user with no service credentials.
  # No live supplier or Paystack call is run by installer.
  local test_file="$STAGE/teyza-supplier-catalogue/commerce-173/server.test.cjs"
  root_file "$test_file"
  runuser -u "$HTTP_USER" -g "$HTTP_GROUP" -- test -r "$test_file" || fail 'Supplier service cannot read staged fixtures'
  offline_spawn_probe "$STAGE"
  offline_node "$STAGE" --test "$test_file"
  margin_acl_install
  verify_legacy compare
  effective_runtime legacy
  assert_other_services
  check_flags > "$W/original-settings-and-counts.txt"
  cp --preserve=all "/etc/systemd/system/$HTTP" "$W/http.original"
  drop_content > "$W/drop-in.expected"
  printf '%s\n' "$ref" > "$W/source-ref"
  printf '%s\n' "$manifest_sha" > "$W/source-manifest-sha256"
  # No overwrite: stage as a single atomic rename on the same filesystem.
  [[ ! -e "$NEW_ROOT" && ! -L "$NEW_ROOT" ]] || fail 'Target unexpectedly appeared'
  mv -T -- "$STAGE" "$NEW_ROOT"
  STAGE=''
  install -d -o root -g root -m 0700 "$POLICY_DIR"
  printf '%s\n' "$POLICY_JSON" > "$POLICY"
  chmod 0600 "$POLICY"
  printf '%s\n' "$W" > "$RECORD"
  chmod 0600 "$RECORD"
  policy_is_off || fail 'Failed to install exact OFF policy'
  deployment_record
  # Stop the legacy listener before changing flags to remove any new claim
  # race with old clients. Preserve all already-issued Paystack references.
  SWITCH_STARTED=1
  systemctl stop "$HTTP"
  pause_new_payments
  if [[ ! -d "$DROP_DIR" ]]; then install -d -o root -g root -m 0755 "$DROP_DIR"; fi
  root_dir "$DROP_DIR"
  [[ ! -e "$DROP" && ! -L "$DROP" ]] || fail 'Conflicting drop-in appeared'
  install -o root -g root -m 0644 "$W/drop-in.expected" "$DROP"
  DROP_WRITTEN=1
  drop_is_ours || fail 'New drop-in verification failed'
  systemctl daemon-reload
  effective_runtime new
  systemctl start "$HTTP"
  wait_health new
  assert_paused
  assert_other_services
  nginx -t
  INSTALL_DONE=1
  trap - EXIT ERR
  printf 'GADGETGYZ 173 QUOTE-ONLY READY. No customer payment or supplier order initialized.\nPrivate deployment record: %s\n' "$W"
  echo 'Pending/late verified payments remain available to the manual order desk; reconcile paid_review without duplicate charges.'
}
deployment_record(){
  root_file "$RECORD"
  local prior ref manifest_sha digest name target
  prior=$(cat "$RECORD")
  [[ "$prior" =~ ^/root/teyza-domestic-173-[a-zA-Z0-9]+$ ]] || fail 'Invalid private deployment record'
  root_dir "$prior"; root_dir "$NEW_ROOT"; root_dir "$NEW"
  root_file "$prior/source-ref"; root_file "$prior/source-manifest-sha256"
  root_file "$prior/deployment-manifest.sha256"; root_file "$prior/legacy-staged.sha256"
  ref=$(cat "$prior/source-ref"); manifest_sha=$(cat "$prior/source-manifest-sha256")
  [[ "$ref" =~ ^[a-f0-9]{40}$ && "$manifest_sha" =~ ^[a-f0-9]{64}$ ]] || fail 'Invalid deployment pin'
  [[ $(sha256sum "$prior/deployment-manifest.sha256" | cut -d ' ' -f1) == "$manifest_sha" ]] || fail 'Deployment record manifest drift'
  # Strict manifest parser validates complete names before checking file hashes.
  manifest_validate "$prior/deployment-manifest.sha256" >/dev/null
  for name in "${NEW_RUNTIME_FILES[@]}"; do
    target="$NEW/commerce-173/$name"
    root_file "$target"
    [[ $(realpath -- "$target") == "$target" ]] || fail "Noncanonical deployed file: $name"
  done
  (cd "$NEW/commerce-173"; sha256sum --check --status "$prior/deployment-manifest.sha256") || fail 'Deployed 173 code hash mismatch'
  # legacy-staged.sha256 was created privately from the fixed allowlist, not
  # supplied by a remote archive; check its names before invoking sha256sum.
  python3 -I - "$prior/legacy-staged.sha256" <<'PY2'
import pathlib,re,sys
expected=set('''
teyza-supplier-catalogue/catalogue.cjs
teyza-supplier-catalogue/commerce-159/pricing.cjs
teyza-supplier-catalogue/commerce-159/delivery.cjs
teyza-supplier-catalogue/commerce-159/checkout-quote.cjs
teyza-supplier-catalogue/commerce-159/paystack-supplier-159.cjs
teyza-supplier-catalogue/commerce-160/cart-quote.cjs
teyza-supplier-catalogue/commerce-160/supplier-http.cjs
teyza-supplier-catalogue/commerce-160/pg-ledger.cjs
teyza-supplier-catalogue/commerce-165/domestic.cjs
teyza-supplier-catalogue/commerce-165/server.cjs
teyza-supplier-catalogue/commerce-165/rates.cjs
teyza-vps-registration/commerce/courier-guy-quote-service.cjs
'''.split())
optional='teyza-supplier-catalogue/commerce-165/bobgo.cjs'
seen=set()
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
 m=re.fullmatch(r'[a-f0-9]{64}  ([a-z0-9./-]+)',line)
 assert m and m[1] in expected|{optional} and m[1] not in seen
 seen.add(m[1])
assert expected<=seen
PY2
  local rel
  while read -r digest rel; do
    root_file "$NEW_ROOT/$rel"
    [[ $(realpath -- "$NEW_ROOT/$rel") == "$NEW_ROOT/$rel" ]] || fail "Noncanonical staged dependency: $rel"
  done < "$prior/legacy-staged.sha256"
  (cd "$NEW_ROOT"; sha256sum --check --status "$prior/legacy-staged.sha256") || fail 'Staged legacy dependency hash mismatch'
  printf 'Pinned deployed source verified: %s\n' "$ref"
}
verify_installed(){
  require_root
  drop_is_ours || fail 'Expected 173 quote-only drop-in absent or different'
  policy_is_off || fail 'Expected exact OFF policy absent or changed'
  deployment_record
  effective_runtime new
  assert_paused
  assert_other_services
  margin_meta
  [[ $(acl_get) == "$(acl_grant_expected)" ]] || fail 'Required traverse-only ACL missing'
  margin_service_access || fail 'Supplier service price isolation check failed'
  projection_check service
  health new
  echo 'Quote-only verification passed; payments remain OFF.'
}
rollback(){
  require_root
  exec 9>/run/teyza-domestic-173-install.lock
  flock -n 9 || fail 'Another supplier installation is running'
  drop_is_ours || fail 'No exact 173 drop-in to roll back'
  policy_is_off || fail 'Policy changed since this quote-only installation; review before rollback.'
  root_file "$RECORD"
  local prior
  prior=$(cat "$RECORD")
  [[ "$prior" =~ ^/root/teyza-domestic-173-[a-zA-Z0-9]+$ ]] || fail 'Invalid private rollback record'
  root_file "$prior/http.original"
  cmp -s "$prior/http.original" "/etc/systemd/system/$HTTP" || fail 'Original unit changed independently; review before rollback.'
  verify_legacy
  assert_other_services
  restore_paused_legacy
  margin_acl_restore "$prior" || fail 'Margin ACL changed independently; original service restored, review ACL manually'
  echo "Staged quote-only code, OFF policy and private evidence retained at $prior; nothing deleted except our drop-in."
  echo 'Do not restore the saved true flags. New payment activation requires separate reviewed release and operator approval.'
}
payment_preflight(){
  verify_installed
  echo 'PAYMENT ACTIVATION BLOCKED. This version has no approved-account reservation adapter.'
  echo 'Required separately: supplier written permission/terms for approved-account pricing, exact full-address freight and ETA, stock reservation with expiry, prepaid/credit handling, no-charge authenticated quote and phone acceptance, reviewed payable contract and explicit operator approval.'
  echo 'A guest basket rate does not reserve stock or authorize live charging. No activation command is implemented in this installer.'
  return 2
}
self_test(){
  local t d
  t=$(mktemp -d)
  d=$(printf '%064d' 0)
  # Manifest parser rejects path traversal, duplicate and missing files and shell text.
  for n in "${NEW_RUNTIME_FILES[@]}"; do printf '%s  %s\n' "$d" "$n"; done >"$t/good"
  manifest_validate "$t/good" > /dev/null
  cp "$t/good" "$t/bad"; printf '%s  ../server.cjs\n' "$d" >>"$t/bad"
  if manifest_validate "$t/bad" >/dev/null 2>&1; then fail 'Accepted traversal'; fi
  cp "$t/good" "$t/bad"; head -n1 "$t/good" >>"$t/bad"
  if manifest_validate "$t/bad" >/dev/null 2>&1; then fail 'Accepted duplicate'; fi
  head -n4 "$t/good" >"$t/bad"
  if manifest_validate "$t/bad" >/dev/null 2>&1; then fail 'Accepted incomplete manifest'; fi
  printf '%s\n' '{"ok":true,"schema":1,"supplier":"gadgetgyz","fulfilmentMode":"manual","deliveryMode":"address_and_basket","automaticSupplierDebits":false,"checkoutEnabled":false,"quoteSchema":173,"quoteEnabled":true,"eligibleItems":1}' | health_assert new
  if printf '%s\n' '{"ok":true,"schema":1,"supplier":"gadgetgyz","fulfilmentMode":"manual","deliveryMode":"address_and_basket","automaticSupplierDebits":false,"checkoutEnabled":true,"quoteSchema":173,"quoteEnabled":true,"eligibleItems":1}' | health_assert new >/dev/null 2>&1; then fail 'Accepted checkout-enabled health'; fi
  rm -f -- "$t/good" "$t/bad"; rmdir "$t"
  echo 'Installer parser/health fail-closed self-tests passed (no VPS access).'
}
case "${1:-}" in
  preflight) [[ $# == 1 ]] || fail 'Unexpected args'; preflight ;;
  install) shift; install_quote "$@" ;;
  verify) [[ $# == 1 ]] || fail 'Unexpected args'; verify_installed ;;
  rollback) [[ $# == 1 ]] || fail 'Unexpected args'; rollback ;;
  payment-preflight) [[ $# == 1 ]] || fail 'Unexpected args'; payment_preflight ;;
  self-test) [[ $# == 1 ]] || fail 'Unexpected args'; self_test ;;
  *) fail 'Usage: install-173.sh preflight | install COMMIT SHA256_OF_MANIFEST | verify | rollback | payment-preflight | self-test' ;;
esac
