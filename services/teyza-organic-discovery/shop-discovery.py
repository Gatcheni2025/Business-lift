"""Teyza web discovery. Only public catalogue projection and storefront rendering."""
from pathlib import Path
import os,sys,tempfile,hashlib,fcntl,subprocess,re,json,xml.etree.ElementTree as ET
DISPLAY=r'''import time,hashlib
SIZE=36
CATEGORIES='/products/category/'
DEL='See delivery cost and estimated dates for your address before paying.'
EXCLUDE=set('gg-BvzfOgFn0wp5cL6nYe5vv28mKG3oaKH-UtrSxMnQI2U gg-Kn3-PBNiLcTiXXSCHHZhp-aJZ4kfpc--xPByGjkVkIo gg-oBM1RbpJFBjJd8kLN8s7VvVTUGRhgghcHW0hhcnRVN4 gg-WO5F8usMiUTInFJTmZgaAfbsxTqenQy2OVRzEWWLz14 gg-hRZmGzpI-x8e_qaa31W_zVqwC3yuKw-aHYE8be6YVoA gg-M_x1UbIPyxPK4qWk_CwH--WKUq4wRK3Iy6CV0LjueTc gg-HhYlwbCKe8xcfbVEtES2S2nyY-MK8OVDRlMgSW31ycY gg-gGsp1Q1OAR5hJKFMKxRB9Rx69LhqJmdB96ovQVOLfUI gg-QlADHHNrQcY48gFw1mQc3PObn5__AEjLYcVrvhJFKP8 gg-neXZgJhWRfdyokHc3moCUWG1IASvEpzeikd-XPf9m80 gg-ClOB4uYLZ6RUW_OCWi40kaEgOGTdubWm7V7Bo-9umHE gg-Wy7RiSziQdC5XgXzByeEYkfZVVUaGXOaYyhSMNTraRI gg-t2F9RGTYhp5Iintaq1Uc9EObEUFVTPHwp-JplwU3v1M gg-GSTrVDMC7B-I5PP997he6anwLQO5fq4Fi9-iLkI_L9g gg-ui85Hd5UBUki96wExT9pTtX64x-DwZeJRFdbynW-qio gg-9_deiMJmamuYo3t43InzrKjyc6opPTKZDQEkuDGzVO4 gg-sgTrjfWU0dZvFLhjvF3aEDtUtHFbRssABB-k9J24pWk gg-Id4op9Dku12rPTtsGO2nk7NAtrKJZN2fJx2zK4Ox9HA gg-MKn-hesBXktvy3Rsu3cXxb_wDTaYZOkyAx8DaqN_E1o gg-SYePS7LE4-4_sMPU8w_58aUTH9mjth76of-V5QwbI2o gg-W42dsEXIMiCma0pGd3JiQJNjkTyeNxtcV7oC0hBr60M'.split())
css="""<style>
.tz{padding:22px 0;color:#123762}.tz h2{margin:0 0 14px;font-size:clamp(21px,3vw,30px);letter-spacing:-.03em}.tz nav,.tzlist{display:flex;gap:9px;flex-wrap:wrap}.tz nav a,.tzlist a,.tz button{border-radius:18px;color:#075442;background:#e6f3ee;padding:9px 14px;font-size:14px;text-decoration:none;border:0;cursor:pointer}.tz nav a:hover,.tzlist a:hover,.tz button:hover{background:#075442;color:white}.tz small{font-weight:600;color:#865610}.tz dl{display:grid;grid-template-columns:38% 62%;margin:0 0 20px}.tz dt,.tz dd{border-bottom:1px solid #dfe9e4;margin:0;padding:10px 6px;overflow-wrap:anywhere}.tz dt{font-weight:650}.tz .grid{grid-template-columns:repeat(4,minmax(0,1fr))}.tz[hidden]{display:none!important}.tz .card-title{overflow-wrap:anywhere}.tz button{margin:8px 0}.tz a:focus-visible{outline:3px solid #bb7900}
@media(max-width:850px){.tz .grid{grid-template-columns:repeat(2,minmax(0,1fr))}.tz .card-actions{flex-wrap:wrap}.tz .card-body{padding:10px}.tz .card-price{font-size:18px}.tz .button{font-size:13px;padding:10px}.tz .grid{gap:10px}.tz .product-card{min-width:0}}
</style>"""
remember=r"""<section class="container tz" id="tz-history" hidden><h2>Recently viewed</h2><div class="tzlist"></div><button type="button">Clear history and stop remembering</button></section>
<script>(()=>{try{
const key='tz-viewed-v1',root=document.getElementById('tz-history'),save=document.getElementById('tz-save'),zone=root.querySelector('div');
let rows=JSON.parse(sessionStorage.getItem(key)||'null');
const show=()=>{zone.replaceChildren();if(Array.isArray(rows))for(const x of rows.slice(0,6)){
if(!Array.isArray(x)||typeof x[0]!=='string'||!/^\/products\/[a-z0-9-]+-[a-f0-9]{64}\/$/.test(x[0])||x[0]===location.pathname||typeof x[1]!=='string')continue;
const a=document.createElement('a');a.href=x[0];a.textContent=x[1].slice(0,180);zone.append(a)}
root.hidden=!zone.children.length&&!Array.isArray(rows);if(save)save.hidden=Array.isArray(rows)};
const add=()=>{rows=[[location.pathname,document.querySelector('h1').textContent],...(Array.isArray(rows)?rows:[]).filter(x=>Array.isArray(x)&&x[0]!==location.pathname)].slice(0,6);sessionStorage.setItem(key,JSON.stringify(rows));show()};
if(save){save.hidden=false;save.onclick=add;if(Array.isArray(rows))add()}
root.querySelector('button').onclick=()=>{sessionStorage.removeItem(key);rows=null;show()};
window.addEventListener('pageshow',()=>{rows=JSON.parse(sessionStorage.getItem(key)||'null');show()});show()
}catch{}})()</script>"""
def facts(r):
    return r.get('shopFacts',{}) if r.get('sellerId')=='teyza' else {}
def purpose(r):
    t=r['title'].casefold()
    patterns=[
      ('mop pads?', 'Replacement pad for a compatible mop. Check the model before ordering.'),
      ('travel router','A compact way to set up a network while travelling.'),
      ('gaming headset','For game audio and listening during play.'),
      ('robot vacuum','For routine floor cleaning.'),
      ('desk lamp','For lighting a work surface or study area.'),
      ('(info|notice) board','For displaying notices, schedules and reminders.'),
      ('tripod','For steady shots when taking photos or recording video.'),
      ('(ethernet|network) switch','For connecting multiple wired devices on a local network.'),
      ('power bank','For charging compatible devices away from a wall outlet.'),
      ('(laptop|notebook) (bag|backpack|sleeve)','For carrying a compatible laptop.'),
      ('wireless mouse','For controlling a computer pointer without a mouse cable.')]
    if re.search(r'\b(for|compatible|only|replacement|kit|cover|parts?|filter|adapter|cable|mount|bracket|battery|case|wheels?|brush|strap|stand|accessory|accessories)\b',t):return ''
    return next((v for k,v in patterns if re.search(r'\b'+k+r'\b',t)), '')
def summary(r):
    detail=' · '.join(k+': '+v for k,v in facts(r).items())
    return r['title']+' — '+r['category']+(' · '+purpose(r) if purpose(r) else '')+(' · '+detail if detail else '')
def slug(name):
    return re.sub('[^a-z0-9]+','-',name.lower()).strip('-')[:75] or 'shop'
def groups(rows,memo):
    if 'tz:groups' in memo:return memo['tz:groups']
    groups={};paths={};catalog={};terms={}
    for i,r in rows.items():
        name=c.category_root(r)
        groups.setdefault(name,[]).append(i)
        terms[i]=set(re.findall(r'[a-z0-9]{3,}',r['title'].lower()))-{'and','with','for','the','black','white','red','blue','silver','grey','dark','new','gold','green','pack','pro','max','plus','mini','set','port','usb','type','led','dual','gen'}
    for name,ids in sorted(groups.items()):
        namepath=CATEGORIES+slug(name)+'/'
        if namepath in paths:namepath=namepath[:-1]+'-'+hashlib.sha256(name.encode()).hexdigest()[:8]+'/'
        catalog[name]=namepath
        ids.sort(key=lambda i:(ident(i) in EXCLUDE,i))
        for n in range((len(ids)+SIZE-1)//SIZE):
            paths[namepath+(str(n+1)+'/' if n else '')]=(name,n)
    memo['tz:groups']=(groups,paths,catalog,terms)
    return memo['tz:groups']
def nav(g,links):
    return '<section class="container tz"><h2>Shop by category</h2><nav aria-label="Shop by category">'+''.join('<a href="'+p+'">'+c.esc(k)+' · '+str(len(g[k]))+'</a>' for k,p in links.items())+'</nav></section>'
def grid(ids,rows,pins):
    return '<div class="grid">'+''.join(c.card(i,rows[i],pins) for i in ids)+'</div>'
def listing(path,rows,pins,g,pages,links):
    name,n=pages[path];ids=g[name];base=links[name]
    title=name+' in South Africa'+(' • Page '+str(n+1) if n else '')
    body='<main class="container tz"><a href="/products/">← All products</a><h1>'+c.esc(title)+'</h1><p>'+str(len(ids))+' products · '+DEL+'</p>'
    body+=grid(ids[n*SIZE:(n+1)*SIZE],rows,pins)
    pager='<nav aria-label="Category pages">'
    for k,txt in [(n-1,'Previous'),(n+1,'Next')]:
        if 0<=k*SIZE<len(ids):pager+='<a href="'+base+(str(k+1)+'/' if k else '')+'">'+txt+' page</a>'
    body+=pager+'</nav></main>'+remember
    return c.page(title,body,path).replace('</head>',css+'</head>')
def related(i,r,rows,g,terms,hour):
    brand=r.get('identifiers',{}).get('brand')
    def score(j):
        v=rows[j];same=v['category']==r['category']
        return (len(terms[i]&terms[j])*4+2*same+int(bool(brand and brand==v.get('identifiers',{}).get('brand'))),hashlib.sha256((j+str(hour)).encode()).digest())
    ids=[j for j in g[c.category_root(r)] if j!=i and ident(j) not in EXCLUDE and rows[j]['title']!=r['title'] and
         ((terms[i]&terms[j]) - set(str(brand or '').lower().split()) or (' / ' in r['category'] and rows[j]['category']==r['category']))]
    return sorted(ids,key=score,reverse=True)[:4]
def details(r):
    title=r['title'].lower()
    tips=[(r'router|wi-fi|wifi','Check the connection type, supported speeds and ports against your network.'),
          (r'mop pad|vacuum|filter','Check the model number on your appliance before choosing a replacement or accessory.'),
          (r'charger|adapter|power supply','Match the plug, voltage and power rating to your device.'),
          (r'board|frame|stand','Measure the available space and confirm mounting requirements.'),
          (r'case|cover|sleeve|bag','Check your device dimensions and model against the stated fit.'),
          (r'headset|keyboard|mouse','Check the connection type and compatibility with your device.')]
    hint=next((s for p,s in tips if re.search(r'\b(?:'+p+r')\b',title)),'')
    factsHTML=''.join('<dt>'+c.esc(k)+'</dt><dd>'+c.esc(v)+'</dd>' for k,v in facts(r).items())
    if not factsHTML:
        factsHTML='<dt>Category</dt><dd>'+c.esc(r['category'])+'</dd>'
        if not hint:hint='Need a specification that is not listed? Ask support to confirm it before ordering.'
    intro=purpose(r)
    if not intro and facts(r):intro=' · '.join(k+': '+v for k,v in list(facts(r).items())[:2])
    if not intro:
        sizes=re.findall(r'(?i)\b\d+(?:\.\d+)?(?:\s*[x×]\s*\d+){0,2}\s*(?:mm|cm|inch|ghz|gb|tb|mbps|gbps|mah|watts?|hz)\b',r['title'])
        if sizes:factsHTML+='<dt>Listed measurements</dt><dd>'+c.esc(' · '.join(sizes))+'</dd>'
    return '<section class="tz"><h2>Product details</h2>'+('<p>'+c.esc(intro)+'</p>' if intro else '')+'<dl>'+factsHTML+'</dl><p>'+hint+'</p><a href="/support.html">Ask about this product</a><br><button id="tz-save" type="button" hidden>Remember products I view in this tab</button></section>'
def browse(path,*args):
    if not path.startswith('/products/') or path.startswith(ORDER) or path in (SOURCE,'/products/returns/'):return render(path,*args)
    try:
        rows,pins,paths,memo=e.snapshot()
        g,pages,links,terms=groups(rows,memo)
        hour=int(time.time()//3600)
        if path in pages:return 200,'text/html; charset=utf-8','index, follow',listing(path,rows,pins,g,pages,links)
        if path.startswith(CATEGORIES):return 404,'text/plain','noindex, nofollow','Category unavailable'
        if path=='/products/':
            if memo.get('tz:hour')!=hour:
                pools=[[i for i in ids if ident(i) not in EXCLUDE] for ids in g.values()]
                pools=[p for p in pools if p]
                if pools:
                    pools=pools[hour%len(pools):]+pools[:hour%len(pools)]
                    picks=[p[(hour//len(pools))%len(p)] for p in pools]
                    ordered={i:pins[i] for i in picks};ordered.update({j:pins[j] for j in pins if ident(j) not in EXCLUDE});ordered.update(pins)
                    page=e.directory(rows,ordered)
                    featured=picks[0];item=rows[featured]
                    a=page.index('<a class="hero-product"');b=page.index('</a>',a)+4
                    page=page[:a]+'<a class="hero-product" href="'+c.path_for(featured,pins)+'"><img referrerpolicy="no-referrer" src="'+c.esc(item['imageUrl'])+'" alt=""><span>'+c.esc(item['title'])+' · '+c.price(item['priceCents'])+' excluding delivery</span></a>'+page[b:]
                    page=page.replace('<main class="container shop"',remember+nav(g,links)+'<main class="container shop"',1).replace('Explore the catalogue','Explore the catalogue · Hourly picks first')
                    memo[path]=c.page('Nationwide product catalogue',page,path,script=True).replace('</head>',css+'</head>')
                    memo['tz:hour']=hour
            return render(path,*args)
        result=render(path,*args)
        if path not in paths or result[0]!=200:return result
        i=paths[path];r=rows[i];body=result[3]
        if e.snapshot()[0] is not rows:return 503,'text/plain','noindex, nofollow','Refresh product'
        ids=related(i,r,rows,g,terms,hour)
        other='<section class="container tz"><h2>You may also like</h2>'+grid(ids,rows,pins)+'</section>' if ids else ''
        body=body.replace('</head>',css+'</head>').replace('</article>','</article>'+details(r),1)
        body=body.replace('<div class="detail-info">','<div class="detail-info"><a href="'+links[c.category_root(r)]+'">Browse '+c.esc(c.category_root(r))+'</a>',1)
        body=body.replace('Delivery calculated at checkout.',DEL).replace('Standard estimate 3–5 business days. Check your actual fee and dates before payment.','')
        body=body.replace('</main>','</main>'+other+remember,1)
        return (*result[:3],body)
    except (KeyError,ValueError,TypeError,AttributeError,OSError,IndexError):
        if path.startswith(CATEGORIES):return 503,'text/plain','noindex, nofollow','Catalogue refreshing'
        return render(path,*args)
'''
FACTS=r'''from html.parser import HTMLParser
class SpecText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts=[]
        self.skip=0
    def handle_starttag(self,t,a):
        if t in ('script','style','noscript'):self.skip+=1
        if t in ('li','tr','br','p','div'):self.parts.append('\n')
        if t in ('td','th'):self.parts.append(' ')
    def handle_endtag(self,t):
        if t in ('script','style','noscript'):self.skip=max(0,self.skip-1)
        if t in ('th','td') and self.parts and self.parts[-1].strip().lower() in ('capacity','weight','dimensions','colour','color','size','material','resolution','interface','connectivity','power','model','voltage'):self.parts.append(': ')
        if t in ('li','tr','p','div'):self.parts.append('\n')
    def handle_data(self,s):
        if not self.skip:self.parts.append(s)
def specs(raw):
    if not raw or len(raw)>60000:return {}
    p=SpecText()
    try:p.feed(raw);p.close()
    except (ValueError,AssertionError):return {}
    found={}
    labels='colour|color|material|dimensions|size|weight|capacity|resolution|interface|connectivity|cable length|screen size|power|voltage|ports|storage|memory|output|input|battery capacity|frequency|compatible devices|compatibility|model|product dimensions|product weight'
    for line in ''.join(p.parts).splitlines():
        m=re.fullmatch('('+labels+r')\s*(?::| – | - )\s*([\w .,/()+%×°±"\'&–-]{1,85})',' '.join(line.split()),re.I)
        if not m:continue
        k=m[1].lower().replace('color','colour').capitalize()
        v=m[2].strip()
        if not v or re.search(r'(?i)https?|www|\.co\b|\.com|\d{9}|\b(?:free|sale|shipping|order|price|gadgetgyz|discount|warranty|unknown|none|n/a|zar|call|contact|whatsapp|click|stock|guaranteed)\b|\bR\s*\d{2,}',v):continue
        found.setdefault(k,set()).add(v)
    return dict([(k,next(iter(v))) for k,v in found.items() if len(v)==1][:8])
'''
def check(ok,msg):
    if not ok:raise RuntimeError(msg)
