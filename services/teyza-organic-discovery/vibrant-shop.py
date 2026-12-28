"""Presentation-only refresh applied to the exact installed discovery renderer."""
import fcntl,hashlib,json,os,re,subprocess,sys,tempfile
from pathlib import Path
import xml.etree.ElementTree as ET

MARKER='/* teyza-vibrant-shop-v1 */'
STYLE=r'''
/* teyza-vibrant-shop-v1 */
:root{--navy:#003a46;--deep:#103c45;--emerald:#0a4d3c;--gold:#d9b65c;--mint:#a9e5d2;--paper:#f1f8f6;--ink:#142f29;--muted:#526760;--line:#dce9e4}
body{background:linear-gradient(145deg,#cdefe8 0%,#fafcfb 36%,#ede3f9 100%);background-attachment:fixed}
header{background:linear-gradient(115deg,#003a46,#075a65);border-bottom:3px solid var(--gold)}
.navlinks .app{background:#ffffff16;border:1px solid #ffffff77}
.hero{background:transparent;border:0;padding-top:20px}
.hero-inner{background:linear-gradient(118deg,#ddf8e9 2%,#a9e5d2 55%,#d6baf6 100%);border:1px solid #fff;border-radius:32px;padding:32px clamp(22px,4vw,55px);min-height:280px;box-shadow:0 14px 34px #103c4510;gap:26px}
.hero h1{font-size:clamp(39px,5.4vw,69px);line-height:1.03;letter-spacing:-.055em}
.hero p{color:#34564e}.hero-visual:before{background:linear-gradient(135deg,#ffdf84,#d6baf6)}.hero-product{transform:none;border-radius:24px;padding:12px;box-shadow:0 12px 28px #0a4d3c19}.hero-product img{height:clamp(135px,18vw,210px)}.hero-product span{border:0;padding:7px 7px 0}
.button{box-shadow:0 3px 8px #0a4d3c18}.button.ghost{box-shadow:none}.button:hover{background:#07382d}
.tz{color:var(--ink)}.tz h2,.shop-header h2{color:var(--deep);letter-spacing:-.035em}.tz nav[aria-label="Shop by category"]{display:grid;grid-template-columns:repeat(auto-fit,minmax(165px,1fr));gap:10px}
.tz nav[aria-label="Shop by category"] a{display:flex;align-items:center;min-height:58px;font-weight:750;padding:12px 14px;color:#18372f;background:#a9e5d2;border:1px solid #ffffff;border-radius:20px;box-shadow:0 3px 9px #103c4509;overflow-wrap:anywhere}
.tz nav[aria-label="Shop by category"] a:nth-child(6n+2){background:#ffc38e}.tz nav[aria-label="Shop by category"] a:nth-child(6n+3){background:#d6baf6}.tz nav[aria-label="Shop by category"] a:nth-child(6n+4){background:#acdaf8}.tz nav[aria-label="Shop by category"] a:nth-child(6n+5){background:#f8b9d0}.tz nav[aria-label="Shop by category"] a:nth-child(6n+6){background:#ffdf84}
.tz nav[aria-label="Shop by category"] a:hover,.tz nav[aria-label="Shop by category"] a:focus-visible{background:#0a4d3c;color:white}
.filters{border-radius:24px;box-shadow:0 8px 22px #103c4509}.searchbox{background:#f1f8f6;border-radius:999px}.sortline select{border-radius:999px}.filter-button{border-radius:14px}
.product-card{border-radius:23px;box-shadow:0 5px 15px #0a4d3c0c;border-color:#fff;transition:box-shadow .2s,border-color .2s}.product-card:hover{border-color:#a9dfcc;box-shadow:0 9px 22px #0a4d3c18}.card-media{border-radius:19px;background:#fff;margin:9px 9px 0;padding:9px;aspect-ratio:1}.card-media img{object-fit:contain}.card-category{color:#526760}.card-title{color:#103c45}.card-price{color:#0a4d3c}.card-body{padding:12px 14px 14px}.detail-link{font-weight:750}
.detail-media,.detail-info{border-radius:26px;box-shadow:0 8px 25px #103c4509}.detail-info .notice{background:#cdefe8;border-radius:18px}.tz dl{background:white;border-radius:20px;padding:6px 12px}.site-footer{background:#003a46}
@media(max-width:760px){
 .container{width:calc(100% - 28px)}.hero{padding-top:12px}.hero-inner{grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);border-radius:24px;padding:18px 14px;gap:9px}.hero h1{font-size:clamp(29px,7vw,40px);margin:8px 0 10px}.hero p{font-size:13px;margin-bottom:12px}.hero .hero-disclaimer,.hero .storelinks{font-size:10.5px}.hero-visual{display:grid;min-height:0}.hero-product{width:100%;border-radius:18px;padding:7px}.hero-product img{height:120px}.hero-product span{font-size:10px;line-height:1.3;overflow-wrap:anywhere}.hero-visual:before{inset:0;border-radius:25px}.hero .button{font-size:13px;padding:10px 12px}
 .tz{padding:16px 0}.tz h2{font-size:21px;margin-bottom:10px}.tz nav[aria-label="Shop by category"]{display:grid;grid-template-rows:repeat(2,minmax(0,auto));grid-auto-flow:column;grid-auto-columns:145px;grid-template-columns:none;overflow-x:auto;overscroll-behavior-x:contain;padding:0 1px 7px;gap:8px;scrollbar-width:thin}.tz nav[aria-label="Shop by category"] a{min-height:54px;padding:10px;font-size:12px;line-height:1.3;border-radius:17px}
 .shop{padding-top:21px}.shop-header{align-items:start;flex-wrap:wrap}.shop-header h2{font-size:22px}.sortline select{max-width:180px}.product-card{border-radius:19px}.card-media{border-radius:15px;margin:6px 6px 0;padding:5px}.card-body{padding:9px}.card-actions .button{min-height:38px}.filters{border-radius:20px}.grid{gap:10px}.detail-media,.detail-info{border-radius:21px}
}
@media(max-width:350px){.hero-inner{grid-template-columns:1fr}.hero-visual{display:none}.navlinks .app{font-size:11px}.hero h1{font-size:35px}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
'''
EXPECTED='48958dfb572de7692773c475e26106eaf8cb61c6a121bab3663a607b81ae088d'
TARGET=Path('/opt/teyza-webshop174/storefront.py')
SERVICE='teyza-organic-discovery.service'
def digest(b):return hashlib.sha256(b).hexdigest()
def require(ok,message):
    if not ok:raise RuntimeError(message)
