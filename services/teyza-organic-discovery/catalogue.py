#!/usr/bin/env python3
"""Public-only organic discovery; no commerce API or credentials."""
import datetime as dt, html, json, pathlib, re, urllib.parse, xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
BASE='https://teyza.co.za'
ROOT=pathlib.Path(__file__).resolve().parent
FEED=pathlib.Path('/var/lib/teyza-gadgetgyz-163/public/catalogue.json')
INFO=('/','/download.html')
SCOPE='gadgetgyz_domestic_browse'
ID=re.compile('[a-f0-9]{64}')
SLUG=re.compile('[a-z0-9]+(?:-[a-z0-9]+)*')
def stamp(v):
    if not isinstance(v,str): raise ValueError('timestamp')
    d=dt.datetime.fromisoformat(v.replace('Z','+00:00'))
    if d.tzinfo is None: raise ValueError('timezone')
    return d
def load_allowlist(path=ROOT/'allowlist.json'):
    j=json.loads(path.read_text())
    if not isinstance(j,list) or len(j)!=50: raise ValueError('exactly 50 pinned IDs required')
    found={}
    for x in j:
        if set(x)!= {'id','slug'} or not ID.fullmatch(x['id']) or not SLUG.fullmatch(x['slug']) or len(x['slug'])>100 or x['id'] in found: raise ValueError('allowlist')
        found[x['id']]=x['slug']
    return found
def safe_text(v,limit):
    return isinstance(v,str) and bool(v.strip()) and len(v)<=limit and not any(ord(c)<32 or 127<=ord(c)<160 for c in v)
def safe_image(v):
    if not isinstance(v,str) or len(v)>800: return False
    try: u=urllib.parse.urlsplit(v)
    except ValueError: return False
    return u.scheme=='https' and u.netloc=='gadgetgyz.com' and not u.query and not u.fragment and re.fullmatch(r'/wp-content/uploads/[A-Za-z0-9_./%+()-]+\.(?:jpe?g|png|webp|gif)',u.path,re.I) is not None and '..' not in urllib.parse.unquote(u.path)
def available(feed,pinned,now):
    if feed.get('scope')!=SCOPE or feed.get('checkoutEnabled') is not False or feed.get('orderable') is not False: raise ValueError('scope')
    g,e=stamp(feed['generatedAt']),stamp(feed['validUntil'])
    if not g<=now+dt.timedelta(minutes=2) or not now<e or not g<e<=g+dt.timedelta(minutes=35): raise ValueError('stale feed')
    if not isinstance(feed['entries'],list) or len(feed['entries'])>10000: raise ValueError('entries')
    rows={}; seen=set()
    for r in feed['entries']:
        if not isinstance(r,dict): raise ValueError('row')
        i=r.get('id')
        if not isinstance(i,str) or i not in pinned: continue
        if i in seen: raise ValueError('duplicate pinned ID')
        seen.add(i)
        try:
            if not now<stamp(r['validUntil'])<=e: continue
        except (ValueError,KeyError,TypeError): continue
        if r.get('source')!=SCOPE or r.get('published') is not True or r.get('orderable') is not False or r.get('currency')!='ZAR' or r.get('priceScope')!='item_only_delivery_unconfirmed': continue
        if type(r.get('priceCents')) is not int or not 0<r['priceCents']<=100000000: continue
        if not safe_text(r.get('title'),350) or not safe_text(r.get('category'),300) or not safe_image(r.get('imageUrl')): continue
        rows[i]=r
    return rows
