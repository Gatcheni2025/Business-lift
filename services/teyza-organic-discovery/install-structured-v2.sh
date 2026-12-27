#!/bin/bash
set -Eeuo pipefail
umask 077
if [[ ${1:-} == test ]];then
 W=$(mktemp -d)
 trap 'rm -rf "$W"' EXIT
 cp catalogue.py checks.py project.py expand.py storefront-returns.py checkout.html allowlist.json returns.html "$W/"
else
 [[ $EUID == 0 ]]
 exec 9>/run/teyza-organic-expand.lock
 flock -w 10 9 || { echo "Catalogue deployment lock busy"; exit 1; }
 W=$(mktemp -d /root/teyza-listings-XXXXXX)
 echo "Private record $W"
fi
cd "$W"
cat > listing_meta.py <<'END_FILE'
"""Only vetted public fields pass from the offline projector to the shop."""
import csv, hashlib, html, json, os, re, stat, time
from pathlib import Path

S='https://schema.org/'
HOME='https://teyza.co.za'
POLICY=HOME+'/products/returns/'
STANDARD='Standard estimate 3–5 business days. Delivery varies by basket and address. Check the fee and dates before payment.'
BRANDS='Redragon|Kingsons|WINX|Cudy|MikroTik|Xiaomi|Ubiquiti|Volkano|Logitech|Gizzu|Orico|Port Connect|TP-Link|Tenda|Synology|ASUS|Acer|Lenovo|Dell|Samsung|Crucial|Kingston|Corsair|SanDisk|Seagate|Western Digital|Brother|Canon|Epson|Anker|Huawei|D-Link|FSP|EcoFlow|UGREEN|UniFi|Razer|MSI|AMD|Intel|Hikvision|Toshiba|JBL|Hisense|XPG|ADATA|Cooler Master'.split('|')
def valid_gtin(x):
    return bool(re.fullmatch(r'(?:[0-9]{8}|[0-9]{12,14})',x) and len(set(x))>1 and
                not re.match(r'0(?:2|4)|2[0-9]',x.zfill(14)[1:]) and
                sum(int(c)*(1 if n%2==0 else 3) for n,c in enumerate(x[::-1]))%10==0)

def identifiers(title,record):
    out={}
    brand=record.get('brand','').strip()
    if not brand and not re.search(r'\b(?:compatible with|replacement for|case for)\b',title,re.I):
        brand=next((b for b in BRANDS if title.casefold().startswith(b.casefold()+' ')),'')
    if re.fullmatch(r"[\w][\w .&'()+-]{0,49}",brand) and brand.casefold() not in {
        'unknown','na','none','unbranded','generic','other','no brand','n.a.','gadgetgyz','teyza'}:
        out['brand']=brand
    mpn=record.get('mpn','').strip()
    if 'brand' in out and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._/ +()-]{1,69}',mpn) and mpn.lower() not in ('n/a','none','unknown','na','generic','no mpn'):
        out['mpn']=mpn
    g=record.get('gtin','').strip()
    if valid_gtin(g):out['gtin']=g
    return out

COLUMNS={'sku':('sku','productsku','stockkeepingunit'),
         'title':('name','title','productname','producttitle'),
         'gtin':('gtin','ean','ean13','upc','gtinupceanorisbn','barcode','gtin14','gtin13','gtin12','gtin8'),
         'mpn':('mpn','manufacturerpartnumber','manufacturerpartno'),
         'brand':('brand','brands','productbrand','brandname')}
def read_csv(path):
    with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),encoding='utf-8-sig',newline='') as f:
        st=os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_mode&0o022 or st.st_size>64000000 or not -60<=time.time()-st.st_mtime<=1800:
            return {}
        it=csv.reader(f,strict=True)
        names=[re.sub('[^a-z0-9]','',x.lower()) for x in next(it)]
        idx={}
        for key,aliases in COLUMNS.items():
            hits=[j for j,name in enumerate(names) if name in aliases]
            if len(hits)==1:idx[key]=hits[0]
        if path.name=='current.csv':print('Live supplier fields recognised',sorted(idx))
        if not {'sku','title'}<=idx.keys():return {}
        result={}
        for n,line in enumerate(it):
            if n>50000:raise ValueError()
            if not line:continue
            if len(line)!=len(names):raise ValueError()
            item={k:html.unescape(line[j]).strip() for k,j in idx.items()}
            sku=line[idx['sku']].strip()
            if not sku:continue
            i=hashlib.sha256(('gadgetgyz-public\0'+sku).encode()).hexdigest()
            result[i]=None if i in result else item
        return result