def patch(s,m):
    check(s.count("r['title']+' — '+r['category']")==2 and s.count('    c.render=render')==1,'Unexpected renderer')
    s=s.replace("r['title']+' — '+r['category']","summary(r)").replace('    c.render=render','    c.render=browse').replace("if __name__=='__main__':",DISPLAY+"\nif __name__=='__main__':")
    s=s.replace("    item=''","""    body=body.replace('Standard delivery estimate · 3–5 business days. GadgetGyz calculates the fee and dates for your address and basket. Outlying areas may take longer.',DEL).replace('Sign in to confirm your order','Sign in to calculate delivery. Review the total before payment.')
    item=''""")
    needle="        r['identifiers']=identifiers(r['title'],row)"
    check(m.count(needle)==1,'Unexpected matching logic')
    m=m.replace(needle,"""        r.pop('shopFacts',None)
        info=specs(row.get('description',''))
        if info:r['shopFacts']=info
"""+needle)+'\n'+FACTS+"\nCOLUMNS['description']=('description',)\n"
    for code in (s,m):compile(code,'shop','exec')
    return s,m
def get(path):
    check(re.fullmatch('/products/[a-z0-9./-]*',path) and '..' not in path,'Unexpected path')
    return subprocess.check_output(['curl','--disable','-fsS','--max-time','35','--retry','3','--retry-all-errors','https://teyza.co.za'+path]).decode()
