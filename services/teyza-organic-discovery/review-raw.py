"""Local read-only screening, never an admission or payment decision."""
from collections import Counter,defaultdict
import csv,datetime,hashlib,html,json,os,re,stat,sys,time,unicodedata
from pathlib import Path

def key(s):
    return hashlib.sha256(('gadgetgyz-public\0'+s).encode()).hexdigest()
def norm(s):
    return ' '.join(unicodedata.normalize('NFKC',html.unescape(s)).casefold().split())
def screen(r):
    q,b,c=(r.get(x) for x in ('quantity','referenceRetailCents','unitCostCents'))
    if type(q)!=int:return 'stock unknown'
    if q<10:return 'stock below 10'
    return price_check(b,c)
def price_check(b,c):
    if not all(type(n)==int and 0<n<=10000000 for n in (b,c)):return 'price or cost unknown'
    if b-c-(b*334+9999)//10000-115<500:return 'fee floor'
    p=max(b,(100*c+92)//93)
    if p>b+1:return 'gross margin below 7%'
    fee=(p*334+9999)//10000+115
    if p-c-fee<500:return 'approved price fee floor'
    return 'stock and price screen passed'

from decimal import Decimal
from contextlib import contextmanager

@contextmanager
def opened(p):
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),encoding='utf-8-sig',newline='') as f:
        st=os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_size>64000000 or st.st_mode&0o022:raise ValueError('Unsafe input')
        yield f

def load(p):
    with opened(p) as f:return json.load(f)

def qty(s):
    s=s.strip()
    if re.fullmatch(r'[0-9]{1,9}(?:\.0{1,4})?',s):return int(Decimal(s))

def money(s):
    s=re.sub(r'^(?:ZAR|R)\s*','',s.strip(),flags=re.I)
    if re.fullmatch(r'(?:[0-9]{1,9}|[0-9]{1,3}(?:,[0-9]{3}){1,2})(?:\.[0-9]{1,2}0{0,3})?',s):
        return int(Decimal(s.replace(',',''))*100)

def column(headers,options):
    hits=[n for n,h in enumerate(headers) if h in options]
    return hits[0] if len(hits)==1 else None

def match(headers,examples,field):
    parser=[qty] if field=='quantity' else [money,qty]
    pairs=[(a,b[field]) for a,b in examples if type(b.get(field))==int and b[field]>0]
    if len(pairs)<50 or len(set(x[1] for x in pairs))<2:return []
    hits=[]
    for j,h in enumerate(headers):
        if re.search('sku|barcode|description|image|url|gtin|ean|title|name|category',h):continue
        for fn in parser:
            if all(fn(row[j])==v for row,v in pairs):hits.append((j,fn))
    return hits

def read_value(row,cols):
    vals={fn(row[j]) for j,fn in cols}
    if len(vals)==1:return vals.pop()

def group(cat,title):
    s=norm(cat+' '+title)
    for label,exp in [
        ('sensitive or digital review','software|pdf|subscription|ai credits|licen[sc]e|video creativity|chemical|disinfectant|security|camera surveillance|surveillance|alarm|safety|photoluminescent'),
        ('watch accessories','watch strap|watch glass|apple watch|watch band|watch protector'),
        ('mobile accessories','iphone|phone case|screen protector|tempered glass|tablet case|phone cover|magsafe'),
        ('photo accessories','selfie|ring light|tripod|camera mount|gimbal|webcam'),
        ('office and display','sign frame|wall sign|board|menu holder|highlighter|staples|stapler|marker pen|writing slate|abacus|stationery|flipchart'),
        ('cleaning equipment','mops?|brooms?|dispensers?|dustpan|bucket'),
        ('computers and gaming','keyboard|mouse|gaming|laptop|usb hub'),
        ('audio','headphone|earphone|headset|earbuds|speaker|microphone'),
        ('power and cables','charger|charging|power bank|cable|adaptor|adapter')]:
        if re.search(r'\b(?:'+exp+r')\b',s):return label
    return 'manual category review'