def enrich(items,path):
    try: records=read_csv(path)
    except (ValueError,OSError,csv.Error,StopIteration,OverflowError):
        print('Supplier identifiers unavailable')
        records={}
    for i,r in items.items():
        # An independent seller must be explicitly linked by a trusted publishing adapter.
        if r.get('sellerId','teyza')!='teyza':
            r['identifiers']=identifiers(r['title'],r.get('identifiers',{}))
            continue
        row=records.get(i) or {}
        if ' '.join(row.get('title','').split())!=' '.join(r['title'].split()):row={}
        r['identifiers']=identifiers(r['title'],row)
        r.setdefault('sellerId','teyza')
    from collections import Counter
    counts=Counter(r['identifiers']['gtin'] for r in items.values() if 'gtin' in r.get('identifiers',{}))
    for r in items.values():
        ids=r.get('identifiers',{})
        if counts[ids.get('gtin')]>1:ids.pop('gtin',None)

def returns():
    return dict({'@type':'MerchantReturnPolicy'},applicableCountry='ZA',merchantReturnLink=POLICY,
        returnPolicyCategory=S+'MerchantReturnFiniteReturnWindow',merchantReturnDays=7,
        returnMethod=S+'ReturnByMail',returnFees=S+'ReturnFeesCustomerResponsibility',
        customerRemorseReturnFees=S+'ReturnFeesCustomerResponsibility',itemDefectReturnFees=S+'FreeReturn',
        itemCondition=S+'NewCondition',refundType=S+'FullRefund')

def seller(r):
    # Only the current trusted projector sets sellerId. Never take policy from a supplier CSV.
    if r.get('sellerId')=='teyza':
        return {'@type':'OnlineStore','@id':HOME+'/#store','name':'Teyza','url':HOME+'/',
                'hasMerchantReturnPolicy':returns(),
                'hasShippingService':{'@type':'ShippingService','name':'Teyza Nationwide standard delivery',
                'description':STANDARD,'shippingConditions':{'@type':'ShippingConditions',
                'shippingDestination':{'@type':'DefinedRegion','addressCountry':'ZA'}}}}
    return None

def standard_terms(r):
    return r.get('sellerId')=='teyza' and not re.search(
        r'\b(?:software|licen[cs]es?|digital downloads?|gift cards?|vouchers?|subscriptions?|activation keys?)\b',
        r['title']+' '+r['category'],re.I)

def markup(product,r):
    offer=product['offers']
    approved=approved_offer(r,r.get('publicSellerProfile'))
    offer.update(approved)
    store=seller(r)
    if store:
        offer['seller']=store
        if standard_terms(r):
            offer['hasMerchantReturnPolicy']=returns()
        else:
            store.pop('hasMerchantReturnPolicy',None)
    elif 'seller' not in approved:
        offer.pop('seller',None)
    ids=r.get('identifiers',{})
    if 'brand' in ids:product['brand']={'@type':'Brand','name':ids['brand']}
    if 'mpn' in ids:product['mpn']=ids['mpn']
    if 'gtin' in ids:product['gtin'+str(len(ids['gtin']))]=ids['gtin']

def visible(r):
    ids=r.get('identifiers',{})
    facts=[label+' '+html.escape(ids[k]) for k,label in [('brand','Brand'),('mpn','MPN'),('gtin','GTIN')] if k in ids]
    profile=approved_offer(r,r.get('publicSellerProfile'))
    if profile:
        if r.get('sellerId')!='teyza':
            facts.append('Sold by '+html.escape(profile['seller']['name']))
            if 'hasMerchantReturnPolicy' in profile['seller']:
                facts.append('<a href="'+profile['seller']['hasMerchantReturnPolicy']['merchantReturnLink']+'">Seller returns</a>')
        if 'shippingDetails' in profile:
            facts.append('South Africa delivery up to R%.2f'%profile['shippingDetails']['shippingRate']['maxValue'])
    return ('<p class="category-full">'+' · '.join(facts)+'</p>' if facts else '')

def script(obj):
    return '<script type="application/ld+json">'+json.dumps(obj).replace('<','\\u003c')+'</script>'

