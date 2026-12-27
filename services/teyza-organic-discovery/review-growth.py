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
    if not all(type(n)==int and 0<n<=10000000 for n in (b,c)):return 'price or cost unknown'
    if b-c-(b*334+9999)//10000-115<500:return 'fee floor'
    p=max(b,(100*c+92)//93)
    if p>b+1:return 'gross margin below 7%'
    fee=(p*334+9999)//10000+115
    if p-c-fee<500:return 'approved price fee floor'
    return 'stock and price screen passed'

def family(title):
    for group,regex in (
        ('phone accessories',r'phone case|iphone|screen protector|tempered glass|phone cover|magsafe'),
        ('photo and video',r'selfie|ring light|tripod|camera mount|gimbal|webcam'),
        ('computer accessories',r'keyboard|mouse|mousepad|laptop stand|laptop bag|usb hub'),
        ('audio',r'headphone|earphone|headset|earbuds|speaker|microphone'),
        ('power and cables',r'charger|charging|power bank|cable|adaptor|adapter'),
        ('networking',r'router|ethernet|wi-fi|switch|access point'),
        ('office supplies',r'whiteboard|stapler|notice board|laminator|marker pen')):
        if re.search(regex,title):return group
    return 'other'

def load(p,as_csv=False):
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),encoding='utf-8-sig',newline='') as f:
        st=os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_size>64000000 or st.st_mode&0o022:raise ValueError('unsafe input')
        if not as_csv:return json.load(f)
        reader=csv.reader(f)
        cols=[re.sub('[^a-z0-9]','',c.lower()) for c in next(reader)]
        sk=[j for j,c in enumerate(cols) if c in ('sku','productsku','stockkeepingunit')]
        cats=[j for j,c in enumerate(cols) if c in ('category','categories','productcategory','productcategories','categorypath')]
        if len(sk)!=1 or not cats:return {}
        out={}
        for line in reader:
            if len(line)!=len(cols):continue
            i=key(line[sk[0]].strip())
            out[i]='' if i in out else ' / '.join(line[j].strip() for j in cats)[:140]
        return out

def main():
    base=Path('/var/lib/teyza-gadgetgyz-163/private')
    pub=load(Path('/var/lib/teyza-organic-public/items.json'))
    if datetime.datetime.fromisoformat(pub['until']).timestamp()<=time.time():sys.exit('Public data expired. Retry after refresh.')
    cache=load(Path('/var/lib/teyza-gg-listings/catalogue.json'))
    print('Supplier scan age (hours)',round((time.time()-cache['updated'])/3600,2))
    if not 0<=time.time()-cache['updated']<72*3600:sys.exit('Awaiting fresh supplier scan.')
    rows=defaultdict(list)
    for r in load(base/'review.json')['rows']:
        if r.get('sku'):rows[key(r['sku'])].append(r)
    cats=load(base/'current.csv',True)
    groups=defaultdict(Counter)
    names=Counter()
    examples=defaultdict(list)
    exact=Counter()
    for i,p in cache['records'].items():
        if i in pub['items'] or p.get('status')!='simple' or p.get('available') is not True:continue
        if len(rows[i])!=1:continue
        r=rows[i][0]
        reason=r.get('reason')
        if reason not in ('unclassified_category','price_or_margin_review'):continue
        result=screen(r)
        groups[reason][result]+=1
        if reason!='unclassified_category':continue
        title=p['title']
        exact['missing title' if not r.get('title') else 'same title' if norm(r['title'])==title else 'different title']+=1
        cat=cats.get(i)
        if cat:names[cat]+=1
        if result=='stock and price screen passed' or result.endswith('unknown'):
            examples[family(title)].append(title)
    for k,v in groups.items():print(k,sum(v.values()),dict(v))
    print('Unclassified title comparison',dict(exact))
    print('Supplier categories for review',ascii(names.most_common(18)))
    for k,v in examples.items():print('Provisional family',k,len(v),ascii([n[:90] for n in v[:2]]))
    print('Review only. Unknown values are not passes. No product or service changes.')

if __name__=='__main__':main()
