"""Public-only checks for code-only Buy-to-Shop CTA change."""
import json,sys,time,urllib.request,urllib.error
from html.parser import HTMLParser
import catalogue as c,verify
BASE=c.BASE
PROTECTED=('/', '/download.html','/robots.txt','/sitemap.xml',*verify.API,*verify.PRIVATE)
FALLBACKS=('https://play.google.com/store/apps/details?id=com.asiyedriver.asiye','https://apps.apple.com/za/app/id6827037733','/download.html')
class Page(HTMLParser):
    def __init__(self):super().__init__();self.images=[];self.links=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='img':self.images.append(a.get('src',''))
        if tag=='a':self.links.append(a.get('href',''))
def get(path,body=False):
    req=urllib.request.Request(BASE+path,headers={'User-Agent':'TeyzaOrganicVerification/1.0'})
    try:r=urllib.request.build_opener(verify.NoRedirect()).open(req,timeout=15)
    except urllib.error.HTTPError as e:r=e
    with r:
        m={'status':r.code,'csp':r.headers.get_all('Content-Security-Policy') or [],'robots':r.headers.get_all('X-Robots-Tag') or []}
        return m,r.read(2_000_000).decode() if body else ''
def metadata(m):return {'csp':m['csp'],'robots':m['robots']}
def inspect(path,product=None,updated=False,expected=None):
    m,b=get(path,True)
    if m['status']!=200 or not m['csp'] or verify.classify(','.join(m['robots']))!='index':raise ValueError('Unexpected public response: '+path)
    if expected is not None and metadata(m)!=expected:raise ValueError('Product indexing or security headers changed: '+path)
    if any('https://gadgetgyz.com/wp-content/uploads/' not in x for x in m['csp']):raise ValueError('Current product image CSP not enabled')
    p=Page();p.feed(b)
    if not p.images or any(not c.safe_image(x) for x in p.images):raise ValueError('Public image URL invalid')
    if not all(x in p.links for x in FALLBACKS):raise ValueError('Store/download fallback absent')
    href='teyza://open/shop'+('?product='+product if product else '') if updated else 'teyza://open'
    label='Buy' if updated else 'Open Teyza App'
    if [x for x in p.links if x.startswith('teyza://')]!=[href] or f'href="{href}">{label}</a>' not in b:raise ValueError('App CTA mismatch: '+path)
    if 'This website does not accept orders or payment.' not in b or 'window.location' in b or 'http-equiv="refresh"' in b:raise ValueError('Unexpected redirect or purchase promise')
    return p,metadata(m)
def baseline():
    p,m=inspect('/products/')
    return {'products':m,'protected':{x:metadata(get(x)[0]) for x in PROTECTED}}
def verify_after(before):
    for attempt in range(8):
        try:p,m=inspect('/products/',updated=True,expected=before['products']);break
        except (ValueError,OSError):
            if attempt==7:raise
            time.sleep(2)
    pinned=c.load_allowlist();paths={c.path_for(i,pinned):i for i in pinned}
    current={x for x in p.links if x.startswith('/products/')}
    if not current or not current<=paths.keys():raise ValueError('Unexpected detail URL')
    for path in sorted(current):inspect(path,paths[path],updated=True,expected=before['products'])
    for path in PROTECTED:
        m,_=get(path)
        if metadata(m)!=before['protected'][path]:raise ValueError('Existing CSP/robots changed outside products: '+path)
        if path in verify.PRIVATE and not verify.private_safe(m['status'],','.join(m['robots'])):raise ValueError('Private route not restrictive')
    print('Verified Buy-to-Shop directory and exact current product detail links:',len(current),'; image CSP, fallback and private headers unchanged.')
if __name__=='__main__':
    if sys.argv[1]=='baseline':
        with open(sys.argv[2],'w') as f:json.dump(baseline(),f)
        print('Existing product image policy and public CTA baseline verified.')
    elif sys.argv[1]=='verify':
        with open(sys.argv[2]) as f:verify_after(json.load(f))
    else:raise SystemExit('baseline/verify')