def approved_offer(r,profile):
    # Optional input for future trusted public catalogue adapters only.
    if not profile or profile.get('sellerId')!=r.get('sellerId') or not r.get('sellerId') or profile.get('approved') is not True:
        return {}
    if not re.fullmatch(r"[\w .&'()-]{1,100}",profile.get('name','')):return {}
    result={'seller':{'@type':'Organization','name':profile['name']}}
    link=profile.get('returnsUrl','')
    if re.fullmatch(r'https://teyza\.co\.za/products/[a-z0-9/-]+/',link):
        result['seller']['hasMerchantReturnPolicy']={'@type':'MerchantReturnPolicy','merchantReturnLink':link}
    # Only a contracted, checkout-enforced nationwide price ceiling may be used.
    cap=profile.get('zaMaximumCents')
    if (profile.get('capEnforced') is True and type(cap)==int and cap>0 and
        type(profile.get('validUntilEpoch'))==int and profile['validUntilEpoch']>time.time()):
        result['shippingDetails']={'@type':'OfferShippingDetails',
            'shippingDestination':{'@type':'DefinedRegion','addressCountry':'ZA'},
            'shippingRate':{'@type':'MonetaryAmount','currency':'ZAR','maxValue':cap/100}}
    return result
END_FILE
cat > stage_meta.py <<'END_FILE'
from pathlib import Path
import sys
d=Path(sys.argv[1])
def edit(name,changes):
    p=d/name
    src=p.read_text()
    for before,after in changes:
        assert src.count(before)==1,(name,before)
        src=src.replace(before,after)
    compile(src,name,'exec')
    p.write_text(src)
edit('project.py',[
('    return dict(until=',"""    import listing_meta
    listing_meta.enrich(out,BASE/'private/current.csv')
    for i,row in out.items():
        if i in old and row['identifiers']!=old[i].get('identifiers',{}):
            row['modified']=now.isoformat(timespec='seconds')
    return dict(until=""")])
edit('storefront.py',[
('import expand as e','import expand as e\nimport listing_meta as meta'),
("    return ET.tostring", """        for field in ('brand','gtin','mpn'):
            if field in r.get('identifiers',{}):tag(item,'g:'+field,r['identifiers'][field])
    return ET.tostring"""),
('    return \'<script type="application/ld+json">', '''    meta.markup(product,r)
    return '<script type="application/ld+json">'''),
("        html=html.replace('Browse", """        html=html.replace('</head>',meta.script(meta.seller({'sellerId':'teyza'}))+'</head>')
        html=html.replace('Browse"""),
("            html=html.replace('</head>',mark", """            html=html.replace('Check delivery and order in the Teyza app.', 'Check delivery and order online.').replace('Delivery calculated separately in the app.', 'Delivery calculated at checkout.')
            html=html.replace('</h1>','</h1>'+meta.visible(r),1)
            if meta.standard_terms(r):
                html=html.replace('Returns and refunds</a>', 'Returns and refunds</a> · Eligible change-of-mind returns within 7 calendar days of delivery. You pay return postage. Teyza covers qualifying defects within 6 months. Exclusions apply.')
            elif r.get('sellerId')=='teyza':
                html=html.replace('Returns and refunds</a>', 'Returns and refunds</a> · Check the policy for product-specific conditions and exclusions.')
            else:
                html=html.replace(c.app_notice(),'Check the seller’s delivery and return terms before buying.')
            html=html.replace('</head>',mark""")])
END_FILE
cat > check_meta.py <<'END_FILE'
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
END_FILE
cat > test-meta.sh <<'END_FILE'
set -eu
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cp project.py expand.py catalogue.py listing_meta.py check_meta.py checkout.html allowlist.json returns.html "$d/"
cp storefront-returns.py "$d/storefront.py"
python3 -I stage_meta.py "$d"
cp checks.py "$d/"
python3 -I "$d/checks.py"
sed '/^data=build()/q' checks.py | sed 's/1876/1877/g;s/Example <script>/Kingsons <script>/' > "$d/demo.py"
cat >> "$d/demo.py" <<'PY'
import check_meta as t
e.DEST=pathlib.Path(__file__).with_name('demo.json')
rows=list(data["items"].values())
rows[0]["title"]="Software licence"
rows[1]["category"]="Gift cards / Voucher"
rows[-1]["title"]="Digital download"
first=next(iter(data['items'].values()))
first['identifiers']=dict(gtin='4006381333931',mpn='ABC-123',brand='Test & Example')
e.DEST.write_text(json.dumps(data))
t.checks()
t.verify()
for j,expected in [(0,False),(1,False),(2,True),(-1,False)]:
    doc=t.w.render(list(e.snapshot()[2])[j])[3]
    t.check_terms(t.decode(doc)['offers'],doc,expected)
    prod=t.decode(doc)
    if expected:prod['offers'].pop('hasMerchantReturnPolicy')
    else:prod['offers']['hasMerchantReturnPolicy']=t.m.returns()
    try:t.check_terms(prod['offers'],doc,expected)
    except AssertionError:pass
    except KeyError:pass
    else:raise AssertionError('Incorrect return policy passed verification')
