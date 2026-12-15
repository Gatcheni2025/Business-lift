#!/usr/bin/env python3
"""Install distinct, self-hosted licensed marketing photographs.
No changes to authentication, payment, business approval, or real customer photos.
Photos are retrieved from the fixed Pexels CDN IDs in the manifest, not hotlinked.
"""
import argparse, concurrent.futures, fcntl, hashlib, json, os, re, stat, struct, subprocess, tempfile
from pathlib import Path
D=json.loads(r'''{"pages":{"/":"index.html","/business-registration-public.html":"business-registration-public.html","/for-shop-owners.html":"for-shop-owners.html","/how-it-works.html":"how-it-works.html","/download.html":"download.html"},"specs":{"retail-aisle":[4971967,"Gustavo Fring","Shopper choosing groceries in a supermarket",1100,1650],"fashion-boutique":[36730399,"Vitaly Gariev","Customers browsing clothing in a fashion boutique",1200,674],"cafe-customers":[6612716,"Pavel Danilyuk","Customers speaking with a barista at a cafe counter",1200,801],"florist-service":[6720598,"Gustavo Fring","Florist arranging fresh flowers in her workspace",1200,800],"hair-salon":[36441633,"Nasiru othman","Hair braiding service in a salon",1100,1557],"warehouse-team":[4487383,"Tiger Lily","Two warehouse workers handling stock together",1200,800],"auto-repair":[4439588,"Matt Jerome Connor","Mechanic repairing a vehicle in his workshop",1100,1375],"pharmacy":[8657359,"cottonbro studio","Pharmacist helping a customer at a pharmacy counter",1200,800],"registration-tailor":[37409121,"Joaquin Reyes Ramos","Tailor working in a small clothing workshop",1200,900],"owner-florist":[5414319,"Amina Filkins","Florist arranging a bouquet in her flower shop",1100,1650],"how-fashion":[15319245,"Estefania Milazzo","Customer choosing clothing from a store rack",1100,1648],"download-shoppers":[5498236,"Eduardo Soares","Customers shopping in a supermarket aisle",1100,1375]},"patches":{"/":[["<img src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" alt=\"A customer exploring local shopping options on a smartphone\" fetchpriority=\"high\" decoding=\"async\">","<img src=\"/assets/app/teyza-diverse-retail-aisle-4971967.jpg\" width=\"1100\" height=\"1650\" alt=\"Shopper choosing groceries in a supermarket\" fetchpriority=\"high\" decoding=\"async\">"],["<img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" alt=\"A neighbourhood shop owner welcoming a shopper\" decoding=\"async\">","<img src=\"/assets/app/teyza-diverse-fashion-boutique-36730399.jpg\" width=\"1200\" height=\"674\" alt=\"Customers browsing clothing in a fashion boutique\" decoding=\"async\">"],["<img src=\"/assets/app/local-delivery.webp\" width=\"1536\" height=\"1024\" alt=\"Local groceries being delivered\" decoding=\"async\">","<img src=\"/assets/app/teyza-diverse-cafe-customers-6612716.jpg\" width=\"1200\" height=\"801\" alt=\"Customers speaking with a barista at a cafe counter\" decoding=\"async\">"],["<img class=\"p-feature-photo\" src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"Customer using a smartphone to explore shopping\">","<img class=\"p-feature-photo\" src=\"/assets/app/teyza-diverse-florist-service-6720598.jpg\" width=\"1200\" height=\"800\" loading=\"lazy\" decoding=\"async\" alt=\"Florist arranging fresh flowers in her workspace\">"],["<img class=\"p-feature-photo\" src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" loading=\"lazy\" decoding=\"async\" alt=\"Local shop owner serving a customer\">","<img class=\"p-feature-photo\" src=\"/assets/app/teyza-diverse-hair-salon-36441633.jpg\" width=\"1100\" height=\"1557\" loading=\"lazy\" decoding=\"async\" alt=\"Hair braiding service in a salon\">"],["<img class=\"p-feature-photo\" src=\"/assets/app/essentials.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"Goods and groceries for local shops\">","<img class=\"p-feature-photo\" src=\"/assets/app/teyza-diverse-warehouse-team-4487383.jpg\" width=\"1200\" height=\"800\" loading=\"lazy\" decoding=\"async\" alt=\"Two warehouse workers handling stock together\">"],["<img src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"A customer checking local shopping options on a smartphone\" >","<img src=\"/assets/app/teyza-diverse-auto-repair-4439588.jpg\" width=\"1100\" height=\"1375\" loading=\"lazy\" decoding=\"async\" alt=\"Mechanic repairing a vehicle in his workshop\" >"],["<img src=\"/assets/app/essentials.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"Everyday food and grocery essentials for a local shop\" >","<img src=\"/assets/app/teyza-diverse-pharmacy-8657359.jpg\" width=\"1200\" height=\"800\" loading=\"lazy\" decoding=\"async\" alt=\"Pharmacist helping a customer at a pharmacy counter\" >"],["Find what you need, near you.</figcaption>","Groceries and everyday shopping.</figcaption>"],["Meet your local businesses.</figcaption>","Fashion and local retail.</figcaption>"],["Shop your way.</figcaption>","Restaurants and cafés.</figcaption>"],["<h3>Your favourites, nearby.</h3>","<h3>Discover products, near you.</h3>"],["<h3>Your shop. Bigger reach.</h3>","<h3>Your business. Bigger reach.</h3>"],["<h3>Everything starts close to home.</h3>","<h3>Everyday needs, close to home.</h3>"],["Explore participating shop ranges and support the places your community depends on.","Explore local retailers, pharmacies and service businesses. Availability depends on the individual business."],["<div class=\"preview-avatar\"><img src=\"/assets/app/essentials.webp\" alt=\"\" width=\"50\" height=\"50\"></div>","<div class=\"preview-avatar preview-initials\" aria-hidden=\"true\">NM</div>"],["<div class=\"preview-profile-logo\"><img src=\"/assets/app/essentials.webp\" alt=\"\" width=\"60\" height=\"60\"></div>","<div class=\"preview-profile-logo preview-initials\" aria-hidden=\"true\">NM</div>"],["<span class=\"demo-stage-label\">Illustrative app design · Interactive preview</span>","<span class=\"demo-stage-label\">Illustrative app design · Interactive preview</span><p class=\"demo-stage-label\">Website photography illustrates business categories, not actual Teyza listings.</p>"]],"/business-registration-public.html":[["<img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" alt=\"A neighbourhood shop owner welcoming a customer\" decoding=\"async\">","<img src=\"/assets/app/teyza-diverse-registration-tailor-37409121.jpg\" width=\"1200\" height=\"900\" alt=\"Tailor working in a small clothing workshop\" decoding=\"async\">"]],"/for-shop-owners.html":[["<img src=\"/assets/app/spaza-owner.webp\" width=\"1774\" height=\"887\" loading=\"lazy\" decoding=\"async\" alt=\"Owner welcoming customers at a local spaza shop\">","<img src=\"/assets/app/teyza-diverse-owner-florist-5414319.jpg\" width=\"1100\" height=\"1650\" loading=\"lazy\" decoding=\"async\" alt=\"Florist arranging a bouquet in her flower shop\">"]],"/how-it-works.html":[["<img src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" loading=\"eager\" decoding=\"async\" alt=\"Customer exploring local shopping on a mobile phone\">","<img src=\"/assets/app/teyza-diverse-how-fashion-15319245.jpg\" width=\"1100\" height=\"1648\" loading=\"eager\" decoding=\"async\" alt=\"Customer choosing clothing from a store rack\">"]],"/download.html":[["<img src=\"/assets/app/phone-shopping.webp\" width=\"1536\" height=\"1024\" loading=\"lazy\" decoding=\"async\" alt=\"A shopper using their phone to look for nearby local businesses\" >","<img src=\"/assets/app/teyza-diverse-download-shoppers-5498236.jpg\" width=\"1100\" height=\"1375\" loading=\"lazy\" decoding=\"async\" alt=\"Customers shopping in a supermarket aisle\" >"]]},"css":"\n/* TEYZA-DIVERSE-BUSINESS-PHOTOS */\n.p-site .preview-initials{display:grid;place-items:center;background:#dceee4;color:#165c47;font-weight:850;font-size:17px;letter-spacing:-.04em}\n.p-site .p-photo-mosaic img[src*=\"fashion-boutique\"]{object-position:57% center}\n.p-site .p-photo-mosaic img[src*=\"cafe-customers\"]{object-position:60% center}\n.p-site img[src*=\"hair-salon\"]{object-position:50% 35%}\n.p-site img[src*=\"auto-repair\"]{object-position:50% 38%}\n"}''')
BASE='https://teyza.co.za'
SITE=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
CSS='/assets/app-first.css'
PREFIX='/assets/app/'
REG='/business-registration-public.html'
LOCAL=Path('web/app-first/public')
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,timeout=50):
    p=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
    need(p.returncode==0,'Command failed: '+str(args[0])+' '+p.stderr.decode(errors='replace')[-200:])
    return p.stdout
