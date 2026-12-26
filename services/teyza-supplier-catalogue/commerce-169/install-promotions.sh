#!/bin/bash
set -euo pipefail
umask 077
test "$EUID" = 0
exec 9>/run/teyza-promo169.lock
flock -n 9
S=teyza-promotions169
SITE=$(realpath /etc/nginx/sites-enabled/teyza-main-domain.conf)
[[ "$SITE" == /etc/nginx/sites-available/teyza-main-domain.conf ]]
[[ $(systemctl show teyza-gadgetgyz-163.service -p User --value) == teyza-cj-pilot ]]
W=$(mktemp -d /root/promo169.XXXXXX)
echo "Backup $W"
nginx -t
cp -p "$SITE" "$W/site"
cat >"$W/sync.py" <<'CODE'
import datetime as dt,hashlib,json,os,pathlib,sys,tempfile,time,urllib.request
P=pathlib.Path
BASE=P('/var/lib/teyza-gadgetgyz-163')
OUTPUT=P('/var/lib/teyza-promotions169/current.json')
UTC=dt.timezone.utc
def instant(value):
 return dt.datetime.fromisoformat(value.replace('Z','+00:00')).astimezone(UTC)
def iso(t):
 return t.isoformat(timespec='seconds').replace('+00:00','Z')
def identifier(sku):
 return hashlib.sha256(('gadgetgyz-public\0'+sku).encode()).hexdigest()
def positive(n):
 return type(n)==int and 0<n<=10000000
