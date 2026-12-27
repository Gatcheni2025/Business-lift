"""Teyza: expand only previously unclassified exact simple products. No direct ledger/database writes."""
import collections,hashlib,html,json,os,re,shutil,stat,subprocess,sys,tempfile,time,unicodedata
from pathlib import Path as P
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
D=P('/opt/teyza-gadgetgyz-163')
ROOT=P('/var/lib/teyza-gadgetgyz-163')
SRC=P('gadgetgyz-163/sync.cjs')
PUB=P('/var/lib/teyza-organic-public/items.json')
CACHE=P('/var/lib/teyza-gg-listings/catalogue.json')
GG='teyza-gadgetgyz-163.service'
MARK='// Teyza exact category expansion v1'
def require(v,msg):
    if not v:raise RuntimeError(msg)
def norm(s):
    return ' '.join(unicodedata.normalize('NFKC',html.unescape(s)).casefold().split())
def category(cat,title):
    c,t=norm(cat),norm(title)
    if re.search(r'chemicals?|cleaner fluid|acid cleaner|dispenser liquid|mop solution|fragrance|soap solution|flammable|aerosols?|lithium battery|hazmat|cleaning liquid|detergent|bleach|aerosol|saniti[sz]|disinfect|solvent|cleaning solution|refill|litres? |software|security|monitoring|surveillance|knife|knives|cutters?|razors?|blade|laser|unboxed|refurbished|pre.owned|open.box|second.hand|licen[cs]e|subscription|activation|voucher|digital download|pdf|credits|medical|safety|hazard|flammable|pesticide|alarm|spy|gift card|weapon|replica|first aid|prescription|poison|alcohol|food|gas cylinder|pepper spray',c+' '+t):return None
    for cats,pattern,group in RULES:
        if (not cats or c in cats.split('|')) and re.search(pattern,t):
            return group
    return None
RULES=[
 ('mops|brooms|trolleys|dispensers|accessory holders',r'\b(?:mops?|brooms?|trolleys?|dispensers?|accessory holders?)\b','Homeware and cleaning equipment'),
 ('robot vacuums|cordless vacuums',r'\bvacuum','Home appliances'),
 ('lamps',r'\blamps?\b','Lighting'),
 ('50mm wall sign - flush|a frame poster stands|sign frame extrusions|easy rail system|wall maps|perspex pockets|adhesive pinning boards|acrylic menu holders|highlighters|writing slates and abacus|staples',r'\b(?:signs?|posters?|rails?|maps?|pockets?|boards?|menu|highlighters?|slates?|abacus|staples?)\b','Stationery and office supplies'),
 ('barebone systems|complete systems, just arrived',r'\b(?:pc|barebones?|mini pc|intel|ryzen|desktop|nuc)\b','Electronics and computers'),
 ('styluses',r'\bstylus','Tablet accessories'),
 ('',r'\b(?:apple watch|smartwatch|smart watch|galaxy watch)\b.*\b(?:bands?|straps?|protectors?|bumper)\b|\b(?:straps?|bands?|protectors?|bumper)\b.*\b(?:apple watch|smartwatch|smart watch|galaxy watch)\b','Watch accessories'),
 ('',r'\b(?:selfie ring light|tripod|selfie stick|phone gimbal)\b','Photography accessories'),
 ('',r'\b(?:iphone|samsung galaxy|ipad)\b.*\b(?:case|screen protector|tempered glass)\b|\b(?:case|screen protector|tempered glass)\b.*\b(?:iphone|samsung galaxy|ipad)\b','Phone and tablet accessories')]
