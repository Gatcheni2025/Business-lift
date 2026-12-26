#!/usr/bin/env bash
set -euo pipefail
umask 077
REF="${1:?pinned commit required}"
MODE="${2:-inspect}"
[[ "$REF" =~ ^[0-9a-f]{40}$ && "$MODE" =~ ^(inspect|install)$ ]] || exit 2
[[ $(id -u) == 0 ]] || { echo 'Run on existing VPS with sudo'; exit 2; }
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
[[ "$SITE" == /etc/nginx/sites-available/teyza-main-domain.conf ]]
MAP=/etc/nginx/conf.d/teyza-organic-image-csp.conf
DEST=/opt/teyza-organic-discovery
CODE=$DEST/catalogue.py
SERVICE=teyza-organic-discovery.service
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$REF/services/teyza-organic-discovery"
W=$(mktemp -d /tmp/teyza-organic-images-XXXXXX)
B=''
CHANGED=0
cleanup(){
 rc=$?
 if [ "$rc" -ne 0 ] && [ "$CHANGED" -eq 1 ]; then
    cp -a "$B/site.conf" "$SITE"; cp -a "$B/catalogue.py" "$CODE"
    rm -f "$MAP" "$SITE.organic-image-new" "$CODE.organic-image-new"
    systemctl restart "$SERVICE" || true
    nginx -t && systemctl reload nginx || true
    echo "PRODUCT IMAGE/CTA UPDATE ROLLED BACK; prior files saved in $B"
 fi
 rm -rf "$W"
}
trap cleanup EXIT
fetch(){
 curl --disable --proto '=https' -fsS --max-time 40 "$BASE/$1" -o "$W/$1"
 test "$(git hash-object "$W/$1")" = "$2"
}
fetch catalogue.py 9a0bdbc2f5e74148e4cb46c3d2edde1a4cd319e3
fetch allowlist.json 4a9ac75ea9c54f3f055db01948462565883bd03b
fetch patch.py e0549dd09a1d06264432f50fd1b5767d606105ae
fetch verify.py 8332150fe5d77e407a1d357c7cf63451cf2c221a
fetch test.py 1beaeb6602547354d4b9564bd6bfc09cfb9d9e71
fetch image_policy.py 35bfc13bcab24b52c2dad964d102db255843eebb
fetch image_policy_test.py 85806a4a0b9ff2e3952ee3e6897336d6b0c93f6b
fetch verify_image_update.py d2f8ca8db808db20a7448a28bc5c5722aa06573b
(cd "$W" && python3 -E -s test.py && python3 -E -s image_policy_test.py)
nginx -t
test ! -e "$MAP" && test ! -L "$MAP"
test -f "$CODE" && test ! -L "$CODE"
test "$(git hash-object "$CODE")" = 09cd7d82698e6594ad84908a5279b0852a39d966
test "$(git hash-object "$DEST/allowlist.json")" = 4a9ac75ea9c54f3f055db01948462565883bd03b
systemctl is-active --quiet "$SERVICE"
python3 -E -s "$W/image_policy.py" inspect "$SITE"
python3 -E -s "$W/image_policy.py" write "$SITE" "$W/site.new" "$W/map.new"
python3 -E -s "$W/verify_image_update.py" baseline "$W/baseline.json"
if [ "$MODE" = inspect ]; then echo 'READ-ONLY PRODUCT IMAGE/CTA PREFLIGHT PASSED; no files/services changed'; exit 0; fi
B=$(mktemp -d /root/teyza-organic-images-backup-XXXXXX)
cp -a "$SITE" "$B/site.conf"; cp -a "$CODE" "$B/catalogue.py"
CHANGED=1
cp -a "$CODE" "$CODE.organic-image-new"
cat "$W/catalogue.py" > "$CODE.organic-image-new"
mv -f "$CODE.organic-image-new" "$CODE"
systemctl restart "$SERVICE"
for i in {1..15}; do
 if curl --disable -fsS --max-time 2 http://127.0.0.1:18650/products/ -o "$W/loopback.html" 2>/dev/null && grep -q 'href="teyza://open"' "$W/loopback.html"; then break; fi
 sleep 1
done
grep -q 'href="teyza://open"' "$W/loopback.html"
install -o root -g root -m 0644 "$W/map.new" "$MAP"
cp -a "$SITE" "$SITE.organic-image-new"
cat "$W/site.new" > "$SITE.organic-image-new"
mv -f "$SITE.organic-image-new" "$SITE"
nginx -t
systemctl reload nginx
python3 -E -s "$W/verify_image_update.py" verify "$W/baseline.json"
echo "PRODUCT IMAGES AND OPEN APP LINKS VERIFIED; EXISTING CHECKOUT UNCHANGED. Rollback copy: $B"