def asset(key):
    return 'teyza-diverse-'+key+'-'+str(D['specs'][key][0])+'.jpg'
def patch_page(route,s,reverse=False):
    pairs=D['patches'][route]
    for old,new in (reversed(pairs) if reverse else pairs):
        if reverse:old,new=new,old
        if s.count(new)==1 and s.count(old)==new.count(old):continue
        need(s.count(old)==1,'Page markup differs: '+route+' '+old[:80])
        s=s.replace(old,new,1)
    return s
def dimensions(raw):
    need(3000<=len(raw)<=1800000 and raw[:3]==b'\xff\xd8\xff' and raw[-2:]==b'\xff\xd9','Not a bounded JPEG')
    i=2
    while i<len(raw)-5:
        need(raw[i]==255,'Invalid JPEG segment')
        while i<len(raw) and raw[i]==255:i+=1
        mark=raw[i];i+=1
        if mark in (0xd8,0xd9,0x01) or 0xd0<=mark<=0xd7:continue
        need(i+2<=len(raw),'Truncated JPEG')
        size=int.from_bytes(raw[i:i+2],'big')
        need(size>=2 and i+size<=len(raw),'Truncated JPEG segment')
        if mark in (0xc0,0xc1,0xc2):
            need(size>=8,'Invalid JPEG dimensions')
            h,w=struct.unpack('>HH',raw[i+3:i+7])
            need(400<=w<=1800 and 250<=h<=2500 and w*h<=4500000,'Unexpected photo dimensions')
            return (w,h)
        if mark==0xda:break
        i+=size
    raise RuntimeError('No supported JPEG frame')