PROJECT=P('/opt/teyza-organic-expand/project.py')
PROJECT_SHA='c017e1745e12f9187ede27ecaee83d6038780f221f42b5c4ab3f5e036fc9d5e3'
DISPLAY=r'''
def display_title(s):
    import html
    def decode(m):
        value=html.unescape(m[0])
        return value if len(value)==1 and value in '™®©°×–—‑‐‘’“”″′…•±²³µØø½¼¾ ' else m[0]
    return re.sub(r'&(?:#[xX][a-fA-F0-9]{1,6}|#[0-9]{1,7}|[A-Za-z]{2,12});',decode,s).replace('\u00a0',' ')
'''
exec(DISPLAY)
def projection(raw):
    require(digest(raw)==PROJECT_SHA,'Unexpected project.py '+digest(raw))
    s=raw.decode().replace('def build(',DISPLAY+'\ndef build(')
    # Keep raw titles for supplier identity and enrichment. Compare display text for modification dates.
    s=s.replace('for k,v in item.items()','for k,v in dict(item,title=display_title(item["title"])).items()')
    s=s.replace('    for i,row in out.items():','    for i,row in out.items():\n        row["title"]=display_title(row["title"])')
    compile(s,'project.py','exec')
    return s.encode()

def key(s):
    # Input already normalised exactly as in gg_public. No word, number or separator removal.
    return s.translate(str.maketrans({'–':'-','—':'-','‐':'-','’':"'",'‘':"'",'“':'"','”':'"'}))

def eligible(r,p,issues):
    if not p or p.get('status')!='simple' or p.get('available') is not True or p.get('conflict') is not False:
        issues['supplier unavailable, duplicate, variant or conflict']+=1
        return False
    if key(p['title'])!=key(norm(r['title'])):
        issues['distinct title']+=1
        return False
    if re.search(r'&(?:#\w+|\w+);|[<>]',display_title(r['title']+' '+r['cat'])):
        issues['unresolved encoding']+=1
        return False
    return True

MORE=[
 ('accessory holders',r'\b(?:holder|caddy|organiser|organizer)s?\b','Homeware and cleaning equipment'),
 ('wall maps|educational maps|maps',r'\b(?:africa|world|map)\b','Stationery and office supplies'),
 ('adhesive pinning boards|pinning boards|writing slates and abacus',r'\b(?:pinning|markerboard|chalkboard|writing slate|abaci|pinboard)\b','Stationery and office supplies'),
 ('acrylic menu holders|perspex pockets|display stands|a frame poster stands|sign frame extrusions|50mm wall sign - flush',r'\b(?:perspex|acrylic|poster|brochure|signage|extrusion|display stand|sign frame)\b','Stationery and office supplies'),
 ('dispensers|brooms|mops|trolleys',r'\b(?:dustpan|sweeper|mophead|janitorial cart|soap dispenser|paper towel holder)\b','Homeware and cleaning equipment'),
 ('robot vacuums|cordless vacuums|vacuum cleaners',r'\b(?:vacuum|robovac|truclean)\b','Home appliances'),
 ('lamps|desk lamps',r'\b(?:desk light|reading light|light bar|lamp)\b','Lighting'),
 ('',r'\b(?:mini pc|all-in-one pc|barebone pc|desktop pc|mini computer)\b','Electronics and computers'),
 ('',r'\b(?:poster stand|writing slate|markerboard|pinning board|poster frame|noticeboard|flip chart|flipchart|brochure holder|menu holder|sign holder|business card holder|highlighter pack|display easel|sign frame|wall map|pencil sharpener|paper trimmer stand|desk organiser)\b','Stationery and office supplies'),
 ('',r'\b(?:stylus pen|ipad stylus|capacitive stylus)\b','Tablet accessories'),
 ('',r'\b(?:watch strap|watch band|watch bumper|watch screen protector|watch glass protector)\b','Watch accessories'),
 ('',r'\b(?:ring light|selfie light|monopod|tripod stand|photography backdrop)\b','Photography accessories'),
 ('',r'\b(?:silicone case|flip cover|protective cover|screen protector|tempered glass)\b.*\b(?:galaxy|huawei|xiaomi|redmi|honor|ipad|iphone)\b|\b(?:galaxy|huawei|xiaomi|redmi|honor|ipad|iphone)\b.*\b(?:silicone case|flip cover|protective cover|screen protector|tempered glass)\b','Phone and tablet accessories')]
RULES.extend(MORE)

