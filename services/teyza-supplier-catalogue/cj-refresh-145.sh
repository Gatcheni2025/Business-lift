#!/bin/bash
# Bounded read-only pilot. Do not install/enable timer until the operator confirms the pilot.
set -euo pipefail
umask 077
cd /var/lib/teyza-cj-pilot-144/staging
KEY=/var/lib/teyza-cj-pilot-144/cj-api.key
test -f "$KEY" && test ! -L "$KEY" && test "$(stat -c %a "$KEY")" = 600
export TEYZA_CJ_API_KEY="$(cat "$KEY")"
test -n "$TEYZA_CJ_API_KEY"
export TEYZA_SUPPLIER_STAGE_DIR="$PWD"
export TEYZA_SUPPLIER_KEYWORD="phone holder"
export TEYZA_SUPPLIER_POSTCODE="4001"
export TEYZA_SUPPLIER_PROVINCE="KwaZulu-Natal"
export TEYZA_SUPPLIER_MAX_PAGES=1
export TEYZA_SUPPLIER_MAX_PRODUCTS=8
export TEYZA_SUPPLIER_MAX_VARIANTS=1
export TEYZA_CJ_WAREHOUSE_COUNTRY="CN"
export TEYZA_CJ_TARGET_DELIVERY_DAYS=21
exec /usr/bin/env node /opt/teyza-supplier-refresh-145/sync.cjs cj