PY
python3 -I "$d/demo.py"
END_FILE
if [[ ${1:-} == test ]];then
 bash test-meta.sh
 exit
fi
D=/opt/teyza-organic-expand
A=/opt/teyza-webshop174
T=teyza-organic-project
S=teyza-organic-discovery.service
systemctl is-active --quiet "$T.timer"
systemctl is-active --quiet "$S"
for f in "$D/project.py" "$A/storefront.py" "$A/expand.py";do
 [[ -f $f && ! -L $f && $(stat -c %u "$f") == 0 ]]
done
cp "$A"/{expand.py,checkout.html,returns.html,catalogue.py,allowlist.json} .
cp "$A/storefront.py" storefront.py
cp "$D/project.py" project.py
cmp catalogue.py "$D/catalogue.py"
cmp allowlist.json "$D/allowlist.json"
sha256sum -c - <<'HASH'
3efd4cbbc1b799618a69e15ac3937c7c94ffe3fe02457cc881d97b7d2c1a8ae0  expand.py
08baabaab39d5ae21a66c1219fce79477e12e453211c4c2b764c76d3dab6aeb0  returns.html
HASH
live(){
 systemctl is-active --quiet "$T.timer"
 python3 -I check_meta.py live
 curl --disable --proto '=https' -fsS --retry 4 --retry-all-errors --max-time 30 https://teyza.co.za/products/teyza-merchant.xml -o feed.xml
 python3 -I - <<'PY'
from pathlib import Path
import re,sys,subprocess
sys.path.insert(0,str(Path.cwd()))
import check_meta as t
items=t.w.ET.parse('feed.xml').findall('channel/item')
assert items
def field(x,k):return x.findtext('{http://base.google.com/ns/1.0}'+k)
def get(url):
    return subprocess.check_output(['curl','--disable','--proto','=https','-fsS','--max-time','25',url]).decode()
assert 'hasShippingService' in t.decode(get(t.m.HOME+'/products/'))
for x in (items[0],items[len(items)//2],items[-1]):
    u=field(x,'link')
    assert re.fullmatch(r'https://teyza\.co\.za/products/[a-z0-9-]+-[a-f0-9]{64}/',u)
    page=get(u)
    product=t.decode(page)
    assert product['offers']['url']==u
    row=t.w.e.snapshot()[0][u[-65:-1]]
    t.check_terms(product['offers'],page,t.m.standard_terms(row))
    assert product.get('brand',{}).get('name')==field(x,'brand')
    assert 'hasShippingService' in product['offers']['seller']
print('HTTPS feed count',len(items),'and 3 HTTPS product checks passed.')
PY
}
if [[ -e $D/listing_meta.py || -e $A/listing_meta.py ]];then
 cmp listing_meta.py "$D/listing_meta.py"
 cmp listing_meta.py "$A/listing_meta.py"
 live
 exit
fi
[[ ! -L $D/listing_meta.py && ! -L $A/listing_meta.py ]]
sha256sum -c - <<'HASH'
add7cb3a3a971a7f5c5267deb15738ee8c69130dcb0f9fc818d3f7880ca54a44  storefront.py
2bdfb7651170d4e2f21245481e6d66c47e68284e24ba87e706af48804c777d17  project.py
HASH
cp storefront.py previous-shop
cp project.py previous-project
python3 -I stage_meta.py "$W"
python3 -I check_meta.py preview
echo 'Read-only preflight passed.'
if [[ ${1:-} == inspect ]];then exit;fi
[[ ${1:-} == install ]]
swap(){
 local tmp
 tmp=$(mktemp "$2.XXXXXX")
 install -m644 "$1" "$tmp"
 mv -Tf "$tmp" "$2"
}
undo(){
 trap - EXIT
 set +e
 systemctl stop "$T.timer"
 swap previous-shop "$A/storefront.py"
 swap previous-project "$D/project.py"
 systemctl start "$T.service"
 systemctl start "$T.timer"
 systemctl restart "$S"
 rm -f "$A/listing_meta.py" "$D/listing_meta.py"
 echo 'Rollback attempted. Service status:'
 systemctl is-active "$T.timer" "$S"
 exit 1
}
cmp previous-shop "$A/storefront.py"
cmp previous-project "$D/project.py"
trap undo EXIT
systemctl stop "$T.timer"
systemctl start "$T.service"
swap listing_meta.py "$D/listing_meta.py"
swap listing_meta.py "$A/listing_meta.py"
swap project.py "$D/project.py"
systemctl start "$T.service"
systemctl start "$T.timer"
swap storefront.py "$A/storefront.py"
systemctl restart "$S"
live
trap - EXIT
echo 'PASS structured listings active. No checkout, payment or rate change.'
