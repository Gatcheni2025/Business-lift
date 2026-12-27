#!/bin/bash
set -Eeuo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cat > "$work/watch.py" <<'PY'
import datetime, hashlib, json, re, sys, time
from pathlib import Path
import urllib.request as http
import xml.etree.ElementTree as xml

base = 'https://teyza.co.za/products/'
source = Path('/var/lib/teyza-organic-public/items.json')
state = Path('/var/lib/teyza-indexnow')
pattern = re.compile(re.escape(base) + r'[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-f]{64}/')

def require(ok, message):
    if not ok:
        raise ValueError(message)

def snapshot(data):
    require(datetime.datetime.fromisoformat(data['until']).timestamp() > time.time(), 'Expired catalogue')
    rows = data['items']
    require(0 < len(rows) <= 10000, 'Invalid catalogue size')
    result = {}
    for ident, row in rows.items():
        require(re.fullmatch('[a-f0-9]{64}', ident) and len(row['slug']) <= 100 and
                re.fullmatch('[a-z0-9]+(?:-[a-z0-9]+)*', row['slug']), 'Unsafe product path')
        require(type(row['priceCents']) is int and row['priceCents'] > 0, 'Invalid price')
        fields = [row[k] for k in ('title','category','imageUrl','priceCents')]
        result[base+row['slug']+'-'+ident+'/'] = hashlib.sha256(json.dumps(fields).encode()).hexdigest()
    return result

def changes(old, new):
    urls = sorted(u for u in old.keys() | new.keys() if old.get(u) != new.get(u))
    require(all(len(u) <= 200 and pattern.fullmatch(u) for u in urls), 'Unsafe saved URL')
    return urls

class Direct(http.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def request(url, payload=None):
    headers = {'User-Agent':'TeyzaCatalogue/1.0'}
    if payload:
        headers['Content-Type'] = 'application/json; charset=utf-8'
    req = http.Request(url, json.dumps(payload).encode() if payload else None, headers)
    with http.build_opener(Direct).open(req, timeout=25) as response:
        return response.status, response.read(8000000)

def save(path, obj):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(obj))
    temp.replace(path)

def run(key):
    require(re.fullmatch('[a-f0-9]{32}',key), 'Invalid key')
    last = state/'sent.json'
    retry = state/'retry.json'
    delay, due = json.loads(retry.read_text()) if retry.exists() else (0,0)
    if time.time() < due:
        print('IndexNow waiting for retry')
        return
    old = json.loads(last.read_text()) if last.exists() else {}
    data = json.loads(source.read_text())
    new = snapshot(data)
    urls = changes(old,new)
    if not urls:
        retry.unlink(missing_ok=True)
        print('No public product changes')
        return
    location = base+key+'.txt'
    require(request(location) == (200,key.encode()), 'Public key verification failed')
    code, body = request('https://teyza.co.za/sitemap.xml')
    links = {x.text for x in xml.fromstring(body).findall('{*}url/{*}loc')}
    require(code == 200 and {u for u in links if u.startswith(base) and u != base} == set(new),
            'Public sitemap differs from catalogue, waiting for refresh')
    require(snapshot(json.loads(source.read_text())) == new, 'Catalogue changed during checks')
    batch = urls[:10000]
    try:
        status, _ = request('https://www.bing.com/indexnow',
                            dict(host='teyza.co.za',key=key,keyLocation=location,urlList=batch))
        require(status in (200,202), 'Unexpected IndexNow response')
    except Exception as exc:
        wait = min(86400,max(300,2*delay))
        after = getattr(exc,'headers',{}).get('Retry-After','')
        if after.isdigit():
            wait = max(wait,int(after))
        save(retry,[wait,time.time()+wait])
        raise
    for url in batch:
        if url in new:
            old[url] = new[url]
        else:
            old.pop(url,None)
    save(last,old)
    retry.unlink(missing_ok=True)
    print('Bing IndexNow HTTP',status,'URLs submitted',len(batch),'remaining',len(urls)-len(batch),
          'key validation pending' if status == 202 else 'received')

if __name__ == '__main__':
    run(sys.argv[1])
PY
cat > "$work/test.py" <<'PY'
import sys, json
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import watch as w
w.state = Path(sys.argv[1])
w.source = w.state/'input'
key = 'a'*32
sent = []
def fake(url,payload=None):
    if payload:
        assert url == 'https://www.bing.com/indexnow' and payload['keyLocation']==w.base+key+'.txt'
        sent.append(payload['urlList'])
        if fail: raise TimeoutError()
        return 202,b''
    if url.endswith('.txt'): return 200,key.encode()
    return 200, ('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+''.join(
        '<url><loc>'+u+'</loc></url>' for u in w.snapshot(data))+'</urlset>').encode()