def patch(source):
    require(MARKER not in source,'Already styled')
    # Limit change to discovery presentation CSS. The rest of the renderer is byte-identical.
    start=source.index('css="""<style>')
    end=source.index('</style>"""',start)
    require('tz .grid' in source[start:end] and 'tz nav' in source[start:end],'Unexpected discovery CSS')
    changed=source[:end]+STYLE+'\n'+source[end:]
    compile(changed,'storefront.py','exec')
    require(changed.replace(STYLE+'\n','',1)==source,'Not presentation-only')
    return changed
def fetch(path):
    require(path.startswith('/products/') and '..' not in path,'Unexpected public route')
    return subprocess.check_output(['curl','--disable','--proto','=https','-fsS','--max-time','30','https://teyza.co.za'+path]).decode()
def feed():
    items=ET.fromstring(fetch('/products/teyza-merchant.xml')).findall('./channel/item')
    g='{http://base.google.com/ns/1.0}'
    result=sorted(tuple(i.findtext(g+k) for k in ['id','price','availability','link','image_link']) for i in items)
    require(result and all(all(r) for r in result) and len({r[0] for r in result})==len(result),'Invalid feed')
    return result
def verify(before):
    home=fetch('/products/')
    require(MARKER in home and 'id="product-search"' in home and 'id="product-sort"' in home and 'Hourly picks first' in home,'Storefront preview not present')
    categories=sorted(set(re.findall(r'href="(/products/category/[a-z0-9-]+/)"',home)))
    require(categories,'No categories')
    for path in categories[:2]:
        require(MARKER in fetch(path),'Category not styled')
    after=feed()
    require(after==before,'Catalogue changed during refresh; check inventory and retry')
    for row in after[:2]:
        doc=fetch(row[3].removeprefix('https://teyza.co.za'))
        require(MARKER in doc and 'Product details' in doc and 'Buy online' in doc,'Detail not styled / Buy action missing')
    print(json.dumps({'products':len(after),'categories':len(categories),'style':'vibrant-v1','idsPricesAvailabilityLinksImagesUnchanged':True}))
def swap(path,bytes_):
    st=path.stat()
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(bytes_);f.flush();os.fsync(f.fileno())
        os.fchown(f.fileno(),st.st_uid,st.st_gid);os.fchmod(f.fileno(),st.st_mode&0o777)
    os.replace(f.name,path)
def restart():subprocess.run(['systemctl','restart',SERVICE],check=True)
def main():
    require(os.geteuid()==0 and sys.argv[1:] in (['install'],['verify']),'Run as root; use install or verify')
    os.umask(0o077)
    with open('/run/teyza-organic-expand.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(TARGET.is_file() and not TARGET.is_symlink() and TARGET.stat().st_uid==0 and not TARGET.stat().st_mode&0o022,'Unsafe renderer')
        original=TARGET.read_bytes()
        baseline=feed()
        if sys.argv[1]=='verify' or MARKER in original.decode():return verify(baseline)
        require(digest(original)==EXPECTED,'Renderer version changed; no files changed. Reconcile with latest deployment.')
        new=patch(original.decode()).encode()
        backup=Path(tempfile.mkdtemp(prefix='teyza-vibrant-',dir='/root'))/TARGET.name
        backup.write_bytes(original)
        try:
            require(TARGET.read_bytes()==original,'Concurrent change; refusing')
            swap(TARGET,new)
            restart()
            verify(baseline)
        except BaseException:
            if TARGET.read_bytes()==new:
                swap(TARGET,original);restart()
            raise
        print('VIBRANT STORE DESIGN VERIFIED. Checkout and public feed unchanged. Private rollback:',backup)
if __name__=='__main__':main()
