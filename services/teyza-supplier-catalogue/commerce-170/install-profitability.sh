#!/bin/bash
set -euo pipefail
umask 077
test "$EUID" = 0
exec 9>/run/teyza-margin170.lock
flock -n 9
S=teyza-margin170
D=/opt/$S
OUT=/var/lib/$S
W=$(mktemp -d /root/teyza-margin170.XXXXXX)
echo "Private backup $W"
test -f /etc/nginx/teyza-supplier-queue-161.htpasswd
test "$(systemctl show teyza-gadgetgyz-163.service -p User --value)" = teyza-cj-pilot
nginx -t
cat >"$W/generate.py" <<'CODE'
import datetime as dt,hashlib,json,os,pathlib,sys,tempfile,time,re
P=pathlib.Path
ROOT=P('/var/lib/teyza-gadgetgyz-163')
OUT=P('/var/lib/teyza-margin170')
UTC=dt.timezone.utc
def date(s):return dt.datetime.fromisoformat(s.replace('Z','+00:00')).astimezone(UTC)
def iso(t):return t.isoformat(timespec='seconds').replace('+00:00','Z')
def valid(x):return type(x)==int and 0<x<=10000000
def floor(cost):return (cost*100+92)//93
def fee(amount,method='card'):
 bps={'card':290,'international':310,'eft':200}[method]
 flat=100 if method=='international' or (method=='card' and amount>=1000) else 0
 return ((bps*amount+flat*10000)*115+500000)//1000000
def approved(cost,price):
 return valid(cost) and valid(price) and price>=floor(cost) and price-cost-(price*334+9999)//10000-115>=500
def build(cat,review,deals,now):
 start,end=date(cat['generatedAt']),date(cat['validUntil'])
 if not(start<=now<end<=start+dt.timedelta(minutes=30) and cat['schema']==1 and cat['scope']=='gadgetgyz_domestic_browse' and cat['currency']=='ZAR'):raise ValueError('Catalogue invalid')
 byid={}
 for r in review['rows']:
  if r.get('reason')!='browse_eligible':continue
  key=hashlib.sha256(('gadgetgyz-public\0'+r['sku']).encode()).hexdigest()
  if key in byid:raise ValueError('Duplicate sku')
  byid[key]=r
 promos={}
 if deals and deals.get('schema')==169 and deals.get('currency')=='ZAR' and start<=date(deals['generatedAt'])<=now<date(deals['validUntil'])<=end:
  for x in deals['entries']:
   if x.get('marginVerified') is True:promos[x['id']]=x
 until=min(end,now+dt.timedelta(minutes=5))
 entries=[];rows=[];seen=set()
 for p in cat['entries']:
  key=p['id']
  if key in seen:raise ValueError('Duplicate product')
  seen.add(key)
  r=byid.get(key)
  if not r or not (p.get('source')=='gadgetgyz_domestic_browse' and p.get('published') is True and p['currency']=='ZAR' and p['validUntil']==cat['validUntil'] and r['title']==p['title'] and r['category']==p['category'] and r['quantity']>=10 and p['priceCents']==r['referenceRetailCents']):continue
  cost,base=r.get('unitCostCents'),p['priceCents']
  if not valid(cost) or not valid(base):continue
  price=max(base,floor(cost))
  # Only resolve rounding shortfalls automatically. Hold material increases for review.
  if price>base+1 or not approved(cost,price):continue
  offer=promos.get(key,{})
  sale=offer.get('sale')
  if offer.get('regular')==base and valid(sale) and sale<base and approved(cost,sale):
   until=min(until,date(deals['validUntil']))
  else:sale=price
  entries.append(dict(id=key,regular=base,approvedRegular=price,sale=sale,marginVerified=True,minimumBps=700))
  rows.append([r['sku'],p['title'],cost,base,price,sale])
 if not entries:raise ValueError('No verified inventory')
 public=dict(schema=170,currency='ZAR',generatedAt=iso(now),validUntil=iso(until),entries=entries)
 return public,dict(generatedAt=iso(now),validUntil=iso(until),held=len(seen)-len(rows),rows=rows)
def read(p):
 if p.is_symlink() or not p.is_file() or p.stat().st_mode&0o022:raise ValueError('Wrong permissions')
 return json.loads(p.read_bytes())
