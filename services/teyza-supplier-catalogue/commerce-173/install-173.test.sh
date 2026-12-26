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
printf '%s\n' 'All offline installer pause/rollback fixtures passed; no VPS or external requests.'