def download(key):
    photo=D['specs'][key][0]
    url='https://images.pexels.com/photos/'+str(photo)+'/pexels-photo-'+str(photo)+'.jpeg?auto=compress&cs=tinysrgb&w=1100'
    b=run(['curl','--disable','--proto','=https','--noproxy','*','-fsS','--max-time','35','--max-filesize','1800000','--retry','1',url],timeout=80)
    wh=dimensions(b)
    return key,b,wh
def photos():
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        rows=list(pool.map(download,D['specs']))
    need(len({hashlib.sha256(b).hexdigest() for _,b,_ in rows})==len(rows),'Duplicate image bytes')
    for key,b,wh in rows:
        print('VERIFIED PHOTO:',asset(key),wh[0],wh[1],hashlib.sha256(b).hexdigest(),flush=True)
    return {key:b for key,b,_ in rows}
def fetch(route):
    result=run(['curl','--disable','--proto','=https','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--silent','--show-error','--max-time','20','-H','Accept-Encoding: identity','-w','\n%{http_code}',BASE+route])
    body,status=result.rsplit(b'\n',1)
    need(status==b'200','Public asset unavailable: '+route+' HTTP '+status.decode())
    need(0<len(body)<4000000,'Unexpected response size: '+route)
    return body
def secure_dir(path):
    path=path.resolve(strict=True);need(path.is_dir(),'Not a directory')
    for p in (path,*path.parents):
        t=p.stat();need(t.st_uid==0 and not t.st_mode&0o022,'Untrusted path '+str(p))
    return path
def trusted(path):
    need(not path.is_symlink(),'Unexpected symbolic link '+str(path))
    p=path.resolve(strict=True);secure_dir(p.parent);s=p.stat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Untrusted file '+str(p))
    return p
def roots(config):
    out=set()
    for m in re.finditer(rb'(?:^|[;{}\n])\s*(?:root|alias)\s+(?:"([^"]+)"|\'([^\']+)\'|([^;\s]+))\s*;',config):
        v=next(x for x in m.groups() if x is not None).decode()
        if v.startswith('/') and '$' not in v:
            p=Path(v)
            if any(p.is_relative_to(Path(q)) for q in ('/var/www','/srv','/opt','/usr/share/nginx/html')):out.add(p)
    return out
def locate(config,route,body):
    rel='index.html' if route=='/' else route[1:]
    candidates=set()
    for root in roots(config):
        for p in ((root/rel,root/Path(rel).name) if root.is_dir() else (root,)):
            if not p.is_file() or p.name!=Path(rel).name:continue
            try:
                q=trusted(p)
                if q.read_bytes()==body:candidates.add(q)
            except (OSError,RuntimeError):pass
    if route==REG:
        p=Path('/opt/teyza-public-registration-site')/rel
        if p.is_file():
            q=trusted(p)
            if q.read_bytes()==body:candidates.add(q)
    need(len(candidates)==1,'No unique trusted served file: '+route)
    return candidates.pop()
