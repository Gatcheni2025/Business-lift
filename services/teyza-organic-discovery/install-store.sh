#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $1 =~ ^[a-f0-9]{40}$ && ${2:-} =~ ^(install|verify|rollback)$ ]] || exit 2
W=$(mktemp -d /root/teyza-store-XXXXXX)
echo "Private update record $W"
BASE=https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$1/services/teyza-organic-discovery
fetch(){ curl --disable --proto '=https' -fsS --retry 2 --max-time 60 "$1" -o "$W/$2"; }
D=/opt/teyza-organic-expand
S=teyza-organic-discovery.service
H=teyza-supplier-http-161.service
A=/opt/teyza-webshop174
OLD=/opt/teyza-domestic-173/teyza-supplier-catalogue/commerce-174/http.cjs
U=/etc/systemd/system
SD=$U/$S.d/95-website.conf
HD=$U/$H.d/zzzzzzz-teyza-website.conf
if [[ $2 == install && ! -e $U/$S.d/90-expanded.conf ]];then
 fetch "$BASE/install-all.sh" install-all.sh
 test "$(git hash-object "$W/install-all.sh")" = 71a173d3f3694275b29890d283fd03643fd19655
 bash "$W/install-all.sh" "$1" install
fi
exec 9>/run/teyza-organic-expand.lock;flock -n 9
exec 8>/run/teyza-domestic-173-install.lock;flock -n 8
cat > "$W/web" <<EOF
[Service]
ExecStart=
ExecStart=/usr/bin/python3 -I $A/storefront.py
EOF
cat > "$W/return" <<EOF
[Service]
BindReadOnlyPaths=$A/web.cjs:$OLD
EOF
MAP=/etc/nginx/conf.d/teyza-organic-image-csp.conf
swap_map(){
 local tmp
 tmp=$(mktemp /etc/nginx/conf.d/.teyza-web-XXXXXX)
 install -o root -g root -m644 "$1" "$tmp"
 mv -Tf "$tmp" "$MAP"
}
undo(){
 if [[ -f "$A/next.conf" ]] && cmp -s "$MAP" "$A/next.conf";then
  swap_map "$A/previous.conf"
  nginx -t && systemctl reload nginx
 fi
 if [[ -e $HD ]];then cmp "$W/return" "$HD" || return 1;rm "$HD";fi
 if [[ -e $SD ]];then cmp "$W/web" "$SD" || return 1;rm "$SD";fi
 systemctl daemon-reload
 systemctl restart "$H" "$S"
 if [[ -d $A ]];then mv "$A" "$W/";fi
 echo 'Website changes rolled back. Expanded catalogue retained.'
}
if [[ $2 == rollback ]];then cmp "$W/return" "$HD";cmp "$W/web" "$SD";undo;exit;fi
if [[ -f $SD ]];then cmp "$W/return" "$HD";cmp "$W/web" "$SD";python3 -I "$A/verify_store.py";exit;fi
[[ $2 == install ]]
for path in "$SD" "$HD" "$A";do [[ ! -e $path && ! -L $path ]];done
systemctl is-active --quiet "$H"
systemctl is-active --quiet "$S"
systemctl is-active --quiet teyza-organic-project.timer
for n in project.py expand.py catalogue.py allowlist.json;do cp "$D/$n" "$W/$n";done
cp "$OLD" "$W/original.cjs"
for n in storefront.py checkout.js checkout.html configure.py verify_store.py checkout_policy.py;do fetch "$BASE/$n" "$n";done
fetch https://raw.githubusercontent.com/Gatcheni2025/Business-lift/937d7695b917479bb54b757804c772de68542f2c/web/app-first/public/js/seller-web-billing.mjs billing.mjs
test "$(git hash-object "$W/billing.mjs")" = e89f4d2372215da6b9a10dd53b64241bd0f971b5
sed 's/^EXACT_SHOP_ROUTE=False/EXACT_SHOP_ROUTE=True/' "$W/catalogue.py" > "$W/check.py"
(cd "$W";sha256sum -c - <<'HASH'
5850c80a68c19749f3084511afd9657cc3daa7d58c4c16ecfbd1f93bfbc6aa97  checkout_policy.py
5a01bbd13e041690ea6e134272e901cecbb2af43d159345d58fcdf28aa1ead86  storefront.py
e898e67c4364e475d91a8c298f972aaa8ba24ed68a2d9a666432d8fc7e2a9e69  checkout.js
f738df9f5853e09d5bb9273a934ee56966554a40343850248dfc0dd52a34ddae  checkout.html
4102904a8a6a5a4513339b283046bc190930ffcf9f2f87196b91735f183c6c4e  configure.py
08eca6d9fb93a41c0bcad6e56bc2b6d84ad0c832020b28c83224ec44c44630a1  verify_store.py
2bdfb7651170d4e2f21245481e6d66c47e68284e24ba87e706af48804c777d17  project.py
3efd4cbbc1b799618a69e15ac3937c7c94ffe3fe02457cc881d97b7d2c1a8ae0  expand.py
027d5dde4d3389baa26242d2b4d3a31b2b9446e676f2ee20d1fc4e66e2e9c9a0  original.cjs
681eb550f05b0815872cd55c8ab4b840bc1e49b89ba66e09d01e189e34e1a813  check.py
1d4301ef37b9ad2b385faba8831081f2270841b087bc81f0d8757bd1d1d1f810  allowlist.json
HASH
)
python3 -I "$W/configure.py" "$W"
[[ -f $MAP && ! -L $MAP && $(stat -c %u "$MAP") == 0 ]]
nginx -t
cp "$MAP" "$W/previous.conf"
python3 -I "$W/checkout_policy.py" "$W"
echo 'Checkout-only policy staged. Other pages keep their original policies.' 
/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node --check "$W/web.cjs"
python3 -I - "$W" <<'PY'
import sys
sys.path.insert(0,sys.argv[1]);import storefront as w
rows,pins,paths,memo=w.e.snapshot()
assert len(rows)>=50 and w.render(w.SOURCE)[3].count('<item>')==len(rows)
for path,i in paths.items():
    page=w.render(path)[3]
    assert w.ORDER+i+'/' in page and 'application/ld+json' in page
print('Checked every active product and Buy online link:',len(rows))
PY
trap 'rc=$?;trap - EXIT;set +e;undo;exit "$rc"' EXIT
install -d -m755 "$A"
for f in project.py expand.py catalogue.py allowlist.json checkout.html storefront.py verify_store.py web.cjs previous.conf next.conf;do install -m644 "$W/$f" "$A/";done
cmp "$W/previous.conf" "$MAP"
swap_map "$A/next.conf"
nginx -t
systemctl reload nginx
install -m644 "$W/web" "$SD"
install -m644 "$W/return" "$HD"
systemctl daemon-reload
systemctl restart "$S" "$H"
for n in {1..15};do if curl -fsS --max-time 5 http://127.0.0.1:18650/products/order/ -o /dev/null 2>/dev/null && curl -fsS --max-time 5 http://127.0.0.1:18799/api/commerce/v1/supplier-checkout -o /dev/null 2>/dev/null;then break;fi;sleep 1;done
python3 -I "$A/verify_store.py"
trap - EXIT
echo 'Manual fulfilment preserved. No payment or supplier order made.'
