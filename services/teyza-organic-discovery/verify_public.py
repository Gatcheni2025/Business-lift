from pathlib import Path
import sys,urllib.request,xml.etree.ElementTree as ET
sys.path.insert(0,str(Path(__file__).resolve().parent))
import expand as e
c=e.c
def get(path):
    url=c.BASE+path
    req=urllib.request.Request(url,headers={'User-Agent':'TeyzaCatalogueCheck/1.0'})
    with urllib.request.urlopen(req,timeout=18) as res:
        assert res.status==200 and res.geturl()==url
        if path.startswith('/products/'):
            robots=','.join(res.headers.get_all('X-Robots-Tag',[])).lower()
            assert 'noindex' not in robots and 'index' in robots
        return res.read(16000000).decode()
rows,pins,paths,_=e.snapshot()
locations=[u.text for u in ET.fromstring(get('/sitemap.xml')).findall('{*}url/{*}loc')]
assert len(set(locations))==len(locations) and set(locations)=={c.BASE+p for p in [*c.INFO,'/products/',*paths]}
robots=get('/robots.txt')
assert 'Disallow: /\n' in robots and 'Allow: /products/' in robots and 'Allow: /api' not in robots and 'Allow: /admin' not in robots
assert get('/products/').count('class="product-card"')==len(rows)
for path in list(paths)[::max(1,len(paths)//4)][:4]:
    body=get(path)
    assert 'rel="canonical" href="'+c.BASE+path+'"' in body and c.price(rows[paths[path]]['priceCents']) in body
print('Verified HTTPS sitemap URLs:',len(locations),'Product pages:',len(paths),'Original URLs active:',len(set(c.load_allowlist())&set(rows)))