def previous(original):
    m=re.search(r'^const extraCategories=Object\.freeze\((\{[^\n]*\})\);$',original,re.M)
    require(m,'Missing v2 mappings')
    mapping=json.loads(m[1])
    require(mapping and all(re.fullmatch('[0-9a-f]{64}',k) and v in {x[2] for x in RULES} for k,v in mapping.items()),'Unexpected mapping')
    base=original[:m.start()]+original[m.end()+1:]
    a=base.index(MARK)
    b=base.index('  if(!category||category.length>500||!retailCategory(category+\' \'+title)){deny',a)
    base=base[:a]+ANCHOR+'\n'+base[b:]
    require(digest(base.encode())=='f7570f90893134682e9f7e00a18c2b562214a273d85b21e9c89f2a04efa4822f','Unrecognised base importer')
    prior=[dict(signature=k,group=v) for k,v in mapping.items()]
    require(patched(base,prior)==original,'Importer differs from v2')
    return base,prior

def read(p):
    with os.fdopen(os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_size<64000000 and not s.st_mode&0o022,'Unsafe input')
        return f.read()
def digest(b):return hashlib.sha256(b).hexdigest()
def idx(s):return digest(('gadgetgyz-public\0'+s).encode())
def image_ok(url):
    if not re.fullmatch(r'https://gadgetgyz\.com/wp-content/uploads/[a-zA-Z0-9_./%-]+\.(?:jpg|png|jpeg|webp)',url,re.I) or '..' in url or re.search(r'%2e|%2f|%25|%5c',url,re.I):return False
    try:
        b=subprocess.check_output(['/usr/bin/curl','--disable','--proto','=https','-fs','--max-filesize','10000000','--max-time','15','-A','TeyzaCatalogue/1.0',url],timeout=18)
        return len(b)>500 and (b.startswith((b'\xff\xd8\xff',b'\x89PNG\r\n\x1a\n')) or b[:4]==b'RIFF' and b[8:12]==b'WEBP')
    except subprocess.SubprocessError:return False
def select(rows,cache,check=image_ok):
    issues=collections.Counter()
    review=[]
    for r in rows:
        p=cache.get(r['id'])
        if not eligible(r,p,issues):
            if p and p.get('title') and key(p['title'])!=key(norm(r['title'])) and issues['distinct title']<=12: print('Held pair',ascii(r['title'][:100]),ascii(p['title'][:100]))
            continue
        c=category(r['cat'],r['title'])
        if not c or len(c+' / '+r['cat'])>300:
            issues['category held']+=1
            if issues['category held']<=15:print('Category review',ascii(r['cat'][:65]),ascii(r['title'][:90]))
            continue
        r['group']=c
        review.append(r)
    with ThreadPoolExecutor(max_workers=2) as pool:
        good=[r for r,ok in zip(review,pool.map(check,[r['image'] for r in review])) if ok]
    issues['unverified image']=len(review)-len(good)
    print('Additional screening',dict(issues),flush=True)
    return good
ANCHOR="  const g=group(cat,title),category=g?g+' / '+cat:null;"
def patched(original,approved):
    require(original.count(ANCHOR)==1,'Unexpected importer')
    return original.replace(ANCHOR,MARK+'''
  let g=group(cat,title),category=g?g+' / '+cat:null;
  if(!category||category.length>500||!retailCategory(category+' '+title)){
    const signature=HASH(JSON.stringify([sku,title,cat,imageUrl,productUrl]));
    const proposed=extraCategories[signature];
    const base=safeCents(x.regular_price),wholesale=safeCents(x.price);
    if(proposed && base>0 && wholesale>0 && base<=10000000 && Number(x.stock_quantity)>=10 &&
       base-wholesale-Math.ceil(base*334/10000)-115>=500 && (base+1)*93>=wholesale*100){
      g=proposed;category=g+' / '+cat;
    }
  }''').replace('function preprocess(', 'const extraCategories=Object.freeze('+json.dumps({x['signature']:x['group'] for x in approved})+');\nfunction preprocess(')
