#!/usr/bin/env bash
# Offline shell fixture: source only installer function definitions. The
# systemctl, postgres, service identities and HTTP calls used here are mocks.
set -euo pipefail
cd "$(dirname "$0")"
bash -n install-173.sh
bash install-173.sh self-test
source <(sed '/^case "${1:-}" in/,$d' install-173.sh)
T=$(mktemp -d)
trap 'rm -rf -- "$T"' EXIT
MOCK_LOG="$T/calls"
SQL_LOG="$T/sql"
DROP="$T/drop.conf"
DB_OK=true
STOP_OK=true
DROP_OK=true
pg(){
  if [[ $# == 2 && "$1" == -c ]]; then
    printf '%s\n' "$2" >> "$SQL_LOG"
    [[ $DB_OK == true ]] && printf 't\n' || printf 'f\n'
    return 0
  fi
  cat >> "$SQL_LOG"
  if [[ $DB_OK == true ]]; then printf 't\nt\n'; else printf 't\nf\n'; fi
}
systemctl(){
  printf 'systemctl %s\n' "$*" >> "$MOCK_LOG"
  [[ "$*" != 'stop teyza-supplier-http-161.service' || "$STOP_OK" == true ]]
}
effective_runtime(){ printf 'runtime %s\n' "$*" >> "$MOCK_LOG"; }
wait_health(){ printf 'health %s\n' "$*" >> "$MOCK_LOG"; }
assert_other_services(){ printf 'checked unaffected services\n' >> "$MOCK_LOG"; }
drop_is_ours(){ [[ "$DROP_OK" == true ]]; }

# Successful targeted pause uses the existing table/ID and only two flags.
pause_new_payments
grep -Fq 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false' "$SQL_LOG"
if grep -Eq 'SET .*manual_fulfilment_enabled|SET .*fulfilment_enabled|DELETE FROM|DROP TABLE|TRUNCATE|checkout_enabled=true|live_payments_enabled=true' "$SQL_LOG"; then
  echo 'Unexpected mutation in pause SQL' >&2; exit 1
fi
# On successful fallback, pause must happen before the old service can start.
: > "$SQL_LOG"; : > "$MOCK_LOG"; echo 'ours' > "$DROP"
restore_paused_legacy
[[ ! -e "$DROP" ]]
[[ $(sed -n '1p' "$MOCK_LOG") == 'systemctl stop teyza-supplier-http-161.service' ]]
grep -Fq 'systemctl daemon-reload' "$MOCK_LOG"
grep -Fq 'runtime legacy' "$MOCK_LOG"
grep -Fq 'systemctl start teyza-supplier-http-161.service' "$MOCK_LOG"
grep -Fq 'health legacy_paused' "$MOCK_LOG"
grep -Fq 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false' "$SQL_LOG"
# Failed database pause never restarts old checkout service or deletes drop-in.
DB_OK=false; : > "$SQL_LOG"; : > "$MOCK_LOG"; echo 'ours' > "$DROP"
if (restore_paused_legacy); then echo 'Expected pause failure' >&2; exit 1; fi
[[ -f "$DROP" ]]
if grep -q 'systemctl start' "$MOCK_LOG"; then echo 'Unsafe fallback restart' >&2; exit 1; fi
# Unexpected drop-in contents cannot be removed or old service started.
DB_OK=true; DROP_OK=false; : > "$MOCK_LOG"; echo 'unrelated' > "$DROP"
if (restore_paused_legacy); then echo 'Expected drift failure' >&2; exit 1; fi
[[ $(cat "$DROP") == unrelated ]]
if grep -q 'systemctl start' "$MOCK_LOG"; then echo 'Unsafe drift fallback restart' >&2; exit 1; fi
# Failed stop still attempts the narrow payment pause, but does not restart.
DROP_OK=true; STOP_OK=false; : > "$SQL_LOG"; : > "$MOCK_LOG"
if (restore_paused_legacy); then echo 'Expected service stop failure' >&2; exit 1; fi
grep -Fq 'UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false' "$SQL_LOG"
if grep -q 'systemctl start' "$MOCK_LOG"; then echo 'Unsafe stop failure restart' >&2; exit 1; fi
# Reproduce the original unprivileged runner failure with an inherited
# non-traversable cwd, then execute the actual helper and isolated Node test
# from a controlled fixture directory. Only root ownership and runuser are
# simulated locally: the Node parent/child and OS permission failure are real.
(
  NODE=$(command -v node)
  HTTP_USER=$(id -un); HTTP_GROUP=$(id -gn)
  mkdir "$T/locked-home" "$T/readable-stage"
  chmod 0700 "$T/locked-home"; chmod 0755 "$T/readable-stage"
  printf '%s\n' 'require("node:test").test("offline-child-fixture",()=>{});' > "$T/readable-stage/fixture.cjs"
  chmod 0644 "$T/readable-stage/fixture.cjs"
  root_dir(){ [[ -d "$1" && ! -L "$1" ]]; }
  runuser(){ [[ "$1" == -u && "$2" == "$HTTP_USER" && "$3" == -g && "$4" == "$HTTP_GROUP" && "$5" == -- ]] || return 1; shift 5; "$@"; }
  cd "$T/locked-home"
  trap 'chmod 0700 "$T/locked-home"; cd "$T"' EXIT
  chmod 0000 "$T/locked-home"
  if [[ $(id -u) != 0 ]]; then
    if "$NODE" --test "$T/readable-stage/fixture.cjs" > "$T/original-cwd.log" 2>&1; then
      echo 'Expected original isolated child spawn to fail in locked cwd' >&2; exit 1
    fi
    grep -q 'EACCES' "$T/original-cwd.log"
  fi
  offline_spawn_probe "$T/readable-stage"
  offline_node "$T/readable-stage" --test "$T/readable-stage/fixture.cjs"
)
# ACL fixtures use test-local paths and simulated getfacl/setfacl state. A
# directory ACL persists when only the price inode is replaced atomically.
W="$T/acl-record"; mkdir "$W"; MARGIN_DIR="$T/margin"; mkdir "$MARGIN_DIR"
PRICES="$MARGIN_DIR/prices.json"; DASHBOARD="$MARGIN_DIR/dashboard.html"
ACL_STATE="$T/acl-state"; acl_base > "$ACL_STATE"
MOCK_ACCESS_LOG="$T/access"; : > "$MOCK_ACCESS_LOG"
HTTP_USER=$(id -un); HTTP_GROUP=$(id -gn)
acl_get(){ cat "$ACL_STATE"; }
margin_meta(){ [[ $(acl_get) == "$(acl_base)" || $(acl_get) == "$(acl_grant_expected)" ]] || fail 'ACL drift'; }
margin_service_access(){ [[ $(acl_get) == "$(acl_grant_expected)" ]]; }
projection_check(){ printf '%s\n' "$*" >> "$MOCK_ACCESS_LOG"; }
# Isolate permission model from cloud platform; test exact requested ACL command.
setfacl(){
  case "$1" in
    -n) [[ "$*" == "-n -m u:$(id -u "$HTTP_USER"):--x,m::r-x -- $MARGIN_DIR" ]] || return 1; acl_grant_expected > "$ACL_STATE";;
    -b) [[ "$*" == "-b -- $MARGIN_DIR" ]] || return 1; acl_base > "$ACL_STATE";;
    *) return 1;;
  esac
}
runuser(){ [[ "$*" == *"test -r $STOCK" ]]; }
margin_preflight
[[ $(acl_get) == "$(acl_base)" && $(cat "$MOCK_ACCESS_LOG") == root ]]
margin_acl_install
[[ $ACL_CHANGED == 1 && $(acl_get) == "$(acl_grant_expected)" ]]
printf 'old' > "$PRICES"; printf 'new' > "$PRICES.tmp"; mv -T "$PRICES.tmp" "$PRICES"
margin_service_access
[[ $(acl_get) == "$(acl_grant_expected)" && $(cat "$PRICES") == new ]]
# Exact identity validation in rollback is exercised with fixture stat, with
# independent ACL drift rejected instead of broad ACL removal.
stat(){ if [[ "$*" == "-c %u:%a $MARGIN_DIR" ]]; then printf '%s:2750\n' "$(id -u "$HTTP_USER")"; else command stat "$@"; fi; }
id(){ if [[ "$*" == '-u teyza-cj-pilot' ]]; then command id -u "$HTTP_USER"; else command id "$@"; fi; }
printf 'unexpected named entry\n' > "$ACL_STATE"
if margin_acl_restore "$W"; then echo 'Removed unrelated ACL' >&2; exit 1; fi
[[ $(cat "$ACL_STATE") == 'unexpected named entry' ]]
acl_grant_expected > "$ACL_STATE"
margin_acl_restore "$W"
[[ $(acl_get) == "$(acl_base)" ]]
# Existing, already-correct grants are not ours and must be retained on rollback.
ACL_CHANGED=0; acl_grant_expected > "$ACL_STATE"
margin_acl_install
[[ $ACL_CHANGED == 0 ]]
margin_acl_restore "$W"
[[ $(acl_get) == "$(acl_grant_expected)" ]]
printf '%s\n' 'All offline installer pause/rollback and margin ACL fixtures passed; no VPS or external requests.' 