def write(p,text,mode):
 with tempfile.NamedTemporaryFile('w',dir=p.parent,delete=False) as f:
  f.write(text);f.flush();os.fchmod(f.fileno(),mode)
 os.replace(f.name,p)
def main():
 now=dt.datetime.now(UTC)
 path=ROOT/'private/review.json'
 if not -5<=time.time()-path.stat().st_mtime<=1800:raise ValueError('Stale costs')
 cat=read(ROOT/'public/catalogue.json')
 rev=read(path)
 try:deals=read(P('/var/lib/teyza-promotions169/current.json'))
 except (OSError,ValueError):deals=None
 prices,admin=build(cat,rev,deals,now)
 template=P('/opt/teyza-margin170/dashboard.html').read_text()
 data=json.dumps(admin,ensure_ascii=True,separators=(',',':')).replace('<',r'\u003c').replace('>',r'\u003e').replace('&',r'\u0026')
 write(OUT/'dashboard.html',template.replace('@@DATA@@',data),0o640)
 write(OUT/'prices.json',json.dumps(prices,separators=(',',':')),0o644)
 print('Approved',len(admin['rows']),'cent adjustments',sum(x[4]>x[3] for x in admin['rows']),'held',admin['held'])
if __name__=='__main__':main()
CODE
cat >"$W/test.py" <<'CODE'
from generate import *
now=dt.datetime.now(UTC)
end=iso(now+dt.timedelta(minutes=20))
def fixture(cost,base,sale=None):
 sku='test'
 key=hashlib.sha256(b'gadgetgyz-public\0test').hexdigest()
 cat=dict(schema=1,generatedAt=iso(now-dt.timedelta(minutes=1)),validUntil=end,currency='ZAR',scope='gadgetgyz_domestic_browse',entries=[dict(id=key,title='Example',category='test',validUntil=end,priceCents=base,published=True,currency='ZAR',source='gadgetgyz_domestic_browse')])
 rev=dict(rows=[dict(reason='browse_eligible',sku=sku,title='Example',category='test',quantity=10,unitCostCents=cost,referenceRetailCents=base)])
 deal=dict(schema=169,currency='ZAR',generatedAt=iso(now),validUntil=iso(now+dt.timedelta(minutes=3)),entries=[dict(id=key,sale=sale,regular=base,marginVerified=True)])
 return cat,rev,deal
for n in range(1,100001):
 m=floor(n)
 assert m*93>=100*n>(m-1)*93
assert fee(999)==33 and fee(1000)==148 and fee(10000)==449 and fee(10000,'international')==472 and fee(10000,'eft')==230
p,a=build(*fixture(18601,20001),now)
assert a['rows'][0][4:]==[20002,20002]
assert set(p['entries'][0])=={'id','regular','approvedRegular','sale','marginVerified','minimumBps'}
assert build(*fixture(32550,55000,35000),now)[1]['rows'][0][5]==35000
assert build(*fixture(32551,55000,35000),now)[1]['rows'][0][5]==55000
assert build(*fixture(35000,55000,35000),now)[1]['rows'][0][5]==55000
for args,when in [(fixture(9303,10000),now),(fixture(925,995),now),(fixture(93000,100000),now+dt.timedelta(hours=1))]:
 try:build(*args,when)
 except ValueError:continue
 raise AssertionError('Expected hold')
