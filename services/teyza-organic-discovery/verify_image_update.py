"""Public HTTP checks for the scoped image policy and native-app link update."""
import json,sys,time,subprocess,urllib.request,urllib.error
from html.parser import HTMLParser
import image_policy as policy,catalogue as c,verify
BASE=c.BASE
CTA=('teyza://open','https://play.google.com/store/apps/details?id=com.asiyedriver.asiye','https://apps.apple.com/za/app/id6827037733','/download.html')
BASELINE=('/', '/download.html','/robots.txt','/sitemap.xml',*verify.API,*verify.PRIVATE)
class Page(HTMLParser):
    def __init__(self):super().__init__();self.images=[];self.links=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='img':self.images.append(a.get('src',''))
        if tag=='a':self.links.append(a.get('href',''))
def get(path,body=False):
    r=urllib.request.Request(BASE+path,headers={'User-Agent':'TeyzaOrganicVerification/1.0'})
    try:resp=urllib.request.build_opener(verify.NoRedirect()).open(r,timeout=15)
    except urllib.error.HTTPError as e:resp=e
    with resp:
        meta={'status':resp.code,'csp':resp.headers.get_all('Content-Security-Policy') or [],'robots':resp.headers.get_all('X-Robots-Tag') or []}
        data=resp.read(2_000_000).decode() if body else ''
        return meta,data
def metadata(meta):
    return {'csp':meta['csp'],'robots':meta['robots']}
def inspect_page(path,new,expected=None):
    m,b=get(path,True)
    if m['status']!=200 or not m['csp'] or verify.classify(','.join(m['robots']))!='index':raise ValueError('Unexpected public product response: '+path)
    if expected is not None and m['csp']!=expected:raise ValueError('Unexpected product CSP: '+path)
    if not new:
        for value in m['csp']:policy.extend_policy(value)
    p=Page();p.feed(b)
    if not p.images or any(not c.safe_image(x) for x in p.images):raise ValueError('Unexpected product image URL')
    if new and not all(x in p.links for x in CTA):raise ValueError('Missing app/store CTA: '+path)
    return p,m['csp']
def baseline():
    p,policies=inspect_page('/products/',False)
    return {'products_csp':policies,'protected':{x:metadata(get(x)[0]) for x in BASELINE}}
def local_meta(path):
    r=subprocess.run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--silent','--show-error','--max-time','5','--dump-header','-','--output','/dev/null',BASE+path],capture_output=True,text=True)
    if r.returncode:raise ValueError('Local HTTPS listener unavailable')
    blocks=r.stdout.strip().split('\n\n')
    lines=blocks[-1].splitlines()
    if not lines or not lines[0].startswith('HTTP/'):raise ValueError('Local HTTPS response unavailable')
    return {'status':int(lines[0].split()[1]),'csp':[x.split(':',1)[1].strip() for x in lines[1:] if x.lower().startswith('content-security-policy:')],'robots':[x.split(':',1)[1].strip() for x in lines[1:] if x.lower().startswith('x-robots-tag:')]}
def wait_policy(probe,label,expected,distinct=False):
    for n in range(8):
        try:
            m=probe('/products/')
            if m['status']==200 and (set(m['csp'])==set(expected) if distinct else m['csp']==expected) and verify.classify(','.join(m['robots']))=='index':return
        except (ValueError,OSError):pass
        if n<7:time.sleep(2)
    raise ValueError(label+' product CSP/robots verification failed')
def verify_after(before):
    expected=[policy.extend_policy(x) for x in before['products_csp']]
    wait_policy(local_meta,'Local HTTPS',expected,distinct=True)
    wait_policy(lambda path:get(path)[0],'External HTTPS',expected)
    p,_=inspect_page('/products/',True,expected)
    pinned=c.load_allowlist();allowed={c.path_for(i,pinned) for i in pinned}
    paths={x for x in p.links if x.startswith('/products/')}
    if not paths or not paths<=allowed:raise ValueError('Unexpected public detail links')
    for path in sorted(paths):inspect_page(path,True,expected)
    for path in BASELINE:
        m,_=get(path)
        if metadata(m)!=before['protected'][path]:raise ValueError('Existing CSP/robots changed outside products: '+path)
        if path in verify.PRIVATE and not verify.private_safe(m['status'],','.join(m['robots'])):raise ValueError('Private route not restrictive: '+path)
    # Confirm at least two actual permitted public image GETs remain available.
    for image in p.images[:2]:
        req=urllib.request.Request(image,headers={'User-Agent':'TeyzaOrganicVerification/1.0','Range':'bytes=0-1023'})
        with urllib.request.urlopen(req,timeout=15) as r:
            if not c.safe_image(r.geturl()) or r.status not in (200,206) or not r.headers.get('Content-Type','').startswith('image/') or not r.read(128):raise ValueError('Public supplier image unavailable')
    print('Verified scoped CSP, current product detail CTAs:',len(paths),'and unchanged protected headers; supplier image GETs succeed.')
if __name__=='__main__':
    if sys.argv[1]=='baseline':
        with open(sys.argv[2],'w') as f:json.dump(baseline(),f)
        print('Public catalogue and existing protected-header baseline verified.')
    elif sys.argv[1]=='verify':
        with open(sys.argv[2]) as f:verify_after(json.load(f))
    else:raise SystemExit('baseline/verify')