w.request=fake
fail=False
rows={('%064x'%i):dict(title='Bag',category='Bags',imageUrl='img',slug='bag',priceCents=100) for i in range(1877)}
data=dict(until='2099-01-01T00:00:00+00:00',items=rows)
def test():
    w.source.write_text(json.dumps(data))
    w.run(key)
test()
assert len(sent[0])==1877
item=rows['0'*64]
item['modified']='later'
test()
assert len(sent)==1
item['priceCents']=101
test()
del rows['0'*64]
test()
rows['0'*64]=item
fail=True
try: test()
except TimeoutError: pass
else: raise AssertionError()
fail=False
(w.state/'retry.json').unlink()
test()
assert sent[1:]==[[sent[0][0]]]*4
for field,value in [('slug','../admin'),('priceCents',0)]:
    original=item[field]
    item[field]=value
    try: test()
    except ValueError: pass
    else: raise AssertionError()
    item[field]=original
data['until']='2000-01-01T00:00:00+00:00'
try: test()
except ValueError: pass
else: raise AssertionError()
print('Offline tests passed')
PY
python3 -I "$work/test.py" "$work" > "$work/tests.log"
echo "Offline tests passed (simulated only)."
if [[ ${1:-} == test ]];then exit;fi
[[ $EUID == 0 ]]
exec 9>/run/teyza-organic-expand.lock
flock -n 9
site=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
[[ $site == /etc/nginx/sites-available/teyza-main-domain.conf ]]
unit=teyza-indexnow
dir=/opt/$unit
u=/etc/systemd/system/$unit
show(){
 systemctl is-active "$unit.timer"
 journalctl -u "$unit.service" -n 10 --no-pager -o cat
}
if [[ -f $dir/watch.py ]];then
 cmp "$work/watch.py" "$dir/watch.py"
 systemctl start "$unit.service" || { show; exit 1; }
 show
 exit
fi
for p in "$dir" "$u.service" "$u.timer" /var/lib/teyza-indexnow; do [[ ! -e $p && ! -L $p ]];done
systemctl is-active --quiet teyza-organic-project.timer
nginx -t
backup=$(mktemp -d /root/teyza-indexnow-XXXXXX)
echo "Private backup $backup"
cp -p "$site" "$backup/site"
key=$(python3 -I -c 'import secrets;print(secrets.token_hex(16))')
python3 -I - "$site" "$key" "$backup/new" <<'PY'
import pathlib,sys
s=pathlib.Path(sys.argv[1]).read_text()
a='location ^~ /products/ {'
assert s.count(a)==1 and 'teyza-indexnow' not in s
k=sys.argv[2]
block=f'''# teyza-indexnow
    location = /products/{k}.txt {{
        default_type text/plain;
        return 200 "{k}";
    }}
    '''
pathlib.Path(sys.argv[3]).write_text(s.replace(a,block+a))
PY
cat > "$work/service" <<EOF
[Unit]
Description=Teyza Bing IndexNow public product notifications
After=network-online.target
[Service]
Type=oneshot
DynamicUser=yes
StateDirectory=teyza-indexnow
StateDirectoryMode=0700
UMask=0077
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
CapabilityBoundingSet=
TimeoutStartSec=110
ExecStart=/usr/bin/python3 -I $dir/watch.py $key
EOF
cat > "$work/timer" <<'EOF'
[Unit]
Description=Check Teyza public availability, price and product changes
[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min
AccuracySec=10s
[Install]
WantedBy=timers.target
EOF
swap(){
 local t
 t=$(mktemp "$site.XXXXXX")
 cp -p "$backup/site" "$t"
 cat "$1" > "$t"
 mv -Tf "$t" "$site"
}
undo(){
 trap - EXIT
 set +e
 systemctl disable --now "$unit.timer"
 rm -f "$u.service" "$u.timer" "$dir/watch.py"
 rmdir "$dir"
 systemctl daemon-reload
 if cmp -s "$backup/new" "$site";then swap "$backup/site"; nginx -t && systemctl reload nginx;fi
 echo "Installation stopped. Check $backup"
 exit 1
}
cmp "$backup/site" "$site"
trap undo EXIT
install -d -m755 "$dir"
install -m644 "$work/watch.py" "$dir/watch.py"
install -m644 "$work/service" "$u.service"
install -m644 "$work/timer" "$u.timer"
swap "$backup/new"
nginx -t
systemctl reload nginx
curl --disable -fsS --retry 4 --retry-all-errors --max-time 20 "https://teyza.co.za/products/$key.txt" -o "$work/key"
printf %s "$key" | cmp - "$work/key"
systemctl daemon-reload
systemctl enable --now "$unit.timer"
trap - EXIT
systemctl start "$unit.service" || { show; exit 1; }
show