def run():
    base=Path('/var/lib/teyza-gadgetgyz-163/private')
    files=[base/'current.csv',base/'review.json']
    def state():return [(s.st_ino,s.st_mtime_ns,s.st_size) for s in (p.lstat() for p in files)]
    before=state()
    pub=load(Path('/var/lib/teyza-organic-public/items.json'))
    cache=load(Path('/var/lib/teyza-gg-listings/catalogue.json'))
    if not 0<=time.time()-cache['updated']<72*3600 or datetime.datetime.fromisoformat(pub['until']).timestamp()<=time.time():
        sys.exit('Snapshot expired. Wait for automatic refresh.')
    reviews=defaultdict(list)
    for r in load(files[1])['rows']:
        if r.get('sku'):reviews[key(r['sku'])].append(r)
    raw={}
    csv.field_size_limit(4000000)
    with opened(files[0]) as f:
        it=csv.reader(f,strict=True)
        headers=[re.sub('[^a-z0-9]','',h.lower())[:60] for h in next(it)]
        print('CSV column names',headers)
        sku=column(headers,('sku','productsku','stockkeepingunit'))
        name=column(headers,('title','name','productname','producttitle'))
        cat=column(headers,('category','categories','productcategory','productcategories','categorypath'))
        if sku is None or name is None:sys.exit('Ambiguous SKU or title. No screening.')
        for row in it:
            if not row:continue
            if len(row)!=len(headers):sys.exit('Malformed CSV row. No screening.')
            if not row[sku].strip():continue
            i=key(row[sku].strip())
            raw[i]=row if i not in raw else None
    if before!=state():sys.exit('Inputs changed. Rerun after refresh.')
    refs=[(raw[i],rs[0]) for i,rs in reviews.items() if len(rs)==1 and i in pub['items'] and raw.get(i) and rs[0].get('reason')=='browse_eligible']
    print('Approved reference rows',len(refs))
    cols={}
    for field in ['quantity','referenceRetailCents','unitCostCents']:
        cols[field]=match(headers,refs,field)
        print(field,[(headers[j],fn.__name__) for j,fn in cols[field]] or 'no exact mapping')
    stats=defaultdict(lambda:defaultdict(Counter))
    cats=Counter()
    families=Counter()
    for i,s in cache['records'].items():
        if i in pub['items'] or not s.get('available') or s['status']!='simple' or len(reviews[i])!=1:continue
        reason=reviews[i][0].get('reason')
        if reason not in ('unclassified_category','price_or_margin_review'):continue
        d=stats[reason]
        x=raw.get(i)
        if not x:
            d['title']['missing or duplicate CSV SKU']+=1
            continue
        exact=norm(x[name])==s['title']
        d['title']['exact' if exact else 'different']+=1
        v={k:read_value(x,z) for k,z in cols.items()}
        q=v['quantity']
        d['quantity']['unknown' if q is None else '10+' if q>=10 else 'below 10']+=1
        d['pricing independent of stock'][price_check(v['referenceRetailCents'],v['unitCostCents']).replace('stock and price screen passed','price screen passed')]+=1
        result=screen(v)
        if result=='stock and price screen passed':
            if not exact:result='commercial screen only, title differs'
            else:
                result='exact title and stock/price passed'
                if reason=='unclassified_category':
                    label=x[cat].strip()[:90] if cat is not None else ''
                    cats[label or 'unknown']+=1
                    families[group(label,s['title'])]+=1
        d['combined'][result]+=1
    for reason,d in stats.items():
        print(reason,sum(d['title'].values()))
        for k,c in d.items():print(k,dict(c))
    print('Provisional groups for matched unclassified products',dict(families))
    print('Top supplier categories in that group',ascii(cats.most_common(25)))
    print('Review only. No listings, prices or services changed.')
if __name__=='__main__':run()