# Run original and proposed importers with identical inputs and compare every existing entry.
JS=r"""
const fs=require('node:fs'),assert=require('node:assert/strict'),H=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
const old=require('./gadgetgyz-163/sync.cjs'),{parseCSV,cents}=require('./catalogue.cjs');
const csv=fs.readFileSync('input.csv','utf8'),opts={now:Date.now(),minRows:1};
const a=old.preprocess(csv,opts),held=new Set(a.review.filter(r=>r.reason==='unclassified_category').map(r=>r.sku));
const plan=[];
for(const x of parseCSV(csv).rows){
 if(old.clean(x.sku,200)!==x.sku||!held.has(x.sku)||!x.name||!x.category)continue;
 const {sku}=x,title=old.clean(x.name,300),cat=old.clean(x.category,360),image=old.urlOk(x.image,'image'),link=old.urlOk(x.permalink,'product');
 const b=cents(x.regular_price),c=cents(x.price);
 if(!image||!link||Number(x.stock_quantity)<10||b>10000000||b-c-Math.ceil(b*334/10000)-115<500||(b+1)*93<c*100)continue;
 plan.push({title,cat,image,id:H('gadgetgyz-public\0'+sku),signature:H(JSON.stringify([sku,title,cat,image,link]))});
}
if(!fs.existsSync('allowed.json')){fs.writeFileSync('plan.json',JSON.stringify(plan));process.exit(0)}
const allowed=new Set(JSON.parse(fs.readFileSync('allowed.json'))),after=require('./gadgetgyz-163/next.cjs').preprocess(csv,opts);
const items=new Map(after.public.entries.map(p=>[p.id,p]));
for(const x of a.public.entries){assert.deepEqual(x,items.get(x.id));items.delete(x.id)}
assert.deepEqual(new Set(items.keys()),allowed);
for(const p of items.values()){
 assert.equal(p.orderable,false);
 const row=after.review.find(r=>r.title===p.title&&H('gadgetgyz-public\0'+r.sku)===p.id);
 assert(row.quantity>=10&&row.contributionBeforeOtherCostsCents>=500&&(p.priceCents+1)*93>=row.unitCostCents*100);
}
console.log('Existing products unchanged',a.public.entries.length,'new candidates',items.size,'preview total',after.public.entries.length);
"""
def run(w,d,csv,cache,check=image_ok):
    (w/SRC.parent).mkdir()
    known={
        SRC:{'3d70c5fcb26005dad146340ce53acb9157cb6a258cacdbadcb7a4e1dba215b41':'original 163','f7570f90893134682e9f7e00a18c2b562214a273d85b21e9c89f2a04efa4822f':'163 systemd credential fix'},
        'manager.cjs':{'1c7645e49c19f4e8467ff4b4f76eda75d758c9b44faeef0639b7a8b8401cc43a':'approved manager'},
        'catalogue.cjs':{'1341ad2bd979e870e4f87de6f2a86b2c91fa16b4c84857720565a1596a4bbf54':'approved catalogue'}
    }
    failures=[]
    for name,versions in known.items():
        b=read(d/name)
        version=versions.get(digest(b))
        if name==SRC:base,prior=previous(b.decode());version='verified v2'
        print(name,version or 'UNRECOGNISED',digest(b),flush=True)
        if not version:failures.append(str(name))
        (w/name).write_bytes(b)
    require(not failures,'Unrecognised source. No live changes: '+', '.join(failures))
    original=(w/SRC).read_text()
    (w/'before').write_text(original)
    (w/SRC).write_text(original+'\nmodule.exports.clean=clean;\n')
    (w/'input.csv').write_bytes(csv)
    (w/'check.cjs').write_text(JS)
    def test():subprocess.run(['node','check.cjs'],cwd=w,check=True,env={'PATH':os.environ['PATH'],'NODE_NO_WARNINGS':'1'})
    test()
    rows=json.loads((w/'plan.json').read_text())
    print('Original category holds passing preliminary stock and pricing checks',len(rows),flush=True)
    good=select(rows,cache,check)
    (w/'allowed.json').write_text(json.dumps([x['id'] for x in good]))
    (w/SRC.parent/'next.cjs').write_text(patched(base,prior+good))
    test()
    print('Category counts',dict(collections.Counter(x['group'] for x in good)))
    for x in good:print(x['group'],'-',ascii(display_title(x['title'])))
    return good

def swap(path,data):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(data)
        os.fchmod(f.fileno(),0o644)
    os.replace(f.name,path)
def refresh():
    for service in (GG,'teyza-margin170.service','teyza-organic-project.service'):
        subprocess.run(['systemctl','start',service],check=True)