def path_for(i,pinned): return '/products/'+pinned[i]+'-'+i+'/'
def esc(s): return html.escape(str(s),quote=True)
def price(c): return 'R'+format(c//100,',')+'.'+str(c%100).zfill(2)
def page(title,body,path,robots='index, follow'):
    return f'''<!doctype html><html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{esc(title)} | Teyza</title><meta name="robots" content="{robots}"><link rel="canonical" href="{BASE}{esc(path)}"><style>body{{font:16px system-ui,sans-serif;margin:0;color:#10382d;background:#f5f8f6}}header{{background:#124679;color:white;padding:1.4rem 5%}}header a{{color:white}}main{{max-width:1050px;margin:auto;padding:2rem 5%}}a{{color:#075c40}}.grid{{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}}article{{background:white;border-radius:14px;padding:1rem;box-shadow:0 3px 10px #0001}}img{{width:100%;height:210px;object-fit:contain}}.detail img{{height:clamp(240px,55vw,420px)}}.button{{display:inline-block;background:#0b5d4a;color:white;padding:.8rem 1.2rem;border-radius:8px;text-decoration:none}}</style></head><body><header><a href="/">TEYZA</a> · Nationwide catalogue</header><main>{body}</main></body></html>'''
def card(i,r,pinned):
    return f'<article><a href="{path_for(i,pinned)}"><img src="{esc(r["imageUrl"])}" alt="{esc(r["title"])}" loading="lazy" referrerpolicy="no-referrer"><h2>{esc(r["title"])}</h2></a><p>{esc(r["category"])}</p><p><strong>{price(r["priceCents"])}</strong> · Item only</p></article>'
def render(path,pinned,feed_reader=lambda:json.loads(FEED.read_text()),now=None):
    if path=='/robots.txt':
        # Keep all other paths restricted, including private pages and APIs.
        body='User-agent: *\nDisallow: /\n'+''.join('Allow: '+x+'$\n' for x in INFO)+''.join('Allow: '+x+'\n' for x in ('/products/','/assets/app-first.css$', '/assets/app/wordmark-light.svg$','/sitemap.xml$'))+'Sitemap: '+BASE+'/sitemap.xml\n'
        return 200,'text/plain; charset=utf-8','noindex, nofollow',body
    try:
        rows=available(feed_reader(),pinned,now or dt.datetime.now(dt.timezone.utc))
    except (OSError,ValueError,KeyError,TypeError,AttributeError):
        return 503,'text/html; charset=utf-8','noindex, nofollow',page('Catalogue temporarily unavailable','<h1>Catalogue temporarily unavailable</h1><p>Please check back later.</p>','/products/','noindex, nofollow')
    if path=='/sitemap.xml':
        root=ET.Element('urlset',xmlns='http://www.sitemaps.org/schemas/sitemap/0.9')
        for p in [*INFO,*(['/products/'] if rows else []),*(path_for(i,pinned) for i in pinned if i in rows)]:
            ET.SubElement(ET.SubElement(root,'url'),'loc').text=BASE+p
        return 200,'application/xml; charset=utf-8','noindex, nofollow',ET.tostring(root,encoding='unicode',xml_declaration=True)
    def purchase_link(product=None):
        # User-initiated launch only; directory opens Shop, detail opens exact
        # public ID in Shop. No order, charge, basket mutation or auto redirect.
        href='teyza://open/shop'+('?product='+product if product else '')
        return '<p>Prices exclude delivery. Browse these products and check current availability and delivery options in the Teyza app. This website does not accept orders or payment.</p><p><a class="button" href="'+esc(href)+'">Buy</a></p><p>Buy opens the Teyza app. Don’t have the app? <a href="https://play.google.com/store/apps/details?id=com.asiyedriver.asiye">Get it on Google Play</a> · <a href="https://apps.apple.com/za/app/id6827037733">Download on App Store</a> · <a href="/download.html">Other download options</a></p>'
    if path=='/products/' and rows:
        body='<h1>Discover products nationwide</h1>'+purchase_link()+'<section class="grid">'+''.join(card(i,rows[i],pinned) for i in pinned if i in rows)+'</section>'
        return 200,'text/html; charset=utf-8','index, follow',page('Nationwide product catalogue',body,path)
    for i in pinned:
        if path==path_for(i,pinned) and i in rows:
            r=rows[i]
            body=f'<p><a href="/products/">← All products</a></p><article class="detail"><h1>{esc(r["title"])}</h1><img src="{esc(r["imageUrl"])}" alt="{esc(r["title"])}" referrerpolicy="no-referrer"><p>{esc(r["category"])}</p><h2>{price(r["priceCents"])}</h2><p>Item-only listed price, excluding delivery.</p>{purchase_link(i)}<p>Check this product in Shop → Nationwide in the app.</p></article>'
            return 200,'text/html; charset=utf-8','index, follow',page(r['title'],body,path)
    return 404,'text/html; charset=utf-8','noindex, nofollow',page('Product unavailable','<h1>Product not currently available</h1><a href="/products/">Browse current products</a>','/products/','noindex, nofollow')
def serve():
    pinned=load_allowlist()
    class H(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def do_GET(self): self.send()
        def do_HEAD(self): self.send(True)
        def send(self,head=False):
            status,typ,robots,body=render(urllib.parse.urlsplit(self.path).path,pinned)
            b=body.encode()
            self.send_response(status)
            self.send_header('Content-Type',typ);self.send_header('Content-Length',str(len(b)))
            self.send_header('X-Robots-Tag',robots);self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff');self.end_headers()
            if not head:self.wfile.write(b)
    ThreadingHTTPServer(('127.0.0.1',18650),H).serve_forever()
if __name__=='__main__': serve()
