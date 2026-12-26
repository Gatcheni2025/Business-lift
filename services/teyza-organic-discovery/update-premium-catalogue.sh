#!/usr/bin/env bash
set -euo pipefail
umask 077
REF="${1:?pinned commit required}"
MODE="${2:-inspect}"
STAGE="${3:-design}"
[[ "$REF" =~ ^[0-9a-f]{40}$ && "$MODE" =~ ^(inspect|install)$ && "$STAGE" =~ ^(design|exact)$ ]] || exit 2
[[ $(id -u) == 0 ]] || { echo 'Run on existing VPS with sudo'; exit 2; }
# The exact stage is intended ONLY after compatible native app release and
# successful device verification; stage 1 retains the existing generic link.
case "$STAGE" in
 design) PRIOR=9a0bdbc2f5e74148e4cb46c3d2edde1a4cd319e3; TARGET=58c88913bd1123e36081976b313eebfa44ee10f9; PREVIOUS=legacy; HREF='teyza://open';;
 exact) PRIOR=58c88913bd1123e36081976b313eebfa44ee10f9; TARGET=5905984ba31b0326b12135878e94d62383d3e236; PREVIOUS=design; HREF='teyza://open/shop';;
esac
DEST=/opt/teyza-organic-discovery
CODE=$DEST/catalogue.py
SERVICE=teyza-organic-discovery.service
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-organic-discovery"
W=$(mktemp -d /tmp/teyza-organic-premium-XXXXXX)
B=''
CHANGED=0
cleanup(){
 rc=$?
 if [ "$rc" -ne 0 ] && [ "$CHANGED" -eq 1 ]; then
    cp -a "$B/catalogue.py" "$CODE.organic-premium-rollback"
    mv -f "$CODE.organic-premium-rollback" "$CODE"
    rm -f "$CODE.organic-premium-new"
    systemctl restart "$SERVICE" || true
    echo "PREMIUM CATALOGUE UPDATE ROLLED BACK; prior code saved in $B"
 fi
 rm -rf "$W"
}
trap cleanup EXIT
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.py "$TARGET"
fetch allowlist.json 4a9ac75ea9c54f3f055db01948462565883bd03b
fetch patch.py e0549dd09a1d06264432f50fd1b5767d606105ae
fetch verify.py 8332150fe5d77e407a1d357c7cf63451cf2c221a
fetch test.py a70a5c6e474107ba62481be6fa44438fcf453e81
fetch verify_premium_update.py bdba6ca58477cba1de24806cca3f67c068cda1a6
(cd "$W" && python3 -E -s test.py)
test -f "$CODE" && test ! -L "$CODE"
test "$(git hash-object "$CODE")" = "$PRIOR"
test "$(git hash-object "$DEST/allowlist.json")" = 4a9ac75ea9c54f3f055db01948462565883bd03b
systemctl is-active --quiet "$SERVICE"
python3 -E -s "$W/verify_premium_update.py" baseline "$PREVIOUS" "$W/baseline.json"
if [ "$MODE" = inspect ]; then echo "READ-ONLY PREMIUM CATALOGUE $STAGE PREFLIGHT PASSED; no files/services changed"; exit 0; fi
B=$(mktemp -d /root/teyza-organic-premium-backup-XXXXXX)
cp -a "$CODE" "$B/catalogue.py"
CHANGED=1
cp -a "$CODE" "$CODE.organic-premium-new"
cat "$W/catalogue.py" > "$CODE.organic-premium-new"
mv -f "$CODE.organic-premium-new" "$CODE"
systemctl restart "$SERVICE"
for i in {1..15}; do
 if curl --disable -fsS --max-time 2 http://127.0.0.1:18650/products/ -o "$W/loopback.html" 2>/dev/null && grep -q "href=\"$HREF\">Buy</a>" "$W/loopback.html" && grep -q 'id="product-search"' "$W/loopback.html"; then break; fi
 sleep 1
done
grep -q "href=\"$HREF\">Buy</a>" "$W/loopback.html"
grep -q 'id="product-search"' "$W/loopback.html"
python3 -E -s "$W/verify_premium_update.py" verify "$STAGE" "$W/baseline.json"
echo "PREMIUM CATALOGUE $STAGE VERIFIED; NO CHECKOUT OR WEB CONFIG CHANGES. Rollback copy: $B"
