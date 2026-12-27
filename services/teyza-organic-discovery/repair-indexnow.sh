#!/bin/bash
set -Eeuo pipefail
umask 077
src=/opt/teyza-indexnow/watch.py
svc=teyza-indexnow
if [[ ${1:-} == test ]]; then
 src=$2
 w=$(mktemp -d)
 trap 'rm -rf "$w"' EXIT
else
 [[ $EUID == 0 && ! -L $src && -f $src ]]
 exec 9>/run/teyza-organic-expand.lock
 flock -n 9
 systemctl is-active --quiet "$svc.timer"
 w=$(mktemp -d /root/teyza-indexnow-repair-XXXXXX)
 echo "Backup $w"
 journalctl -u "$svc.service" -n 500 --no-pager -o cat > "$w/log"
 grep -E 'watch.py", line (67|68|75),|HTTP Error [0-9]+|URLs submitted|No public product changes' "$w/log" | tail -6 || true
 echo 'Original lines 67 = key, 68 = sitemap, 75 = Bing submission'
fi
test -x /usr/bin/curl
cp "$src" "$w/before"
python3 -I - "$w" <<'PY'
import hashlib, pathlib,sys
p=pathlib.Path(sys.argv[1])
s=(p/'before').read_text()
assert hashlib.sha256(s.encode()).hexdigest()=='718aaf85cb0de445d4ae0206b0f460b1e95ca8a97d803f6eaaf09916e49ff5b8','Unexpected version, no change'
s=s[:s.index('def request(')]+'''def request(url, payload=None):
    import subprocess, urllib.error
    if payload is None:
        label = 'Teyza sitemap' if url.endswith('/sitemap.xml') else 'Teyza key'
        print('Reading',label,flush=True)
        result = subprocess.run(['/usr/bin/curl','--disable','--proto','=https',
            '--silent','--show-error','--max-time','25','--max-filesize','8000000',
            '--write-out','%{http_code}',url],capture_output=True,timeout=28)
        require(result.returncode == 0, label+' curl error '+str(result.returncode))
        code = int(result.stdout[-3:])
        print(label,'HTTP',code,flush=True)
        require(code == 200, label+' unavailable')
        return code,result.stdout[:-3]
    print('Submitting to IndexNow global endpoint for Bing',len(payload['urlList']),flush=True)
    headers = {'User-Agent':'TeyzaCatalogue/1.1','Content-Type':'application/json; charset=utf-8'}
    req = http.Request(url,json.dumps(payload).encode(),headers)
    try:
        with http.build_opener(Direct).open(req,timeout=25) as response:
            return response.status,b''
    except urllib.error.HTTPError as exc:
        print('IndexNow submission HTTP',exc.code,flush=True)
        raise

'''+s[s.index('def save('):]
s=s.replace('https://www.bing.com/indexnow','https://api.indexnow.org/indexnow').replace('Bing IndexNow HTTP','Global IndexNow HTTP')
s=s.replace("print('IndexNow waiting for retry')","print('IndexNow retry due UTC',datetime.datetime.fromtimestamp(due,datetime.timezone.utc).isoformat())")
s=s.replace("print('No public product changes')","print('No public product changes. Previously submitted snapshot size',len(old))")
(p/'watch.py').write_text(s)
PY
python3 -I - "$w" <<'PY'
import sys,json,subprocess,urllib.error,types
sys.stdout=open(sys.argv[1]+"/offline.log","w")
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import watch as w
w.source=Path(sys.argv[1])/'items'
w.state=w.source.parent
key='b'*32
row=dict(title='Bag',category='Bags',imageUrl='img',slug='bag',priceCents=100)
url=w.base+'bag-'+'0'*64+'/'
def update():
    w.source.write_text(json.dumps(dict(until='2099-01-01T00:00:00+00:00',items={'0'*64:row})))
def get(args,**kwargs):
    assert args[-1] in (w.base+key+'.txt','https://teyza.co.za/sitemap.xml')
    body=key if args[-1].endswith('.txt') else '<urlset><url><loc>'+url+'</loc></url></urlset>'
    return types.SimpleNamespace(returncode=0,stdout=(body+'200').encode())
with patch.object(subprocess,'run',get),patch.object(w.http,'build_opener') as opener:
    post=opener.return_value.open
    post.side_effect=urllib.error.HTTPError('https://api.indexnow.org/indexnow',403,'Forbidden',{},None)
    update()
    try: w.run(key)
    except urllib.error.HTTPError: pass
    else: raise AssertionError()
    assert not (w.state/'sent.json').exists()
    w.run(key)
    assert post.call_count==1
    (w.state/'retry.json').unlink()
    post.side_effect=None
    post.return_value.__enter__.return_value.status=200
    w.run(key)
    req=post.call_args.args[0]
    assert req.full_url=='https://api.indexnow.org/indexnow'
    assert json.loads(req.data)==dict(host='teyza.co.za',key=key,keyLocation=w.base+key+'.txt',urlList=[url])
    w.run(key)
    assert post.call_count==2
    row['priceCents']=101
    update()
    w.run(key)
    assert post.call_count==3
PY
echo 'Offline tests passed (simulated only)'
if [[ ${1:-} == test ]];then exit;fi
key=$(sed -nE "s/^ExecStart=.*watch[.]py ([0-9a-f]{32})$/\1/p" /etc/systemd/system/teyza-indexnow.service)
[[ $key =~ ^[0-9a-f]{32}$ ]]
python3 -I - "$w" "$key" <<'PY'
import sys
sys.path.insert(0,sys.argv[1])
import watch as w
k=sys.argv[2]
w.require(w.request(w.base+k+".txt")[1]==k.encode(),"Key contents mismatch")
links={x.text for x in w.xml.fromstring(w.request("https://teyza.co.za/sitemap.xml")[1]).findall("{*}url/{*}loc")}
print("Public sitemap product URLs",sum(bool(w.pattern.fullmatch(x)) for x in links))
PY
cmp "$src" "$w/before"
t=$(mktemp /opt/teyza-indexnow/.watch-XXXXXX)
install -m644 "$w/watch.py" "$t"
mv -Tf "$t" "$src"
echo 'Updated notifier only. Existing key, retry schedule and sent history preserved.'
systemctl start "$svc.service" || true
systemctl is-active "$svc.timer"
journalctl -u "$svc.service" -n 70 --no-pager -o cat | grep -E 'Reading Teyza|Teyza (key|sitemap)|Submitting to|IndexNow (submission|retry)|Global IndexNow HTTP|No public product changes|Error:|Failed to start|Finished ' | tail -12
systemctl show "$svc.service" -p Result
