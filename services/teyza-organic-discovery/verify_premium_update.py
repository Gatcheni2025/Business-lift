"""Verify code-only design and gated native exact-link update against public HTTP."""
import json,sys,time,urllib.request,urllib.error,xml.etree.ElementTree as ET
from html.parser import HTMLParser
import catalogue as c,verify
BASE=c.BASE
PROTECTED=('/', '/download.html','/robots.txt','/sitemap.xml',*verify.API,*verify.PRIVATE)
FALLBACKS=('https://play.google.com/store/apps/details?id=com.asiyedriver.asiye','https://apps.apple.com/za/app/id6827037733','/download.html')
class Page(HTMLParser):
    def __init__(self):super().__init__();self.images=[];self.links=[];self.cards=[];self.card=None
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='article' and 'product-card' in a.get('class','').split():self.card=[];self.cards.append(self.card)
        if tag=='img':self.images.append(a.get('src',''))
        if tag=='a':
            href=a.get('href','');self.links.append(href)
            if self.card is not None:self.card.append(href)
    def handle_endtag(self,tag):
        if tag=='article':self.card=None
def get(path,body=False):
    req=urllib.request.Request(BASE+path,headers={'User-Agent':'TeyzaOrganicVerification/1.0'})
    for attempt in range(3):
        try:
            try:r=urllib.request.build_opener(verify.NoRedirect()).open(req,timeout=15)
            except urllib.error.HTTPError as e:r=e
            with r:
                m={'status':r.code,'csp':r.headers.get_all('Content-Security-Policy') or [],'robots':r.headers.get_all('X-Robots-Tag') or []}
                return m,r.read(2_000_000).decode() if body else ''
        except (OSError,urllib.error.URLError):
            if attempt==2:raise ValueError('Public request timed out/unavailable: '+path)
            time.sleep(1)
def metadata(m):return {'csp':m['csp'],'robots':m['robots']}
def app_href(mode,product=None):
    if mode!='exact':return 'teyza://open'
    return 'teyza://open/shop'+('?product='+product if product else '')
def inspect_html(b,path,mode,paths):
    p=Page();p.feed(b)
    if not p.images or any(not c.safe_image(x) for x in p.images):raise ValueError('Public image URL invalid')
    if not all(x in p.links for x in FALLBACKS):raise ValueError('Store/download fallback absent')
    if 'This website does not accept orders or payment.' not in b or 'window.location' in b or 'http-equiv="refresh"' in b:raise ValueError('Unexpected redirect or purchase promise')
    app_links=[x for x in p.links if x.startswith('teyza://')]
    if mode=='legacy':
        if app_links!=['teyza://open'] or 'href="teyza://open">Open Teyza App</a>' not in b:raise ValueError('Unexpected previously deployed app link')
        current={x for x in p.links if x in paths}
        return p,current
    if 'Buy opens the Teyza app.' not in b:raise ValueError('App-launch note absent')
    if path=='/products/':
        current=set()
        if not p.cards or len(app_links)!=len(p.cards)+1:raise ValueError('Directory/card Buy count mismatch')
        if app_links[0]!=app_href(mode):raise ValueError('Directory Buy link mismatch')
        for links in p.cards:
            detail={x for x in links if x in paths}
            if len(detail)!=1:raise ValueError('Card detail link mismatch')
            detail=detail.pop()
            if detail in current:raise ValueError('Duplicate product')
            current.add(detail)
            if [x for x in links if x.startswith('teyza://')]!=[app_href(mode,paths[detail])]:raise ValueError('Card Buy link mismatch')
        if 'id="product-search"' not in b or 'id="product-sort"' not in b:raise ValueError('Catalogue controls absent')
        return p,current
    expected=app_href(mode,paths[path])
    if app_links!=[expected] or f'href="{expected}">Buy</a>' not in b:raise ValueError('Detail Buy link mismatch')
    return p,{path}
def inspect(path,mode,paths,expected=None):
    m,b=get(path,True)
    if m['status']!=200 or not m['csp'] or verify.classify(','.join(m['robots']))!='index':raise ValueError('Unexpected public response: '+path)
    if expected is not None and metadata(m)!=expected:raise ValueError('Product indexing or security headers changed: '+path)
    if any('https://gadgetgyz.com/wp-content/uploads/' not in x for x in m['csp']):raise ValueError('Current product image CSP not enabled')
    p,current=inspect_html(b,path,mode,paths)
    if f'<link rel="canonical" href="{BASE}{path}">' not in b:raise ValueError('Canonical link mismatch')
    return current,metadata(m)
def sitemap(current,paths):
    m,b=get('/sitemap.xml',True)
    if m['status']!=200:raise ValueError('Sitemap unavailable')
    loc={x.text for x in ET.fromstring(b).iter('{http://www.sitemaps.org/schemas/sitemap/0.9}loc')}
    expected={BASE+p for p in [*c.INFO,'/products/',*current]}
    if loc!=expected or not current<=paths.keys():raise ValueError('Sitemap does not match exact current product links')
def baseline(mode):
    pinned=c.load_allowlist();paths={c.path_for(i,pinned):i for i in pinned}
    current,m=inspect('/products/',mode,paths)
    sitemap(current,paths)
    return {'products':m,'robots_body':get('/robots.txt',True)[1],'protected':{x:metadata(get(x)[0]) for x in PROTECTED}}
def verify_after(before,mode):
    pinned=c.load_allowlist();paths={c.path_for(i,pinned):i for i in pinned}
    for attempt in range(8):
        try:current,m=inspect('/products/',mode,paths,before['products']);break
        except (ValueError,OSError):
            if attempt==7:raise
            time.sleep(2)
    if not current:raise ValueError('No current product links')
    for path in sorted(current):inspect(path,mode,paths,before['products'])
    sitemap(current,paths)
    if get('/robots.txt',True)[1]!=before['robots_body']:raise ValueError('Robots text changed')
    for path in PROTECTED:
        m,_=get(path)
        if metadata(m)!=before['protected'][path]:raise ValueError('Existing CSP/robots changed outside products: '+path)
        if path in verify.PRIVATE and not verify.private_safe(m['status'],','.join(m['robots'])):raise ValueError('Private route not restrictive')
    print('Verified premium catalogue, current product links:',len(current),'; Buy link mode:',mode,'; image CSP, sitemap, fallback and private headers unchanged.')
if __name__=='__main__':
    operation,mode,file=sys.argv[1:]
    if operation=='baseline':
        with open(file,'w') as f:json.dump(baseline(mode),f)
        print('Existing catalogue, sitemap and protected header baseline verified.')
    elif operation=='verify':
        with open(file) as f:verify_after(json.load(f),mode)
    else:raise SystemExit('baseline/verify')
