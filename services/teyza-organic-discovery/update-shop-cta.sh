#!/usr/bin/env bash
set -euo pipefail
umask 077
REF="${1:?pinned commit required}"
MODE="${2:-inspect}"
[[ "$REF" =~ ^[0-9a-f]{40}$ && "$MODE" =~ ^(inspect|install)$ ]] || exit 2
[[ $(id -u) == 0 ]] || { echo 'Run on existing VPS with sudo'; exit 2; }
DEST=/opt/teyza-organic-discovery
CODE=$DEST/catalogue.py
SERVICE=teyza-organic-discovery.service
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-organic-discovery"
W=$(mktemp -d /tmp/teyza-organic-shop-XXXXXX)
B=''
CHANGED=0
cleanup(){
 rc=$?
 if [ "$rc" -ne 0 ] && [ "$CHANGED" -eq 1 ]; then
    cp -a "$B/catalogue.py" "$CODE.organic-shop-rollback"
    mv -f "$CODE.organic-shop-rollback" "$CODE"
    rm -f "$CODE.organic-shop-new"
    systemctl restart "$SERVICE" || true
    echo "SHOP CTA UPDATE ROLLED BACK; prior code saved in $B"
 fi
 rm -rf "$W"
}
trap cleanup EXIT
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.py 34b04946779d7631af0b6ff49b942ef3ac7f0476
fetch allowlist.json 4a9ac75ea9c54f3f055db01948462565883bd03b
fetch patch.py e0549dd09a1d06264432f50fd1b5767d606105ae
fetch verify.py 8332150fe5d77e407a1d357c7cf63451cf2c221a
fetch test.py 8d1b06672287bcd16595d54d17908a5d53cf8a44
fetch verify_buy_update.py 8800718ef1dd74ae913263fb57c8c42eb5d3eaa7
(cd "$W" && python3 -E -s test.py)
test -f "$CODE" && test ! -L "$CODE"
test "$(git hash-object "$CODE")" = 9a0bdbc2f5e74148e4cb46c3d2edde1a4cd319e3
test "$(git hash-object "$DEST/allowlist.json")" = 4a9ac75ea9c54f3f055db01948462565883bd03b
systemctl is-active --quiet "$SERVICE"
python3 -E -s "$W/verify_buy_update.py" baseline "$W/baseline.json"
if [ "$MODE" = inspect ]; then echo 'READ-ONLY SHOP CTA PREFLIGHT PASSED; no files/services changed'; exit 0; fi
B=$(mktemp -d /root/teyza-organic-shop-backup-XXXXXX)
cp -a "$CODE" "$B/catalogue.py"
CHANGED=1
cp -a "$CODE" "$CODE.organic-shop-new"
cat "$W/catalogue.py" > "$CODE.organic-shop-new"
mv -f "$CODE.organic-shop-new" "$CODE"
systemctl restart "$SERVICE"
for i in {1..15}; do
 if curl --disable -fsS --max-time 2 http://127.0.0.1:18650/products/ -o "$W/loopback.html" 2>/dev/null && grep -q 'href="teyza://open/shop">Buy</a>' "$W/loopback.html"; then break; fi
 sleep 1
done
grep -q 'href="teyza://open/shop">Buy</a>' "$W/loopback.html"
python3 -E -s "$W/verify_buy_update.py" verify "$W/baseline.json"
echo "BUY-TO-SHOP LINKS VERIFIED; NO CHECKOUT OR WEB CONFIG CHANGES. Rollback copy: $B"
