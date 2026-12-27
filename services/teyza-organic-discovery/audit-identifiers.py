"""Read only. Public supplier catalogue vs Teyza public projection. No uploads or local writes."""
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

def collect(rows):
    results={}
    seen=set()
    bad=set()
    pages=0
    total=None
    for n in range(1,201):
        if n>1:time.sleep(1)
        url='https://gadgetgyz.com/wp-json/wc/store/v1/products?per_page=100&orderby=id&order=asc&page='+str(n)
        res=subprocess.run(['/usr/bin/curl','--disable','--proto','=https','-sS','--compressed',
            '--max-filesize','24000000','--max-time','35','-A','Teyza public catalogue audit/1.0',
            '-w',r'\n%{http_code}:%header{x-wp-totalpages}:%header{x-wp-total}',url],stdout=subprocess.PIPE)
        if res.returncode:print('Incomplete. curl failed',res.returncode);break
        raw,meta=res.stdout.rsplit(b'\n',1)
        code,limit,size=meta.decode().strip().split(':')
        if code!='200':print('Incomplete. Supplier HTTP',code,'page',n);break
        batch=json.loads(raw)
        if not isinstance(batch,list):raise ValueError('Unexpected response')
        if n==1:total=int(size) if size.isdecimal() else None
        if size.isdecimal() and int(size)!=total:print('Supplier catalogue changed during scan');total=None
        if not batch:break
        before=len(seen)
        for p in batch:
            if p.get('id') in seen:continue
            seen.add(p['id'])
            sku=p.get('sku')
            if not sku:continue
            i=ident(sku)
            if i not in rows:continue
            if i in results or p.get('type')!='simple' or norm(p['name'])!=norm(rows[i]['title']):
                bad.add(i);continue
            results[i]=extract(p)
        pages+=1
        if n%5==0:print('Pages checked',n,'catalogue matches so far',len(results),flush=True)
        if len(seen)==before or (limit.isdecimal() and n>=int(limit)) or (not limit and len(batch)<100):break
    print('Public supplier records scanned',len(seen),'of',total if total is not None else 'unknown','pages',pages)
    if total!=len(seen):print('Partial or unconfirmed coverage. Missing rows remain unknown.')
    for i in bad:results.pop(i,None)
    print('Ambiguous, variant or title mismatch',len(bad))
    return results

def report(rows,results):
    missing={i for i,r in rows.items() if not r.get('identifiers',{}).get('brand')}
    print('Snapshot products',len(rows),'missing brands',len(missing),'exact SKU + title matches',len(results))
    print('Missing-brand products matched',len(missing.intersection(results)))
    unique=collections.Counter(g.zfill(14) for f in results.values() for g in f['gtin'])
    brands=collections.Counter()
    for field in ('brand','gtin','mpn'):
        count=conflicts=0
        examples=[]
        for i,fields in results.items():
            vals=fields[field]
            if not vals:continue
            current=rows[i].get('identifiers',{}).get(field)
            v=next(iter(vals.values()))
            if len(vals)!=1 or (current and norm(current)!=norm(v)) or (field=='gtin' and unique[v.zfill(14)]!=1):
                conflicts+=1;continue
            if current:continue
            count+=1
            if field=='brand':brands[norm(v)]+=1
            if len(examples)<3:examples.append((rows[i]['title'][:78],v))
        print(field,'new candidates',count,'conflicts or duplicates',conflicts)
        for e in examples:print(' ',ascii(e))
    print('Top missing-brand candidates',ascii(brands.most_common(15)))
    print('Supplier disclosures only. No prices, feeds, services or listings changed.')

def tests():
    x=extract(dict(sku='M1200 3PACK -2',description='<ul><li><strong>Brand:</strong> Cudy</li><li>EAN / Barcode: 6971690795641</li><li>Manufacturer Part Number: M1200 2.0</li></ul>'))
    assert x['brand']=={'cudy':'Cudy'} and x['gtin'] and x['mpn']
    assert not gtin('6971690795642')
    x=extract(dict(sku='DP0402',description='GTN: 4006381333931',brands=[dict(name='Parrot Products')]))
    assert not x['gtin'] and not x['mpn'] and len(x['brand'])==1
    assert ident('DP0402')=='f3fc46003705747d7e74ae1fcade2bbba4ce881f1159a9874e267a6eae5bb546'
    assert len(extract(dict(brand='AAA',description='Brand: BBB'))['brand'])==2
    print('Offline checks passed')

if __name__=='__main__':
    tests()
    if sys.argv[1:]==['audit']:
        data=json.loads(Path('/var/lib/teyza-organic-public/items.json').read_bytes())
        if datetime.datetime.fromisoformat(data['until']).timestamp()<=time.time():sys.exit('Catalogue expired; wait for automatic refresh')
        rows=data['items']
        assert rows and all('identifiers' in r for r in rows.values())
        report(rows,collect(rows))