def feed():
    items=ET.fromstring(get('/products/teyza-merchant.xml')).findall('./channel/item')
    keys=['id','price','availability','link','image_link']
    data=[tuple(it.findtext('{http://base.google.com/ns/1.0}'+k) for k in keys) for it in items]
    check(data and len(set(x[0] for x in data))==len(data) and all(all(x) for x in data),'Invalid feed')
    return sorted(data)
def verify(old):
    home=get('/products/')
    cats=set(re.findall(r'href="(/products/category/[a-z0-9-]+/)"',home))
    check(cats and 'Hourly picks first' in home,'Missing category links or picks')
    for cat in sorted(cats):
        doc=get(cat)
        check('https://teyza.co.za'+cat in doc and 'class="product-card"' in doc,'Category check failed '+cat)
    after=feed()
    check(old==after,'Inventory, links or prices changed during deployment')
    seen=False
    for rec in after[:5]:
        doc=get(rec[3].removeprefix('https://teyza.co.za'))
        check(all(t in doc for t in ['Product details','Buy online','tz-history','See delivery cost']), 'Product check failed')
        seen|='You may also like' in doc
    data=json.loads(Path('/var/lib/teyza-organic-public/items.json').read_text())['items']
    print('HTTPS products',len(after),'categories',len(cats),'related suggestions seen in sample',seen)
    print('Products with labelled supplier specifications',sum(bool(r.get('shopFacts')) for r in data.values()))
    print('PASS web discovery. Feed IDs, prices, availability, links and images unchanged.')