def eligible(cost,price):
 # Gross margin in cents and the existing minimum after estimated product fees.
 return (positive(cost) and positive(price) and cost*100<=price*93
         and price-cost-(price*334+9999)//10000-115>=500)
def project(catalogue,review,sales,now):
 start=instant(catalogue['generatedAt'])
 end=instant(catalogue['validUntil'])
 if not (catalogue['currency']=='ZAR' and catalogue['scope']=='gadgetgyz_domestic_browse'
         and start<=now<end<=start+dt.timedelta(minutes=30)):
  raise ValueError('Stale or invalid catalogue')
 by_id={}
 for r in review['rows']:
  if r.get('reason')!='browse_eligible':continue
  key=identifier(r['sku'])
  if key in by_id:raise ValueError('Duplicate review')
  by_id[key]=r
 public={p['id']:p for p in catalogue['entries']}
 if len(public)!=len(catalogue['entries']):raise ValueError('Duplicate offers')
 seen=set()
 result=[]
 for row in sales:
  sku=row.get('sku')
  if not isinstance(sku,str) or not sku:continue
  key=identifier(sku)
  if key in seen:raise ValueError('Ambiguous promotion')
  seen.add(key)
  r,p=by_id.get(key),public.get(key)
  if not p or not r:continue
  if (row.get('type')!='simple' or row.get('on_sale') is not True or
      row.get('is_in_stock') is not True or row.get('is_purchasable') is not True or
      row.get('is_on_backorder') is True):continue
  if (p.get('published') is not True or p.get('currency')!='ZAR' or
      p.get('validUntil')!=catalogue['validUntil'] or p['title']!=r['title'] or
      p['category']!=r['category'] or r['quantity']<10 or
      p['priceCents']!=r['referenceRetailCents']):continue
  v=row['prices']
  if v.get('currency_code')!='ZAR' or v.get('currency_minor_unit')!=2:continue
  regular,sale=v.get('regular_price'),v.get('sale_price')
  if not all(isinstance(x,str) and x.isdecimal() and len(x)<=8 for x in [regular,sale]):continue
  if sale!=v.get('price') or int(regular)!=p['priceCents'] or int(regular)<=int(sale):continue
  if not eligible(r.get('unitCostCents'),int(sale)):continue
  result.append(dict(id=key,regular=int(regular),sale=int(sale),marginVerified=True))
 return dict(schema=169,currency='ZAR',generatedAt=iso(now),
             validUntil=iso(min(end,now+dt.timedelta(minutes=6))),entries=result)
class Stay(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args):return None
def deals():
 client=urllib.request.build_opener(Stay)
 rows=[]
 page=1
 while page<=100:
  url='https://gadgetgyz.com/wp-json/wc/store/v1/products?on_sale=true&per_page=100&page='+str(page)
  with client.open(urllib.request.Request(url,headers={'Accept':'application/json','User-Agent':'Teyza/169 promotion checker'}),timeout=25) as res:
   data=json.loads(res.read(12000000))
   if not isinstance(data,list):raise ValueError('Invalid product response')
   rows+=data
   if page>=int(res.headers.get('X-WP-TotalPages','1')):return rows
   page+=1
 raise ValueError('Too many pages')
def read(path):
 if path.is_symlink() or not path.is_file() or path.stat().st_mode&0o022:raise ValueError('Invalid feed permissions')
 return json.loads(path.read_bytes())
def sync():
 sales=deals()
 now=dt.datetime.now(UTC)
 review=BASE/'private/review.json'
 if not -5<=time.time()-review.stat().st_mtime<=1800:raise ValueError('Stale cost review')
 data=project(read(BASE/'public/catalogue.json'),read(review),sales,now)
 with tempfile.NamedTemporaryFile(mode='w',dir=OUTPUT.parent,delete=False) as f:
  json.dump(data,f,separators=(',',':'))
  f.flush()
  os.fchmod(f.fileno(),0o644)
 os.replace(f.name,OUTPUT)
 print('Public deals checked',len(sales),'approved for Teyza',len(data['entries']))
if __name__=='__main__':
 try:sync()
 except Exception as exc:
  print('Refresh failed',type(exc).__name__,'Expired deals revert to regular price.',file=sys.stderr)
  sys.exit(1)

CODE
cat >"$W/test.py" <<'CODE'
from sync import *
now=dt.datetime.now(UTC)
end=iso(now+dt.timedelta(minutes=14))
sku='9642'
p=dict(id=identifier(sku),currency='ZAR',priceCents=55000,title='Scale',category='Test',published=True,validUntil=end)
c=dict(entries=[p],currency='ZAR',scope='gadgetgyz_domestic_browse',generatedAt=iso(now),validUntil=end)
r=dict(sku=sku,unitCostCents=35000,referenceRetailCents=55000,reason='browse_eligible',quantity=20,title='Scale',category='Test')
s=dict(sku=sku,type='simple',is_in_stock=True,is_purchasable=True,on_sale=True,prices=dict(regular_price='55000',sale_price='35000',price='35000',currency_code='ZAR',currency_minor_unit=2))
def check(**kwargs):return project(c,{'rows':[r]},[{**s,**kwargs}],now)['entries']
assert not check()
r['unitCostCents']=32551
assert not check()
r['unitCostCents']=32550
assert check()==[dict(id=p['id'],sale=35000,regular=55000,marginVerified=True)]
assert not check(on_sale=False) and not check(sku='other') and not check(is_in_stock=False)
assert not check(prices={**s['prices'],'currency_code':'USD'})
assert not eligible(9300,10000)
assert not check(prices={**s['prices'],'price':'34000'})
try:project(c,{'rows':[r]},[s],now+dt.timedelta(minutes=15))
except ValueError:pass
else:raise AssertionError
print('Margin, fee floor, expiry, matching, currency, stock and sale checks passed')

CODE
python3 -IB - "$W" <<'PY'
import sys,runpy
sys.path.insert(0,sys.argv[1])
runpy.run_path(sys.argv[1]+'/test.py')
PY
python3 -I - "$W" <<'PY'
import pathlib,sys,re
w=pathlib.Path(sys.argv[1])
s=(w/'site').read_text()
starts=list(re.finditer(r'(?m)^[ \t]*server\s*\{',s))
matches=[]
for i,m in enumerate(starts):
 b=s[m.end():starts[i+1].start() if i+1<len(starts) else len(s)]
 if not re.search(r'(?m)^\s*listen\s+(?:[^\s;]+:)?443\b',b):continue
 for n in re.finditer(r'(?m)^[ \t]*server_name\s+([^;]+);[^\n]*\n',b):
  if 'teyza.co.za' in n[1].split():matches.append(m.end()+n.end())
if len(matches)!=1:sys.exit('Expected one Teyza HTTPS vhost. No changes.')
at=matches[0]
route="""    location = /api/teyza-promotions-169.json {
        alias /var/lib/teyza-promotions169/current.json;
        disable_symlinks on;
        default_type application/json;
        expires -1;
        limit_except GET { deny all; }
    }
"""
if '/api/teyza-promotions-169.json' in s:
 if route not in s:sys.exit('Unexpected preview route')
else:s=s[:at]+route+s[at:]
(w/'next').write_text(s)
PY

D=/opt/$S
for f in "$D" "/etc/systemd/system/$S.service" "/etc/systemd/system/$S.timer";do test ! -L "$f";done
if systemctl is-active -q "$S.timer" && cmp -s "$D/sync.py" "$W/sync.py" && cmp -s "$W/next" "$SITE";then
 systemctl start "$S.service"
 echo 'Promotion refresh already installed'
 exit 0
fi
test ! -e "$D" && test ! -e "/etc/systemd/system/$S.service" && test ! -e "/etc/systemd/system/$S.timer" || { echo 'Existing deployment detected. No changes.'; exit 1; }
changed=0
rollback(){
 trap - ERR
 if ((changed));then cp -p "$W/site" "$SITE"; nginx -t && systemctl reload nginx;fi
 systemctl disable --now "$S.timer" || true
 systemctl stop "$S.service" || true
 rm -f "/etc/systemd/system/$S.timer" "/etc/systemd/system/$S.service" "$D/sync.py"
 rmdir "$D" || true
 systemctl daemon-reload
 echo 'Promotion installation rolled back'
}
install -d -m 0755 "$D"
trap rollback ERR
install -m 0644 "$W/sync.py" "$D/sync.py"
cat >"/etc/systemd/system/$S.service" <<'UNIT'
[Unit]
Description=Teyza 169 approved public discounts only
After=network-online.target
[Service]
Type=oneshot
User=teyza-cj-pilot
ExecStart=/usr/bin/python3 -IB /opt/teyza-promotions169/sync.py
StateDirectory=teyza-promotions169
StateDirectoryMode=0755
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
NoNewPrivileges=yes
UMask=0077
TimeoutStartSec=85
UNIT
cat >"/etc/systemd/system/$S.timer" <<'UNIT'
[Unit]
Description=Refresh Teyza test promotions
[Timer]
OnBootSec=45s
OnUnitInactiveSec=3min
AccuracySec=10s
[Install]
WantedBy=timers.target
UNIT
chmod 644 "/etc/systemd/system/$S.service" "/etc/systemd/system/$S.timer"
systemctl daemon-reload
systemctl start "$S.service"
cmp "$SITE" "$W/site"
changed=1
cat "$W/next" > "$SITE"
nginx -t
systemctl reload nginx
sleep 2
curl --disable --proto '=https' -fsS --retry 2 --max-time 25 https://teyza.co.za/api/teyza-promotions-169.json -o "$W/https"
python3 -I - "$W/https" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
assert d['schema']==169 and d['currency']=='ZAR' and all(set(x)=={'id','sale','regular','marginVerified'} and x['marginVerified'] is True for x in d['entries'])
print('Approved promotions on HTTPS',len(d['entries']))
PY
systemctl enable --now "$S.timer"
trap - ERR
echo 'BUILD 169 PROMOTION SYNC ACTIVE. No order or payment settings changed.'