def verify(good):
    rows=json.loads(read(PUB))['items']
    ids={x['id'] for x in good}
    active=ids.intersection(rows)
    require(active==ids,'New listing missing from live projection')
    import xml.etree.ElementTree as ET
    def get(path):
        return subprocess.check_output(['/usr/bin/curl','--disable','--proto','=https','-fsS','--retry','2','--max-time','30','--max-filesize','20000000','https://teyza.co.za'+path])
    products=ET.fromstring(get('/products/teyza-merchant.xml')).findall('channel/item')
    links={p.findtext('{http://base.google.com/ns/1.0}link') for p in products}
    urls={x.text for x in ET.fromstring(get('/sitemap.xml')).findall('{*}url/{*}loc')}
    require(len(products)==len(rows)==len(links) and links<=urls,'Feed or sitemap not aligned')
    for i in active:
        path='/products/'+rows[i]['slug']+'-'+i+'/'
        require('https://teyza.co.za'+path in links,'Missing product')
    titles={p.findtext('{http://base.google.com/ns/1.0}link'):p.findtext('{http://base.google.com/ns/1.0}title') for p in products}
    for i,r in rows.items():
        url='https://teyza.co.za/products/'+r['slug']+'-'+i+'/'
        require(titles.get(url)==r['title'][:150],'Feed title mismatch')
    for i in sorted(active)[:3]:
        page=get('/products/'+rows[i]['slug']+'-'+i+'/').decode()
        require('/products/order/'+i+'/' in page and 'application/ld+json' in page,'Missing checkout link or markup')
    print('HTTPS verified. Total listings',len(rows),'of which newly mapped',len(active),'not currently eligible',len(ids-active))

def main():
    import fcntl
    os.umask(0o077)
    lock=open('/run/teyza-organic-expand.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    w=P(tempfile.mkdtemp(prefix='teyza-verified-',dir='/root'))
    print('Private record',w)
    old=read(D/SRC)
    raw=read(PROJECT)
    newproject=raw if digest(raw)==PATCHED_SHA else projection(raw)
    (w/'project.before').write_bytes(raw)
    (w/'project.next').write_bytes(newproject)
    before=json.loads(read(PUB))['items']
    changed={i:display_title(r['title']) for i,r in before.items() if display_title(r['title'])!=r['title']}
    print('Public titles to correct',len(changed))
    cache=json.loads(read(CACHE))
    require(0<=time.time()-cache['updated']<86400,'Awaiting fresh supplier scan')
    csv=read(ROOT/'private/current.csv')
    try:good=run(w,D,csv,cache['records'])
    finally:(w/'input.csv').unlink(missing_ok=True)
    new=read(w/SRC.parent/'next.cjs')
    if sys.argv[1:]!=['install'] or (new==old and newproject==raw):
        print('No live changes.')
        return
    require(read(D/SRC)==old==read(w/'before') and all(read(D/n)==read(w/n) for n in ('catalogue.cjs','manager.cjs')) and read(PROJECT)==raw,'Source changed')
    require(csv==read(ROOT/'private/current.csv') and cache==json.loads(read(CACHE)) and 0<=time.time()-cache['updated']<86400,'Inputs refreshed, rerun')
    try:
        if raw!=newproject:swap(PROJECT,newproject)
        if old!=new:swap(D/SRC,new)
        refresh()
        verify(good)
        after=json.loads(read(PUB))['items']
        require(before.keys()<=after.keys(),'Old products disappeared during refresh')
        for i in before:
            require(after[i]['slug']==before[i]['slug'],'Existing URL changed')
        for i,title in changed.items():
            require(after[i]['title']==title,'Unexpected public title')
        print('Verified cleaned titles',len(changed),'Existing links preserved',len(before))
    except BaseException:
        print('Restoring previous sources and refreshing catalogue')
        if read(PROJECT)==newproject and raw!=newproject:swap(PROJECT,raw)
        if read(D/SRC)==new and new!=old:swap(D/SRC,old)
        refresh()
        raise
    print('PASS verified expansion. No payment or supplier order.')
PATCHED_SHA='ab79333a6dce6f3b4b53786de2f403c3bb571e0ead99128a929d2ccb3a098532'
if __name__=='__main__':main()