def swap(p,b):
    st=p.stat()
    with tempfile.NamedTemporaryFile(dir=p.parent,delete=False) as f:
        f.write(b);f.flush();os.fsync(f.fileno())
        os.fchown(f.fileno(),st.st_uid,st.st_gid);os.fchmod(f.fileno(),st.st_mode&0o777)
    os.replace(f.name,p)
def refresh():
    subprocess.run(['systemctl','start','teyza-organic-project.service'],check=True)
    subprocess.run(['systemctl','restart','teyza-organic-discovery.service'],check=True)
def main():
    os.umask(0o077)
    check(os.geteuid()==0 and sys.argv[1:] in (['install'],['verify']),'Run as root with install or verify')
    lock=open('/run/teyza-organic-expand.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    paths=[Path('/opt/teyza-webshop174/storefront.py'),Path('/opt/teyza-organic-expand/listing_meta.py')]
    for p in paths:check(p.is_file() and not p.is_symlink() and p.stat().st_uid==0 and not p.stat().st_mode&0o022,'Unsafe path '+str(p))
    orig=[p.read_bytes() for p in paths]
    hashes=[hashlib.sha256(b).hexdigest() for b in orig]
    if sys.argv[1]=='verify' or hashes==PATCHED:return verify(feed())
    check(hashes==['64bcbad8ed1846cfac0b8d25502e3754b78b4e4e3994bda2802d753abb8df636','0f263ed408c26e0fc545eb83cb5aa91290b47f4064822546c0d0dba13796ace8'],'Unexpected deployment, no files changed '+str(hashes))
    new=[s.encode() for s in patch(*(b.decode() for b in orig))]
    check([hashlib.sha256(b).hexdigest() for b in new]==PATCHED,'Patch mismatch')
    old=feed()
    backup=Path(tempfile.mkdtemp(prefix='teyza-discovery-',dir='/root'))
    for p,b in zip(paths,orig):(backup/p.name).write_bytes(b)
    print('Private backup',backup)
    try:
        for p,b,prior in zip(paths,new,orig):
            check(p.read_bytes()==prior,'Concurrent update')
            swap(p,b)
        refresh()
        verify(old)
    except BaseException:
        print('Restoring previous versions')
        for p,b,prior in zip(paths,new,orig):
            if p.read_bytes()==b:swap(p,prior)
        refresh()
        raise
PATCHED=['48958dfb572de7692773c475e26106eaf8cb61c6a121bab3663a607b81ae088d', '15bcae7d55262d90cc16269f78954829999bb8a98e9a7da85c4eab70d05b2c03']
if __name__=='__main__':main()
