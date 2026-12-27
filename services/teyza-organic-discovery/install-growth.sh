#!/bin/bash
set -Eeuo pipefail
export SYSTEMD_PAGER=cat PAGER=cat
umask 077
trap 'echo "Stopped at line $LINENO"' ERR
if [[ ${1:-} == test ]];then
 W=$(mktemp -d)
 trap 'rm -rf "$W"' EXIT
else
 [[ $EUID == 0 && ${1:-} == install ]]
 exec 9>/run/teyza-organic-expand.lock
 flock -w 12 9 || { echo 'Catalogue deployment busy';exit 1; }
 W=$(mktemp -d /root/teyza-enrichment-XXXXXX)
 echo "Private record $W"
fi
cd "$W"
cat > gg_public.py <<'MODULE_END'
import collections,datetime,hashlib,html,json,re,subprocess,sys,time,unicodedata
from pathlib import Path
from html.parser import HTMLParser

def norm(s):
    return ' '.join(unicodedata.normalize('NFKC',html.unescape(s)).casefold().split())

def gtin(s):
    return bool(re.fullmatch(r'(?:[0-9]{8}|[0-9]{12,14})',s) and len(set(s))>1 and
                sum(int(c)*(1 if n%2==0 else 3) for n,c in enumerate(s[::-1]))%10==0)

class Specs(HTMLParser):
    def __init__(self):
        super().__init__()
        self.text=[]
    def handle_starttag(self,t,attrs):
        if t in ('li','p','br','tr','div','h3','h4'):self.text.append('\n')
        if t in ('td','th'):self.text.append(' ')
    def handle_endtag(self,t):
        if t in ('li','p','tr','div','h3','h4'):self.text.append('\n')
    def handle_data(self,data):
        self.text.append(data)

def extract(p):
    fields={'brand':{},'gtin':{},'mpn':{}}
    def add(label,value):
        if not isinstance(value,str) or not isinstance(label,str):return
        k=re.sub('[^a-z0-9]','',label.lower())
        v=' '.join(html.unescape(value).split())
        if not v or norm(v) in ('na','none','n/a','generic','unknown','unbranded','gadgetgyz','other','no brand'):return
        if k in ('brand','brands','productbrand','pabrand'):
            key='brand'
            if not re.fullmatch(r"[\w][\w .&'()+-]{0,49}",v):return
        elif k in ('manufacturerpartnumber','mpn','manufacturerpartno','pampn'):
            key='mpn'
            if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9()/+._ -]{1,69}',v):return
        elif k in ('gtin','gtin8','gtin12','gtin13','gtin14','ean','ean13','upc','barcode','eanbarcode','globaluniqueid'):
            key='gtin'
            if not gtin(v):return
        else:return
        fields[key][norm(v)]=v
    for k in ['brand','gtin','ean','mpn','global_unique_id','barcode','upc']:add(k,p.get(k))
    for b in p.get('brands') or []:
        if isinstance(b,dict):add('brand',b.get('name'))
    for a in p.get('attributes') or []:
        for t in a.get('terms') or []:add(a.get('name'),t.get('name'))
    for key in ['description','short_description']:
        parser=Specs()
        parser.feed(p.get(key) or '')
        for line in ''.join(parser.text).splitlines():
            label,sep,value=line.partition(':')
            if sep:add(label,value)
    return fields

def ident(s):
    return hashlib.sha256(('gadgetgyz-public\0'+s).encode()).hexdigest()

import os,stat,tempfile
from collections import Counter

CACHE=Path('/var/lib/teyza-gg-listings/catalogue.json')
PUBLIC=Path('/var/lib/teyza-organic-public/items.json')
NAMES='Parrot Products|Linkbasic|HIKSEMI|Anycubic|Scoop|Reyee|Keychron|PCBuilder|Antec|Patriot|Fanvil|ASRock|DeepCool|PXN|Acer|UGREEN|Xiaomi|Cudy|Redragon|MikroTik|Ubiquiti|Volkano|Logitech|Gizzu|Orico|Port Connect|TP-Link|Tenda|Synology|ASUS|Lenovo|Dell|Samsung|Crucial|Kingston|Corsair|SanDisk|Seagate|Western Digital|Brother|Canon|Epson|Anker|Huawei|D-Link|FSP|EcoFlow|Razer|MSI|AMD|Intel|Hikvision|Toshiba|JBL|Hisense|XPG|ADATA|Cooler Master|Kingsons|WINX'
BRANDS={norm(b):b for b in NAMES.split('|')}
def check(ok,msg):
    if not ok:raise ValueError(msg)