print('Validated 100,000 price boundaries, promotions, expiry, fee estimates and public fields')
CODE
cat >"$W/dashboard.html" <<'CODE'
<!doctype html>
<html lang="en-ZA"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Profitability · Teyza Admin</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f6f6;font:15px/1.5 system-ui;color:#122f30;font-variant-numeric:tabular-nums}
main,nav{max-width:1220px;padding:0 4%;margin:auto}header{background:#063d38;color:white}nav,.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}nav{padding-block:18px}nav strong{font-size:21px;letter-spacing:-.6px}nav span{color:#e9ca82}a{color:#076554}nav a{color:white}main{padding-block:30px}h1,h2,p{margin:0}h1{font-size:32px;letter-spacing:-1px}h2{font-size:19px}small,p,label{color:#536867;font-size:13px}section,article{background:white;border-radius:16px;border:1px solid #dbe6e2;padding:20px;min-width:0}section,.grid{margin:18px 0}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}article b{display:block;font-size:25px;letter-spacing:-.6px;color:#075646}article:first-child{background:#0b5149}article:first-child *{color:white}input,select,button{font:inherit;color:#123d39;background:white;border:1px solid #bfcecb;border-radius:9px;padding:10px;max-width:100%;min-width:0}input,select{width:100%}label{display:grid;gap:5px}button{cursor:pointer;background:#0b5149;color:white}button:hover{background:#087863}.scroll{overflow:auto;max-height:525px;margin:15px -10px 0}table{border-collapse:collapse;font-size:13px;width:100%;text-align:right;white-space:nowrap}td,th{padding:12px 10px;border-bottom:1px solid #e0e9e5}th{position:sticky;top:0;color:#47615a;background:#f1f6f4}td:first-child,th:first-child{text-align:left;white-space:normal;min-width:230px}td button{text-align:left;padding:0;border:0;background:none;color:#065f50;font-weight:600}td button:hover{background:#f0faf7}td small{display:block}tr.active{background:#ecf8f4}.tag{padding:6px 10px;border-radius:8px;background:#e3f6ee;color:#11614a;font-size:13px}.bad{color:#a93722!important}#calc{border-top:4px solid #c7a45d}#product{font-weight:650;color:#075646;margin-top:8px}#summary{font-size:16px;padding:12px 0}#summary b{font-size:21px}#search{width:255px}.fields{grid-template-columns:1fr 1fr 1fr 1fr 1fr}footer{color:#57716a;font-size:13px;padding:8px}
@media(max-width:800px){.grid{grid-template-columns:1fr 1fr}article,section{padding:14px}article b{font-size:20px}h1{font-size:26px}#search{width:100%}}@media(max-width:375px){.grid{grid-template-columns:1fr}}
</style>
<header><nav><strong>Teyza <span>/ Admin</span></strong><a href="/admin/supplier-orders">Supplier order desk →</a></nav></header>
<main><div class="row"><h1>Product profitability</h1><span class="tag" id="status"></span></div>
<p>GadgetGyz · Manual fulfilment · Build 170 test prices</p>
<div class="grid">
<article><small>Approved at ≥ 7% gross</small><b id="count"></b></article>
<article><small>Average gross margin</small><b id="avg"></b></article>
<article><small>Rounding corrections</small><b id="fix"></b></article>
<article><small>Held for review</small><b id="held"></b></article>
</div>
<section id="calc"><div class="row"><h2>Order calculator</h2><select id="method" style="width:auto"><option value="290">Local card</option><option value="200">Capitec Pay / Ozow EFT</option><option value="310">International card</option></select></div>
<p id="product"></p>
<div class="grid fields">
<label>Units<input type="number" id="qty" value="1" min="1" step="1"></label>
<label>Unit cost (R)<input id="cost" type="number" step="0.01" min="0"></label>
<label>Delivery charged (R)<input id="ship" type="number" step="0.01" min="0" value="0"></label>
<label>Courier cost (R)<input id="courier" type="number" step="0.01" min="0" placeholder="Same as charged"></label>
<label>Actual fee (R)<input id="actual" type="number" step="0.01" min="0" placeholder="Use estimate"></label></div>
<div id="summary" class="row" aria-live="polite"></div>
<p id="note"></p><p>Estimates include 15% VAT on Paystack fees and use the full customer total. Enter an actual fee to replace the estimate. Calculator changes stay on this page.</p>
</section>
<section><div class="row"><h2>Catalogue</h2><input id="search" type="search" placeholder="Find a product or SKU" aria-label="Find a product or SKU">
<select id="filter" style="width:auto" aria-label="Filter catalogue"><option value="all">All approved items</option><option value="fixed">Rounding corrections</option><option value="promo">Promotions</option><option value="low">Under R5 after fee</option></select></div>
<p>Select a product for the calculator. Table estimates assume one unit with no delivery charge.</p>
<div class="scroll"><table><thead><tr><th>Product / SKU</th><th>Cost</th><th>Original</th><th>Teyza</th><th>Gross</th><th>Margin</th><th>Est. fee</th><th>After fee</th></tr></thead><tbody id="items"></tbody></table></div>
<div class="row" style="margin-top:16px"><button id="prev">Previous</button><span id="pages"></span><button id="next">Next</button></div></section>
<footer>Gross margin is product revenue less supplier cost, divided by product revenue. Contribution excludes overhead, refunds, income tax and VAT adjustments on sales. These are projections from the current feed, not settled earnings. <a href="https://paystack.com/za/pricing" rel="noreferrer">Paystack rates</a> · <a href="">Refresh</a></footer></main>
<script id="data" type="application/json">@@DATA@@</script>
<script>
'use strict';
const el=id=>document.getElementById(id),data=JSON.parse(el('data').textContent),rows=data.rows;
const rand=n=>(n<0?'−':'')+'R'+(Math.abs(n)/100).toFixed(2);
const percent=n=>n.toFixed(2)+'%';
const value=(id,txt)=>el(id).textContent=txt;
function fee(cents){
 const bps=Number(el('method').value),flat=bps===310||(bps===290&&cents>=1000)?100:0;
 return Math.floor(((cents*bps+flat*10000)*115+500000)/1000000);
}
let page=0,chosen=rows[0];
function status(){
 const stale=Date.now()>=Date.parse(data.validUntil);
 el('status').classList.toggle('bad',stale);
 value('status',(stale?'Expired · refresh':'Updated')+' '+new Date(data.generatedAt).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'})+' SAST');
}
status();setInterval(status,15000);
value('count',rows.length);value('held',data.held);
value('fix',rows.filter(r=>r[4]>r[3]).length);
value('avg',percent(rows.reduce((s,r)=>s+100*(r[5]-r[2])/r[5],0)/rows.length));
function calc(){
 const units=Number(el('qty').value);
 const cents=id=>Math.round(Number(el(id).value)*100);
 const cost=cents('cost'),delivery=cents('ship'),carrier=el('courier').value===''?delivery:cents('courier');
 const total=chosen[5]*units+delivery,estimated=el('actual').value==='',processing=estimated?fee(total):cents('actual');
 const gross=(chosen[5]-cost)*units,left=gross+delivery-carrier-processing;
 el('summary').replaceChildren();
 if([...document.querySelectorAll('#calc input')].some(x=>!x.validity.valid)||!el('cost').value||units<1||![cost,delivery,carrier,total,processing,units].every(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000000)){
  value('note','Check quantity and rand amounts.');return;
 }
 for(const [label,x] of [['Customer total',total],['Gross profit',gross],[estimated?'Estimated fee':'Entered fee',processing],['Contribution',left]]){
  const div=document.createElement('div'),b=document.createElement('b');div.textContent=label+' ';b.textContent=rand(x);
  if(x<0)b.className='bad';div.append(b);el('summary').append(div);
 }
 value('note','Product margin '+percent(100*(chosen[5]-cost)/chosen[5])+(cost*100>chosen[5]*93?' · Below the 7% minimum':'')+' · Delivery difference '+rand(delivery-carrier));
}
function choose(r){
 chosen=r;value('product',r[1]+' · '+rand(r[5])+' each');
 el('cost').value=(r[2]/100).toFixed(2);el('actual').value='';calc();
}
function render(){
 const q=el('search').value.toLowerCase(),mode=el('filter').value;
 const matches=rows.filter(r=>(r[0]+' '+r[1]).toLowerCase().includes(q)&&(mode==='all'||mode==='fixed'&&r[4]>r[3]||mode==='promo'&&r[5]<r[3]||mode==='low'&&r[5]-r[2]-fee(r[5])<500));
 const body=el('items');body.replaceChildren();
 page=Math.max(0,Math.min(page,Math.ceil(matches.length/40)-1));
 for(const r of matches.slice(page*40,page*40+40)){
  const tr=body.insertRow(),name=tr.insertCell(),button=document.createElement('button'),sku=document.createElement('small');
  if(r===chosen)tr.className='active';
  button.textContent=r[1];sku.textContent=r[0];name.append(button,sku);
  button.onclick=()=>{choose(r);render();el('calc').scrollIntoView()};
  const g=r[5]-r[2],f=fee(r[5]);
  for(const t of [rand(r[2]),rand(r[3]),rand(r[5]),rand(g),percent(100*g/r[5]),rand(f),rand(g-f)])tr.insertCell().textContent=t;
 }
 value('pages',matches.length?(page*40+1)+'–'+Math.min(matches.length,(page+1)*40)+' of '+matches.length:'No matches');
 el('prev').disabled=page===0;el('next').disabled=(page+1)*40>=matches.length;
 document.querySelector('.scroll').scrollTop=0;
}
for(const x of document.querySelectorAll('#calc input'))x.oninput=calc;
for(const id of ['filter','search','method'])el(id).oninput=()=>{page=0;calc();render()};
el('next').onclick=()=>{page++;render()};el('prev').onclick=()=>{page--;render()};
choose(chosen);render();
</script></html>
CODE
python3 -IB - "$W" <<'PY'
import runpy,sys
sys.path.insert(0,sys.argv[1])
runpy.run_path(sys.argv[1]+'/test.py')
PY
verify(){
 curl --disable --proto '=https' -fsS --retry 2 --max-time 30 https://teyza.co.za/api/teyza-prices-170.json -o "$W/prices"
 python3 -I - "$W/prices" <<'PY'
import sys,json,datetime as dt
d=json.load(open(sys.argv[1]))
assert d['schema']==170 and d['currency']=='ZAR' and d['entries']
assert dt.datetime.fromisoformat(d['validUntil'].replace('Z','+00:00'))>dt.datetime.now(dt.timezone.utc)
assert all(set(x)=={'id','regular','approvedRegular','sale','marginVerified','minimumBps'} and x['minimumBps']==700 and x['marginVerified'] is True for x in d['entries'])
print('7% gross margin approved:',len(d['entries']))
print('One-cent corrections:',sum(x['approvedRegular']>x['regular'] for x in d['entries']))
print('Approved promotions:',sum(x['sale']<x['regular'] for x in d['entries']))
PY
 for page in profitability supplier-orders;do
  test "$(curl --disable --proto '=https' -sS --max-time 20 -o /dev/null -w '%{http_code}' https://admin.teyza.co.za/admin/$page)" = 401
 done
 echo 'Private admin access checks passed'
}
for f in "$D" "$OUT" "/etc/systemd/system/$S.service" "/etc/systemd/system/$S.timer";do test ! -L "$f";done
if systemctl is-active -q "$S.timer" && cmp -s "$D/generate.py" "$W/generate.py" && cmp -s "$D/dashboard.html" "$W/dashboard.html";then
 systemctl start "$S.service"
 verify
 exit
fi
test ! -e "$D" && test ! -e "/etc/systemd/system/$S.service" && test ! -e "/etc/systemd/system/$S.timer" || { echo "Different deployment already present"; exit 1; }
python3 -I - "$W" <<'PY'
import pathlib,sys,re,shutil,hashlib,base64,subprocess
P=pathlib.Path
w=P(sys.argv[1])
main=P('/etc/nginx/sites-enabled/teyza-main-domain.conf').resolve()
sites={p.resolve():p.resolve().read_text() for p in P('/etc/nginx/sites-enabled').iterdir() if p.is_file()}
def server(domain):
 hits=[]
 for path,s in sites.items():
  matches=list(re.finditer(r'(?m)^[ \t]*server\s*\{',s))
  for i,m in enumerate(matches):
   end=matches[i+1].start() if i+1<len(matches) else len(s)
   b=s[m.end():end]
   if not re.search(r'(?m)^\s*listen\s+(?:[^\s;]+:)?443\b',b):continue
   for n in re.finditer(r'(?m)^[ \t]*server_name\s+([^;]+);[^\n]*\n',b):
    if domain in n[1].split():hits.append((path,m.end()+n.end(),end))
 if len(hits)!=1:sys.exit('Expected one HTTPS server for '+domain)
 return hits[0]
pub,at,_=server('teyza.co.za')
assert pub==main and 'teyza-prices-170.json' not in sites[pub]
sites[pub]=sites[pub][:at]+"""    location = /api/teyza-prices-170.json {
        alias /var/lib/teyza-margin170/prices.json;
        disable_symlinks on;
        default_type application/json;
        expires -1;
        limit_except GET { deny all; }
    }
"""+sites[pub][at:]
adm,at,end=server('admin.teyza.co.za')
s=sites[adm]
assert '/admin/profitability' not in s
b=s[at:end]
m=re.search(r'location\s+=\s+/admin/supplier-orders\s*\{',b)
assert m and 'teyza-supplier-queue-161.htpasswd' in b
if '--with-http_sub_module' in subprocess.getoutput('nginx -V'):
 pos=at+m.end()
 s=s[:pos]+"""
        sub_filter '<h1>Supplier order desk</h1>' '<h1>Supplier order desk</h1><p><a href="/admin/profitability">Product profitability</a></p>';
        sub_filter_once on;
"""+s[pos:]
else:print('Direct dashboard link only. nginx sub_filter unavailable.')
js=(w/'dashboard.html').read_text().split('<script>')[1].split('</script>')[0]
digest=base64.b64encode(hashlib.sha256(js.encode()).digest()).decode()
sites[adm]=s[:at]+"""    location = /admin/profitability {
        satisfy all;
        auth_basic "Teyza supplier order desk";
        auth_basic_user_file /etc/nginx/teyza-supplier-queue-161.htpasswd;
        alias /var/lib/teyza-margin170/dashboard.html;
        disable_symlinks on;
        default_type text/html;
        charset utf-8;
        add_header Cache-Control "private, no-store" always;
        add_header X-Frame-Options DENY always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
        add_header Content-Security-Policy "default-src 'none'; script-src 'sha256-@@HASH@@'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" always;
        limit_except GET { deny all; }
    }
""".replace('@@HASH@@',digest)+s[at:]
for i,path in enumerate(dict.fromkeys([pub,adm])):
 assert path.stat().st_uid==0 and not path.stat().st_mode&0o022 and path.is_relative_to('/etc/nginx')
 shutil.copy2(path,w/('old'+str(i)))
 (w/('file'+str(i))).write_text(str(path))
 (w/('new'+str(i))).write_text(sites[path])
PY
NG=$(ps -eo user,comm | awk '$2=="nginx" && $1!="root"{print $1}' | sort -u)
test -n "$NG"
G=$(id -gn "$NG")
changed=0
rollback(){
 trap - ERR
 if ((changed));then
  for i in 0 1;do if test -f "$W/applied$i";then cp -p "$W/old$i" "$(cat "$W/file$i")";fi;done
  nginx -t && systemctl reload nginx
 fi
 systemctl disable --now "$S.timer" || true
 systemctl stop "$S.service" || true
 rm -f "/etc/systemd/system/$S.timer" "/etc/systemd/system/$S.service" "$D/generate.py" "$D/dashboard.html"
 rmdir "$D" || true
 systemctl daemon-reload
 echo 'Build 170 pricing rolled back'
}
install -d -m 0755 "$D"
trap rollback ERR
install -d -m 2750 -o teyza-cj-pilot -g "$G" "$OUT"
chmod 2750 "$OUT"
install -m 0644 "$W/generate.py" "$W/dashboard.html" "$D/"
cat >"/etc/systemd/system/$S.service" <<'UNIT'
[Unit]
Description=Teyza Build 170 pricing and profitability
After=teyza-gadgetgyz-163.service
[Service]
Type=oneshot
User=teyza-cj-pilot
ExecStart=/usr/bin/python3 -IB /opt/teyza-margin170/generate.py
ProtectSystem=strict
ReadWritePaths=/var/lib/teyza-margin170
ProtectHome=yes
PrivateNetwork=yes
PrivateTmp=yes
NoNewPrivileges=yes
UMask=0077
UNIT
cat >"/etc/systemd/system/$S.timer" <<'UNIT'
[Unit]
Description=Recheck Teyza test prices each minute
[Timer]
OnBootSec=30s
OnUnitInactiveSec=60s
AccuracySec=5s
[Install]
WantedBy=timers.target
UNIT
chmod 0644 "/etc/systemd/system/$S.service" "/etc/systemd/system/$S.timer"
systemctl daemon-reload
systemctl start "$S.service"
runuser -u "$NG" -- test -r "$OUT/dashboard.html"
runuser -u "$NG" -- test -r "$OUT/prices.json"
for i in 0 1;do
 if test -f "$W/file$i";then
  path=$(cat "$W/file$i")
  cmp "$path" "$W/old$i"
  changed=1
  touch "$W/applied$i"
  cat "$W/new$i" >"$path"
 fi
done
nginx -t
systemctl reload nginx
sleep 2
verify
systemctl enable --now "$S.timer"
trap - ERR
echo 'Build 170 test prices ready. Manual fulfilment and payment settings unchanged.'
echo 'https://admin.teyza.co.za/admin/profitability'
