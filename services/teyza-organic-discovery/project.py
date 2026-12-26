"""Offline projection. Only public fields leave this process."""
import os,stat,pathlib,json,hashlib,re,datetime as dt,tempfile,sys,urllib.parse
P=pathlib.Path
BASE=P('/var/lib/teyza-gadgetgyz-163')
DEST=P('/var/lib/teyza-organic-public/items.json')
def read(p):
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW),'rb') as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_mode&0o022 or s.st_size>48*1024*1024: raise ValueError('invalid input')
        return json.load(f)
def byid(rows):
    if not isinstance(rows,list) or len(rows)>10000: raise ValueError('invalid count')
    d={}
    for r in rows:
        i=r['id']
        if not re.fullmatch('[a-f0-9]{64}',i) or i in d: raise ValueError('invalid id')
        d[i]=r
    return d
def build(c,f,s,a,now,old):
    stock=byid(s['products']); prices=byid(a['entries']); byid(f['entries'])
    t=now.timestamp()*1000
    if not (s['start']<=t<s['end']<=s['start']+1800000 and f['schema']==1 and f['currency']=='ZAR' and a['schema']==170 and a['currency']=='ZAR' and c.stamp(a['generatedAt'])<=now<c.stamp(a['validUntil'])<=c.stamp(a['generatedAt'])+dt.timedelta(minutes=10)):raise ValueError('stale or wrong projection')
    if abs(s['start']-1000*c.stamp(f['generatedAt']).timestamp())>=1 or abs(s['end']-1000*c.stamp(f['validUntil']).timestamp())>=1:raise ValueError('awaiting stock refresh')
    pins=c.load_allowlist()
    for x in f['entries']:
        i=x['id']
        if i in pins: continue
        title=x['title'].lower()
        slug=re.sub('[^a-z0-9]+','-',title).strip('-')[:90].rstrip('-') or 'item'
        saved=old.get(i,{}).get('slug','')
        pins[i]=saved if len(saved)<=100 and c.SLUG.fullmatch(saved) else slug
    public=c.available(f,pins,now)
    until=min(c.stamp(f['validUntil']),c.stamp(a['validUntil']))
    out={}
    for i,slug in pins.items():
        r=public.get(i); st=stock.get(i); p=prices.get(i)
        if not r or not st or not p:continue
        if type(st['stock']) is not int or st['stock']<1 or st['title']!=r['title'] or st['price']!=r['priceCents'] or r['validUntil']!=f['validUntil']:continue
        if hashlib.sha256(('gadgetgyz-public\0'+st['sku']).encode()).hexdigest()!=i or not re.fullmatch('[a-f0-9]{64}',st['fingerprint']):continue
        base,approved,sale=p['regular'],p['approvedRegular'],p['sale']
        if not (p['marginVerified'] is True and p['minimumBps']==700 and all(type(v) is int and 0<v<=10000000 for v in (base,approved,sale)) and base==st['price'] and approved in (base,base+1) and (sale==approved or sale<base)):continue
        item={k:r[k] for k in ('title','category','imageUrl')}
        item.update(slug=slug,priceCents=sale)
        prev=old.get(i,{})
        if prev and all(prev.get(k)==v for k,v in item.items()):
            if 'modified' in prev:item['modified']=prev['modified']
        elif prev:item['modified']=now.isoformat(timespec='seconds')
        out[i]=item
    if not out:raise ValueError('no eligible rows')
    return dict(until=until.isoformat(),items=out)
def refresh(c,target=DEST):
    old=read(target)['items'] if target.exists() else {}
    src=[BASE/'public/catalogue.json',BASE/'checkout/stock.json',P('/var/lib/teyza-margin170/prices.json')]
    data=build(c,*map(read,src),dt.datetime.now(dt.timezone.utc),old)
    with tempfile.NamedTemporaryFile('w',dir=target.parent,delete=False) as tmp:
        json.dump(data,tmp,ensure_ascii=False,separators=(',',':'))
        os.fchmod(tmp.fileno(),0o644)
    os.replace(tmp.name,target)
    print('Eligible in-stock public products:',len(data['items']))
if __name__=='__main__':
    sys.path.insert(0,str(P(__file__).resolve().parent))
    import catalogue
    refresh(catalogue)