def scan():
    total=None
    seen=set()
    for page in range(1,201):
        if page>1:time.sleep(1)
        url='https://gadgetgyz.com/wp-json/wc/store/v1/products?per_page=100&orderby=id&order=asc&page='+str(page)
        raw=subprocess.check_output(['/usr/bin/curl','--disable','--proto','=https','-fsS','--compressed',
            '--max-filesize','24000000','--max-time','35','-A','Teyza public catalogue audit/1.0',
            '-w',r'\n%{http_code}:%header{x-wp-totalpages}:%header{x-wp-total}',url])
        body,meta=raw.rsplit(b'\n',1)
        code,count,size=meta.decode().strip().split(':')
        if total is None: total=int(size)
        check(code=='200' and 0<total==int(size)<=20000 and int(count)==(total+99)//100,'Inconsistent supplier counts')
        batch=json.loads(body)
        check(isinstance(batch,list) and 0<len(batch)<=100,'Bad page')
        for p in batch:
            check(type(p.get('id'))==int and p['id'] not in seen,'Duplicate supplier record')
            seen.add(p['id'])
            yield p
        if page%5==0:print('Supplier pages checked',page,flush=True)
        if page==int(count):break
    check(len(seen)==total,'Partial scan')

def build(products):
    records={}
    codes=Counter()
    for p in products:
        sku=p.get('sku')
        fields=extract(p)
        codes.update({x.zfill(14) for x in fields['gtin']})
        if not sku:continue
        i=ident(sku)
        if i in records:
            records[i]={'status':'duplicate SKU'}
            continue
        if p.get('type')!='simple':
            records[i]={'status':'variant or non-simple'}
            continue
        title=norm(p['name'])
        check(0<len(title)<=2000,'Unexpected supplier title')
        v={k:next(iter(d.values())) for k,d in fields.items() if len(d)==1}
        records[i]={'status':'simple','title':title,'fields':v,
                    'available':p.get('is_in_stock') is True and p.get('is_purchasable') is True,
                    'conflict':any(len(vals)>1 for vals in fields.values())}
    for r in records.values():
        g=r.get('fields',{}).get('gtin')
        if g and codes[g.zfill(14)]!=1:r['conflict']=True
    return {'updated':time.time(),'records':records}

def decision(row,rec):
    if row.get('sellerId')!='teyza':return 'outside Teyza',{}
    if not rec:return 'no SKU match',{}
    if rec['status']!='simple':return rec['status'],{}
    title=norm(row['title'])
    if rec['title']!=title:return 'title mismatch',{}
    if rec['conflict']:return 'supplier conflict',{}
    v=rec['fields']
    old=row['identifiers']
    if any(norm(old[k])!=norm(v[k]) for k in old.keys() & v.keys()):return 'existing identifier conflict',{}
    b=norm(v.get('brand',''))
    add={}
    if b in BRANDS and not old.get('brand'):add['brand']=BRANDS[b]
    brand=norm(old.get('brand',add.get('brand','')))
    # Only corroborated exact variants. No SKU, GTN or model-to-MPN inference.
    if brand=='antec' and title=='antec omni matrix 360 argb cpu liquid cooler white' and v.get('gtin')=='761345400992':
        add['gtin']='761345400992'
    if brand=='acer' and title.startswith('acer gadget e10 etbook 15.6') and all(x in title for x in ('3450u','8gb ddr4','256gb','windows 11 home')) and v.get('gtin')=='4712842946847' and v.get('mpn')=='HP.NBETB.004':
        add.update(gtin='4712842946847',mpn='HP.NBETB.004')
    if not brand:return ('no brand' if not b else 'unapproved label'),{}
    return 'approved',{k:v for k,v in add.items() if k not in old}

def plan(items,data):
    check(0<=time.time()-data['updated']<72*3600,'Expired enrichment')
    notes=Counter()
    updates={}
    for i,row in items.items():
        reason,new=decision(row,data['records'].get(i))
        notes[reason]+=1
        if new:updates[i]=new
    used=Counter()
    for i,row in items.items():
        g=row['identifiers'].get('gtin') or updates.get(i,{}).get('gtin')
        if g:used[g.zfill(14)]+=1
    for patch in updates.values():
        if 'gtin' in patch and used[patch['gtin'].zfill(14)]>1:del patch['gtin']
    return updates,notes

def load():
    with os.fdopen(os.open(CACHE,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
        st=os.fstat(f.fileno())
        check(stat.S_ISREG(st.st_mode) and st.st_size<=16000000 and not st.st_mode&0o022,'Bad enrichment cache')
        return json.load(f)

def apply(items):
    try:
        updates,_=plan(items,load())
    except Exception as exc:
        print('Base identifiers only',type(exc).__name__)
        return
    for i,patch in updates.items():
        items[i]['identifiers'].update(patch)

def refresh():
    data=build(scan())
    current=json.loads(PUBLIC.read_bytes())['items']
    updates,notes=plan(current,data)
    print('Matching summary',dict(notes))
    print('New identifier fields',dict(Counter(k for patch in updates.values() for k in patch)))
    check(notes['approved']>0,'No usable matches')
    with tempfile.NamedTemporaryFile('w',dir=CACHE.parent,delete=False) as tmp:
        json.dump(data,tmp,separators=(',',':'))
        check(tmp.tell()<16000000,'Unexpected size')
    os.replace(tmp.name,CACHE)

if __name__=='__main__':refresh()
MODULE_END
cat > validate.py <<'MODULE_END'
from pathlib import Path
import sys,time,json,collections,re
sys.path.insert(0,str(Path(__file__).parent.resolve()))
import gg_public as g

def tests():
    def product(sku,brand='LINKBASIC',title='Patch cable'):
        return dict(sku=sku,brands=[dict(name=brand)],name=title,type='simple')
    def row(title='Patch cable'):
        return dict(sellerId='teyza',title=title,identifiers={})
    a=product('01')
    r=row()
    i=g.ident('01')
    def get(*ps):return g.plan({i:r},g.build(ps))[0].get(i,{})
    assert get(a)=={'brand':'Linkbasic'}
    assert not get(a,a) and not get(dict(a,type='variable'))
    assert not get(product('01','Locally Sourced')) and not get(product('01','Unknown'))
    assert not get(product('01',title='Other cable')) and not get(product('02'))
    assert not get(dict(a,description='Brand: Cudy'))
    r['identifiers']['brand']='Other'
    assert not get(a)
    r=row();r['sellerId']='private'
    assert not get(a)
    r=row('Antec Omni Matrix 360 ARGB CPU Liquid Cooler White')
    p=dict(product('01','ANTEC',r['title']),description='EAN / Barcode: 761345400992')
    assert get(p)==dict(brand='Antec',gtin='761345400992')
    assert not get(p,dict(p,sku='02'))
    assert 'gtin' not in get(dict(p,description='GTN: 761345400992'))
    r=row('Acer Gadget E10 ETBook 15.6″ Laptop | Ryzen 5 3450U | 8GB DDR4 | 256GB NVMe | Windows 11 Home')
    p=dict(product('01','Acer',r['title']),description='<li>Manufacturer Part Number: HP.NBETB.004</li><li>EAN: 4712842946847</li>')
    assert get(p)==dict(brand='Acer',gtin='4712842946847',mpn='HP.NBETB.004')
    assert not g.gtin('4712842946848')
    try:g.plan({i:r},dict(updated=1,records={}))
    except ValueError:pass
    else:raise AssertionError()
    print('PASS offline brand, SKU, conflict, variant, seller, GTIN, MPN and expiry checks')

def verify():
    import check_meta as cm
    cm.verify()
    rows=cm.w.e.snapshot()[0]
    data=g.load()
    records=data['records']
    updates,notes=g.plan(rows,data)
    assert not any(updates.values()),'Projection has not loaded enrichment'
    print('Current inventory match report',dict(notes))
    missing=[r for r in rows.values() if 'brand' not in r['identifiers']]
    print('Brand coverage',len(rows)-len(missing),'of',len(rows),'remaining',len(missing))
    print('Unresolved supplier labels',ascii(collections.Counter(
        g.norm(records[i]['fields'].get('brand','')) for i,r in rows.items()
        if g.decision(r,records.get(i))[0]=='unapproved label').most_common(12)))
    review=json.loads(Path('/var/lib/teyza-gadgetgyz-163/private/review.json').read_bytes())['rows']
    reasons={}
    for x in review:
        if x.get('sku'):
            i=g.ident(x['sku'])
            reason=x.get('reason','unknown')
            reasons[i]=('duplicate review' if i in reasons else reason if isinstance(reason,str) and re.fullmatch('[a-zA-Z_0-9-]{1,64}',reason) else 'other')
    pool=[i for i,r in records.items() if i not in rows and r.get('available') and r['status']=='simple']
    print('Supplier marked in stock and purchasable, outside public shop (review only)',len(pool))
    print('Review status',dict(collections.Counter(reasons.get(i,'no matching review SKU') for i in pool)))
    print('No new products authorised by this scan.')
    for i in pool[:4]:print('Review example',ascii(records[i]['title'][:90]))
tests()
if sys.argv[1:] == ['verify']:verify()
MODULE_END
cat > cards.py <<'MODULE_END'
from pathlib import Path
p=Path('catalogue.py')
s=p.read_text()
anchor='    cat=category_root(r);url=path_for(i,pinned)'
assert s.count(anchor)==1
s=s.replace(anchor,anchor+'''
    ids=r.get('identifiers',{})
    brand=ids.get('brand','')
    lookup=' '.join([r['category'],brand,ids.get('mpn',''),ids.get('gtin','')]).strip()
    label=brand+' · '+cat if brand and not r['title'].casefold().startswith(brand.casefold()+' ') else cat''')
for before,after in [('data-full-category="{esc(r["category"])}"','data-full-category="{esc(lookup)}"'),('class="card-category">{esc(cat)}','class="card-category">{esc(label)}')]:
    assert s.count(before)==1
    s=s.replace(before,after)
compile(s,'catalogue.py','exec')
p.write_text(s)
MODULE_END
cat > check_meta.py <<'MODULE_END'
from pathlib import Path
import sys, json, tempfile, hashlib, time
sys.path.insert(0,str(Path(__file__).resolve().parent))
import storefront as w,listing_meta as m,project as p
def decode(doc):
    return json.loads(doc.split('<script type="application/ld+json">')[1].split('</script>')[0])
def checks():
    with tempfile.TemporaryDirectory() as d:
        f=Path(d)/'test.csv'
        i=hashlib.sha256(b'gadgetgyz-public\x00ABC').hexdigest()
        row={'title':'Demo Device'}
        f.write_text('SKU,Name,Brand,EAN,MPN,Cost\nABC,Demo Device,Demo,4006381333931,AB-001,PRIVATE\n')
        m.enrich({i:row},f)
        assert row['identifiers']==dict(brand='Demo',gtin='4006381333931',mpn='AB-001')
        f.write_text(f.read_text()+f.read_text().splitlines()[1]+'\n')
        m.enrich({i:row},f)
        assert row['identifiers']=={}
        assert m.identifiers('Case for Samsung',dict(gtin='4006381333932'))=={}
        assert m.identifiers('Xiaomi Charger',{})=={'brand':'Xiaomi'}
        other={'sellerId':'shop1','title':'Item','category':'Tech','publicSellerProfile':dict(sellerId='shop1',name='Other Shop',approved=True,zaMaximumCents=14500,capEnforced=True,validUntilEpoch=int(time.time())+100)}
        x={'offers':{'seller':'Teyza'}}
        m.markup(x,other)
        assert 'Teyza' not in str(x) and x['offers']['seller']['name']=='Other Shop' and x['offers']['shippingDetails']['shippingRate']['maxValue']==145
        other['sellerId']='shop2'
        x={'offers':{}}
        m.markup(x,other)
        assert not x['offers']
        for title,category,expected in [('Backpack','Travel',True),('Office','Software',False),('Gift card','Offers',False),('Gift cards','Deals',False),('Activation key','Online',False),('Licence','Office',False),('Digital download','Media',False)]:
            r=dict(title=title,category=category,sellerId='teyza')
            assert m.standard_terms(r)==expected
            prod={'offers':{}}
            m.markup(prod,r)
            for obj in (prod['offers'],prod['offers']['seller']):
                assert ('hasMerchantReturnPolicy' in obj)==expected
def check_terms(offer,page,standard):
    assert '/products/returns/' in page
    for obj in (offer,offer['seller']):
        if standard:
            assert obj['hasMerchantReturnPolicy']==m.returns()
            assert obj['hasMerchantReturnPolicy']['merchantReturnDays']==7
        else:
            assert 'hasMerchantReturnPolicy' not in obj
    assert ('Eligible change-of-mind returns within 7 calendar days' in page)==standard
    assert ('Check the policy for product-specific conditions' in page)!=standard

def verify():
    rows,pins,paths,_=w.e.snapshot()
    feed=w.ET.fromstring(w.render(w.SOURCE)[3]).findall('channel/item')
    assert len(rows)==len(feed)>0
    assert decode(w.render('/products/')[3])['hasShippingService']['shippingConditions']['shippingDestination']['addressCountry']=='ZA'
    standard_count=0
    counts=dict(brand=0,gtin=0,mpn=0)
    for item,(path,i) in zip(feed,paths.items()):
        r=rows[i]
        get=lambda k:item.findtext('{http://base.google.com/ns/1.0}'+k)
        assert get('id')==w.ident(i) and get('link')==w.c.BASE+path
        status,_,_,page=w.render(path)
        assert status==200 and w.ORDER+i+'/' in page and r['sellerId']=='teyza'
        prod=decode(page)
        offer=prod['offers']
        assert offer['url']==get('link') and offer['price']+' ZAR'==get('price')
        standard=m.standard_terms(r)
        check_terms(offer,page,standard)
        standard_count+=int(standard)
        assert 'shippingDetails' not in offer
        assert 'shippingRate' not in offer['seller']['hasShippingService']['shippingConditions']
        for k in counts:
            v=r['identifiers'].get(k)
            assert v==get(k)
            if v:
                counts[k]+=1
                assert v==(prod['brand']['name'] if k=='brand' else prod['gtin'+str(len(v))] if k=='gtin' else prod[k])
    print('Standard return markup',standard_count,'policy link only',len(rows)-standard_count)
    print('Verified product pages and Merchant feed',len(rows),'identifier counts',counts)
if __name__=='__main__':
    checks()
    if sys.argv[1]=='preview':
        w.e.DEST=Path(__file__).with_name('preview.json')
        p.refresh(w.c,w.e.DEST)
    verify()
MODULE_END
python3 -I validate.py
if [[ $1 == test ]];then exit;fi
D=/opt/teyza-organic-expand
A=/opt/teyza-webshop174
T=teyza-organic-project
N=teyza-gg-listings
U=/etc/systemd/system
systemctl is-active --quiet "$T.timer"
systemctl is-active --quiet teyza-organic-discovery.service
for f in "$D/listing_meta.py" "$A/listing_meta.py";do
 [[ -f $f && ! -L $f && $(stat -c %u "$f") == 0 ]]
done
echo "400af7f14ae033528bd3e9c1e45a67eb26115c376d0596c6df445eaf301406b5  $A/listing_meta.py" |sha256sum -c -
cp "$A"/{storefront.py,expand.py,checkout.html,catalogue.py,allowlist.json,returns.html,listing_meta.py} .
cp "$D/project.py" .
cp listing_meta.py original
cp "$D/catalogue.py" catalogue.py
cp catalogue.py original-cards
sed 's/^EXACT_SHOP_ROUTE=False/EXACT_SHOP_ROUTE=True/' catalogue.py > check-cards
echo "681eb550f05b0815872cd55c8ab4b840bc1e49b89ba66e09d01e189e34e1a813  check-cards" | sha256sum -c -
python3 -I cards.py
python3 -I - <<'PY'
from pathlib import Path
p=Path('listing_meta.py')
s=p.read_text()
anchor='    from collections import Counter'
assert s.count(anchor)==1
p.write_text(s.replace(anchor,'    import gg_public\n    gg_public.apply(items)\n'+anchor))
PY
cat > service <<EOF
[Unit]
Description=Teyza daily public GadgetGyz identifiers
After=network-online.target
[Service]
Type=oneshot
DynamicUser=yes
StateDirectory=$N
StateDirectoryMode=0700
UMask=0077
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
NoNewPrivileges=yes
InaccessiblePaths=-/var/lib/teyza-gadgetgyz-163 -/opt/teyza-registration-payment
CapabilityBoundingSet=
TimeoutStartSec=20min
MemoryMax=512M
ExecStart=/usr/bin/python3 -I -u $D/gg_public.py
EOF
cat > timer <<'EOF'
[Unit]
Description=Daily supplier listing refresh
[Timer]
OnCalendar=*-*-* 03:15:00 Africa/Johannesburg
Persistent=true
[Install]
WantedBy=timers.target
EOF
verify(){
 python3 -I validate.py verify
 curl --disable --proto '=https' -fsS --retry 3 --max-time 40 https://teyza.co.za/products/teyza-merchant.xml -o public.xml
 python3 -I - <<'PY'
import xml.etree.ElementTree as E
import subprocess,re,json
rows=E.parse('public.xml').findall('channel/item')
def val(r,k):return r.findtext('{http://base.google.com/ns/1.0}'+k)
print('HTTPS feed',len(rows),{k:sum(bool(val(r,k)) for r in rows) for k in ['brand','gtin','mpn']})
samples=[r for r in rows if val(r,'brand') in ('Parrot Products','Linkbasic','HIKSEMI','Antec','Acer')]
assert samples,'No expected enriched products visible'
for r in (samples[0],samples[len(samples)//2],samples[-1]):
 u=val(r,'link')
 assert re.fullmatch(r'https://teyza\.co\.za/products/[a-z0-9-]+-[a-f0-9]{64}/',u)
 page=subprocess.check_output(['curl','--disable','--proto','=https','-fsS','--retry','2','--max-time','20',u]).decode()
 p=json.loads(page.split('<script type="application/ld+json">')[1].split('</script>')[0])
 assert p['brand']['name']==val(r,'brand') and p['offers']['url']==u
from html.parser import HTMLParser
class Cards(HTMLParser):
 def handle_starttag(self,tag,attrs):
    d=dict(attrs)
    if tag=='article' and d.get('class')=='product-card':
        lookups.append(d.get('data-full-category',''))
lookups=[]
doc=subprocess.check_output(['curl','--disable','--proto','=https','-fsS','--max-time','35','https://teyza.co.za/products/']).decode()
Cards().feed(doc)
assert len(lookups)>0 and any('Parrot Products' in x for x in lookups)
print('Three HTTPS product checks passed. Searchable catalogue cards',len(lookups))
PY
}
if [[ -e $D/gg_public.py ]];then
 cmp gg_public.py "$D/gg_public.py"
 cmp listing_meta.py "$D/listing_meta.py"
 cmp catalogue.py "$A/catalogue.py"
 cmp timer "$U/$N.timer"
 cmp service "$U/$N.service"
 systemctl is-active "$N.timer"
 verify
 exit
fi
for f in "$D/gg_public.py" "$U/$N.timer" "$U/$N.service";do [[ ! -e $f && ! -L $f ]];done
cmp original "$D/listing_meta.py"
cmp original-cards "$A/catalogue.py"
swap(){
 local tmp
 tmp=$(mktemp "$2.XXXXXX")
 install -m644 "$1" "$tmp"
 mv -Tf "$tmp" "$2"
}
undo(){
 trap - EXIT
 set +e
 systemctl disable --now "$N.timer" 2>/dev/null
 systemctl stop "$N.service"
 if cmp -s listing_meta.py "$D/listing_meta.py"; then
  swap original "$D/listing_meta.py"
  systemctl start "$T.service"
 fi
 if cmp -s catalogue.py "$A/catalogue.py"; then
  swap original-cards "$A/catalogue.py"
  systemctl restart teyza-organic-discovery.service
 fi
 rm -f "$U/$N.timer" "$U/$N.service" "$D/gg_public.py"
 systemctl daemon-reload
 echo 'Enrichment activation failed. Check original catalogue and service status.'
 systemctl is-active "$T.timer" teyza-organic-discovery.service
 exit 1
}
trap undo EXIT
swap gg_public.py "$D/gg_public.py"
install -m644 service "$U/$N.service"
install -m644 timer "$U/$N.timer"
systemctl daemon-reload
echo 'Scanning public catalogue. This may take several minutes.'
if ! systemctl start "$N.service";then journalctl -u "$N.service" -n 18 --no-pager -o cat;exit 1;fi
journalctl -u "$N.service" -n 8 --no-pager -o cat
python3 -I check_meta.py preview
python3 -I - <<'PY'
from pathlib import Path
import sys,json
sys.path.insert(0,str(Path.cwd()))
import gg_public as g
rows=json.loads(Path('preview.json').read_bytes())['items']
updates,notes=g.plan(rows,g.load())
assert not any(updates.values()) and notes['approved']>0
print('Enrichment preflight passed')
PY
cmp original "$D/listing_meta.py"
swap listing_meta.py "$D/listing_meta.py"
systemctl start "$T.service"
cmp original-cards "$A/catalogue.py"
swap catalogue.py "$A/catalogue.py"
systemctl restart teyza-organic-discovery.service
verify
systemctl enable --now "$N.timer"
systemctl is-active "$N.timer" "$T.timer" teyza-organic-discovery.service
trap - EXIT
echo 'PASS daily enrichment enabled. No checkout, stock or price rules changed.'