def atomic(path,data,meta=None):
    fd,name=tempfile.mkstemp(prefix='.teyza-photo-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchown(f.fileno(),meta.st_uid if meta else 0,meta.st_gid if meta else 0)
            os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode) if meta else 0o644)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)
def test():
    ids=[v[0] for v in D['specs'].values()]
    need(len(ids)==len(set(ids))==12,'Photo identifiers are not unique')
    all_refs=[]
    for route,rel in D['pages'].items():
        s=(LOCAL/rel).read_text()
        need(patch_page(route,s)==s,'Missing updated page '+route)
        original=patch_page(route,s,True)
        need(patch_page(route,original)==s,'Non-idempotent photo patch')
        all_refs+=re.findall(r'src="/assets/app/(teyza-diverse-[^"]+\.jpg)"',s)
    need(sorted(all_refs)==sorted(asset(k) for k in D['specs']),'Duplicated or missing marketing images')
    need('TEYZA-DIVERSE-BUSINESS-PHOTOS' in (LOCAL/'assets/app-first.css').read_text(),'Missing logo and crop styles')
    print('Distinct images across five pages: PASSED',flush=True)
def main(action):
    if action=='test':test();return
    if action=='prepare':
        test()
        for key,b in photos().items():(LOCAL/'assets/app'/asset(key)).write_bytes(b)
        return
    need(os.geteuid()==0,'Run on the Teyza VPS with sudo')
    os.umask(0o077)
    with open('/run/lock/teyza-public-notice.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        config=trusted(SITE.resolve(strict=True)).read_bytes();dump=run(['nginx','-T'])
        need(dump.count(config)==1,'Active Nginx configuration not verified')
        image_dir=secure_dir(locate(config,PREFIX+'wordmark.svg',fetch(PREFIX+'wordmark.svg')).parent)
        plan={}
        for route in list(D['pages'])+[CSS]:
            old=fetch(route);p=locate(config,route,old);s=old.decode('utf8')
            new=(s if 'TEYZA-DIVERSE-BUSINESS-PHOTOS' in s else s+D['css']) if route==CSS else patch_page(route,s)
            plan[route]=(p,old,new.encode(),p.stat())
        need(len({v[0] for v in plan.values()})==len(plan),'Aliased page files')
        downloaded=photos()
        images={}
        for key,b in downloaded.items():
            p=image_dir/asset(key)
            if os.path.lexists(p):
                existing=trusted(p).read_bytes();dimensions(existing)
                need(fetch(PREFIX+p.name)==existing,'Existing photo is not served correctly')
                images[key]=(p,existing,False)
            else:images[key]=(p,b,True)
        need(len({hashlib.sha256(b).hexdigest() for _,b,_ in images.values()})==len(images),'Duplicate final photos')
        print('PREFLIGHT PASSED: 12 different licensed photographs; five verified public pages.',flush=True)
        if action=='preflight':return
        backup=Path(tempfile.mkdtemp(prefix='teyza-diverse-photo-backup-',dir='/root'));changed=[];added=[]
        try:
            need(run(['nginx','-T'])==dump,'Concurrent Nginx change')
            for key,(p,b,new) in images.items():
                if new:
                    need(not os.path.lexists(p),'Concurrent photo file creation')
                    atomic(p,b);added.append(p)
                need(fetch(PREFIX+p.name)==b,'Photo not served: '+p.name)
            for i,(route,(p,old,new,meta)) in enumerate(plan.items()):
                need(p.read_bytes()==old,'Concurrent website modification')
                if old==new:continue
                saved=backup/(str(i)+'-'+p.name);saved.write_bytes(old)
                with (backup/'paths.txt').open('a') as f:f.write(str(saved)+' '+str(p)+'\n')
                atomic(p,new,meta);changed.append(route)
            for route,(p,old,new,meta) in plan.items():need(fetch(route)==new,'Public page verification failed: '+route)
            need(run(['nginx','-T'])==dump,'Unexpected Nginx change')
        except BaseException:
            for route in reversed(changed):
                p,old,new,meta=plan[route];need(p.read_bytes()==new,'Concurrent edit; inspect backup');atomic(p,old,meta)
            for p in reversed(added):p.unlink()
            print('Original website restored. Backup:',backup,flush=True);raise
        print('DIVERSE TEYZA WEBSITE PHOTOS ACTIVE AND VERIFIED.',flush=True)
        print('No authentication, payments or business records changed. Private backup:',backup,flush=True)
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('action',choices=['test','prepare','preflight','install'])
    try:main(a.parse_args().action)
    except Exception as exc:print('STOPPED:',str(exc),flush=True);raise SystemExit(1)
