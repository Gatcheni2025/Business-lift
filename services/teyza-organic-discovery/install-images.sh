#!/bin/bash
set -Eeuo pipefail
umask 077
[[ $EUID == 0 && $1 =~ ^[a-f0-9]{40}$ ]]
exec 9>/run/teyza-organic-expand.lock
flock -n 9
A=/opt/teyza-webshop174
S=teyza-organic-discovery.service
W=$(mktemp -d /root/teyza-images-XXXXXX)
echo "Private backup $W"
cd "$W"
systemctl is-active --quiet "$S"
echo "add7cb3a3a971a7f5c5267deb15738ee8c69130dcb0f9fc818d3f7880ca54a44  $A/storefront.py" | sha256sum -c -
for n in image-repair.py image-layer.py;do
 curl --disable --proto '=https' -fsS --retry 2 --max-time 60 "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/$1/services/teyza-organic-discovery/$n" -o "$n"
done
sha256sum -c - <<'HASH'
c09ac810846201a66bdf8cf21649875def7ad7dea3a4d07e9c3172879b96f62e  image-repair.py
7967acd6aaecaa70eaedcb4edd3550f95f0738f7126958c5d0afaaf66960b23e  image-layer.py
HASH
if ! /usr/bin/python3 -I -c 'from PIL import Image,ImageOps' 2>/dev/null; then
 DEBIAN_FRONTEND=noninteractive apt-get install --no-remove --no-install-recommends -y python3-pil
fi
python3 -I image-repair.py plan > plan.json
D=$(mktemp -d /var/tmp/teyza-pictures-XXXXXX)
trap 'rm -rf "$D"' EXIT
chmod 711 "$D"
install -m644 image-repair.py "$D/"
mkdir "$D/work"
chown nobody "$D/work"
(cd "$D/work";runuser -u nobody -- /usr/bin/python3 -I "$D/image-repair.py" fetch) < plan.json
cp "$A"/{catalogue.py,expand.py,storefront.py,returns.html,project.py,checkout.html,allowlist.json} .
mkdir before;cp catalogue.py expand.py storefront.py before/
python3 -I - "$D/work" <<'PY'
import pathlib,sys,hashlib,json,os,stat
P=pathlib.Path
mapping={}
P('photos').mkdir()
for i,(_,_,old) in json.loads(P('plan.json').read_text()).items():
 p=P(sys.argv[1])/(i+'.jpg')
 if not p.exists():continue
 st=p.lstat()
 assert stat.S_ISREG(st.st_mode) and st.st_size<12000000 and st.st_nlink==1
 b=p.read_bytes()
 assert b.startswith(b'\xff\xd8\xff') and b.endswith(b'\xff\xd9')
 name=hashlib.sha256(b).hexdigest()+'.jpg'
 (P('photos')/name).write_bytes(b)
 mapping[i]=[old,name]
print('Exact product photos ready:',len(mapping))
if not mapping:sys.exit('No validated images. No website change.')
P('photo-map.json').write_text(json.dumps(mapping))
def patch(f,x,y):
 s=P(f).read_text()
 assert s.count(x)==1,x
 P(f).write_text(s.replace(x,y))
patch('catalogue.py','b=body.encode()','b=body if isinstance(body,bytes) else body.encode()')
patch('expand.py',"rows=d['items']","rows=apply_images(d['items'])")
patch('storefront.py',"if __name__=='__main__':",P('image-layer.py').read_text()+"\nif __name__=='__main__':")
sys.path.insert(0,os.getcwd())
import storefront as w
rows,pins,paths,_=w.e.snapshot()
feed=w.render(w.SOURCE)[3]
for i,(_,name) in mapping.items():
 path='/products/photos/'+name
 assert w.render(path)[3]==(P('photos')/name).read_bytes()
 assert path in feed and path in w.render(w.c.path_for(i,pins))[3] and path in w.render(w.ORDER+i+'/')[3]
assert w.render('/products/photos/../checkout.html')[0]==404
print('PASS product pages, checkout, image isolation and feed')
PY
test ! -e "$A/photo-map.json"
test ! -e "$A/photos"
undo(){
 trap - ERR
 set +e
 install -m644 before/*.py "$A/"
 systemctl restart "$S"
 rm -f "$A/photo-map.json"
 mv "$A/photos" "$W/failed-photos"
 echo 'Photo update rolled back.'
 exit 1
}
trap undo ERR
install -d -m755 "$A/photos"
install -m644 photos/*.jpg "$A/photos/"
install -m644 photo-map.json catalogue.py expand.py storefront.py "$A/"
systemctl restart "$S"
get(){ curl --disable --proto '=https' -fsS --retry 4 --retry-all-errors --max-time 40 "https://teyza.co.za$1" -o result; }
get /products/teyza-merchant.xml
mv result feed.xml
for f in photos/*.jpg;do
 grep -Fq "https://teyza.co.za/products/$f" feed.xml
 get "/products/$f"
 cmp result "$f"
done
get /products/returns/
grep -q 'Independent shops' result
trap - ERR
echo 'PASS HTTPS photos, refreshed Merchant feed and returns. Payments unchanged.'
