#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $1 =~ ^[a-f0-9]{40}$ ]]
exec 9>/run/teyza-organic-expand.lock
flock -n 9
A=/opt/teyza-webshop174
S=teyza-organic-discovery.service
R=/var/www/teyza-launch-82f91ae4871a4ae38c119ae42f5e0dfa
W=$(mktemp -d /root/teyza-returns-policy-XXXXXX)
echo "Private record $W"
cd "$W"
for n in storefront-returns.py returns.html; do
 curl --disable --proto '=https' -fsS --max-time 60 --retry 2 "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$1/services/teyza-organic-discovery/$n" -o "$n"
done
sha256sum -c - <<'HASH'
add7cb3a3a971a7f5c5267deb15738ee8c69130dcb0f9fc818d3f7880ca54a44  storefront-returns.py
08baabaab39d5ae21a66c1219fce79477e12e453211c4c2b764c76d3dab6aeb0  returns.html
HASH
systemctl is-active --quiet "$S"
test -d "$R"
test ! -L "$A/storefront.py"
verify(){
 local url
 for url in /products/returns/ /returns.html /products/ /products/order/ /robots.txt; do
  curl --disable --proto '=https' -fsS --retry 4 --retry-all-errors --max-time 35 "https://teyza.co.za$url" -o result
  case "$url" in
   /products/returns/|/returns.html) cmp result returns.html;;
   /robots.txt) grep -Fq 'Allow: /returns.html$' result;;
   *) grep -Fq 'href="/products/returns/"' result;;
  esac
 done
 echo 'PASS public policy, former Google URL, crawl access, shop and checkout links.'
}
if cmp -s storefront-returns.py "$A/storefront.py"; then verify;exit;fi
echo "5a01bbd13e041690ea6e134272e901cecbb2af43d159345d58fcdf28aa1ead86  $A/storefront.py" | sha256sum -c -
for p in "$R/returns.html" "$A/returns.html";do [[ ! -e $p && ! -L $p ]];done
cp "$A/storefront.py" previous.py
cp "$A"/{expand.py,catalogue.py,checkout.html,project.py,allowlist.json} .
cp storefront-returns.py storefront.py
python3 -I - "$W" <<'PY'
import sys
sys.path.insert(0,sys.argv[1])
import storefront as w
assert w.render('/products/returns/')[0]==200
rows,pins,paths,_=w.e.snapshot()
assert len(rows)>0
for path in paths:
    assert 'href="/products/returns/"' in w.render(path)[3]
assert w.order('',None).count('href="/products/returns/"')==2
print('Return links verified on active products:',len(rows))
PY
swap(){
 local t
 t=$(mktemp "$A/.policy-XXXXXX")
 install -m644 "$1" "$t"
 mv -Tf "$t" "$A/storefront.py"
}
undo(){
 trap - EXIT
 set +e
 swap previous.py
 systemctl restart "$S"
 rm -f "$A/returns.html" "$R/returns.html"
 echo 'Rolled back website policy update.'
 exit 1
}
trap undo EXIT
install -m644 returns.html "$R/returns.html"
install -m644 returns.html "$A/returns.html"
swap storefront-returns.py
systemctl restart "$S"
verify
trap - EXIT
