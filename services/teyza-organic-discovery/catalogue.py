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
# Stage 1 is safe for the installed public app. The separate compatible
# native-release update changes only this setting after phone verification.
EXACT_SHOP_ROUTE=False
CSS="""
:root{--navy:#123762;--deep:#0c2748;--emerald:#0b5d4a;--gold:#e5b74f;--mint:#e8f3ee;--paper:#f7f9f7;--ink:#183347;--muted:#586c73;--line:#dfe8e3;--white:#fff}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}a{color:var(--emerald);text-decoration:none}a:hover{text-decoration:underline}a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid var(--gold);outline-offset:3px}button,input,select{font:inherit}button{cursor:pointer}.container{width:min(1320px,calc(100% - 64px));margin:auto}header{background:var(--navy);color:white;border-bottom:4px solid var(--gold)}.nav{display:flex;align-items:center;justify-content:space-between;min-height:76px;gap:24px}.brand{font-size:29px;letter-spacing:.07em;font-weight:850;color:white;line-height:1}.brand-dot{color:var(--gold)}.navlinks{display:flex;align-items:center;gap:27px;font-weight:650;font-size:14px}.navlinks a{color:white}.navlinks .active{border-bottom:2px solid var(--gold);padding:6px 0}.navlinks .app{border:1px solid #ffffff6b;border-radius:999px;padding:10px 16px}.eyebrow{color:var(--emerald);letter-spacing:.13em;font-size:11px;font-weight:800;text-transform:uppercase;display:flex;align-items:center;gap:8px}.eyebrow:before{content:"";width:22px;height:3px;border-radius:3px;background:var(--gold)}.hero{background:linear-gradient(115deg,#e3f0e9 0%,#f2f7f3 60%,#dcece5 100%);overflow:hidden;border-bottom:1px solid var(--line)}.hero-inner{display:grid;grid-template-columns:1.1fr .9fr;align-items:center;gap:40px;padding:52px 0;min-height:330px}.hero h1{font-size:clamp(42px,5vw,72px);font-weight:850;letter-spacing:-.064em;color:var(--deep);line-height:1.04;margin:12px 0 18px}.hero p{color:#415c62;max-width:510px;margin:0 0 22px;font-size:17px}.hero-actions{display:flex;align-items:center;gap:15px;flex-wrap:wrap}.hero .hero-disclaimer{font-size:12px;margin:12px 0 0;max-width:none}.hero .storelinks{font-size:12px;margin:4px 0 0;max-width:none}.button{display:inline-flex;align-items:center;justify-content:center;gap:10px;padding:12px 20px;background:var(--emerald);color:white;border:1px solid var(--emerald);border-radius:999px;line-height:1.2;font-weight:750;text-decoration:none;white-space:nowrap}.button:hover{background:#084c3d;text-decoration:none}.button:after{content:"";width:6px;height:6px;border-top:2px solid currentColor;border-right:2px solid currentColor;transform:rotate(45deg)}.button.ghost{color:var(--emerald);background:white;border-color:var(--line)}.button.ghost:after{content:none}.hero-visual{position:relative;min-height:250px;display:grid;place-items:center}.hero-visual:before{content:"";position:absolute;inset:0 3%;border-radius:45% 55% 47% 53%;background:linear-gradient(130deg,#c6e0d3 0%,#f5faf7 82%)}.hero-product{position:relative;width:min(345px,88%);padding:18px 18px 14px;background:white;border-radius:26px;box-shadow:0 22px 45px #12376218;transform:rotate(-2deg);color:var(--ink);display:block}.hero-product:hover{text-decoration:none}.hero-product img{display:block;width:100%;height:190px;object-fit:contain}.hero-product span{display:block;font-size:13px;font-weight:700;padding-top:8px;border-top:1px solid var(--line);line-height:1.35}.hero-tag{position:absolute;left:4%;bottom:4%;background:var(--navy);color:white;border-radius:999px;font-size:12px;font-weight:700;padding:9px 14px;box-shadow:0 5px 12px #12376222}.shop{padding:34px 0 54px}.shop-header{display:flex;justify-content:space-between;align-items:end;gap:20px;margin-bottom:24px}.shop-header h2{font-size:30px;letter-spacing:-.035em;line-height:1.2;margin:0 0 4px;color:var(--deep)}.shop-header p{margin:0;color:var(--muted);font-size:14px}.sortline{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:13px}.sortline select{border:1px solid var(--line);border-radius:10px;background:white;padding:9px 12px;color:var(--ink);min-width:145px}.shop-layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:24px;align-items:start}.filters{background:white;border:1px solid var(--line);border-radius:16px;padding:16px}.filters summary{list-style:none;cursor:pointer;font-weight:800;color:var(--deep);display:flex;justify-content:space-between;padding:2px 0 8px}.filters summary::-webkit-details-marker{display:none}.filters summary:after{content:"+";color:var(--emerald)}.filters[open] summary:after{content:"−"}.filter-label{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:13px 0 7px}.searchbox{width:100%;border:1px solid var(--line);background:var(--paper);border-radius:10px;padding:10px 11px;font-size:14px;color:var(--ink)}.filter-list{display:grid;gap:5px;margin-top:5px}.filter-button{width:100%;text-align:left;display:flex;justify-content:space-between;gap:5px;align-items:center;padding:10px 8px;background:none;border:1px solid transparent;border-radius:10px;font-size:13px;line-height:1.3;color:var(--ink)}.filter-button:hover{background:var(--mint)}.filter-button[aria-pressed="true"]{background:var(--mint);border-color:#cce4d9;color:var(--emerald);font-weight:750}.filter-count{font-size:11px;color:var(--muted);flex:0 0 auto}.filter-reset{display:block;background:none;border:0;color:var(--emerald);font-size:13px;font-weight:700;padding:12px 5px 2px}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.product-card{min-width:0;display:flex;flex-direction:column;background:white;border:1px solid var(--line);border-radius:16px;overflow:hidden;transition:box-shadow .2s,border-color .2s}.product-card:hover{border-color:#b6d6c7;box-shadow:0 9px 24px #1237620a}.product-card[hidden]{display:none}.card-media{display:block;margin:10px 10px 0;border-radius:12px;background:#f5f7f6;padding:10px;aspect-ratio:4/3;overflow:hidden}.card-media img{display:block;width:100%;height:100%;object-fit:contain}.card-body{display:flex;flex-direction:column;padding:13px 14px 14px;flex:1}.card-category{font-size:10px;letter-spacing:.025em;color:var(--muted);font-weight:650;line-height:1.3;min-height:13px;margin-bottom:5px}.card-title{font-size:15px;line-height:1.38;letter-spacing:-.015em;font-weight:750;color:var(--deep);margin:0 0 11px;overflow-wrap:anywhere}.card-title a{color:inherit}.card-price{color:var(--emerald);font-weight:850;font-size:20px;line-height:1.1;margin-top:auto;letter-spacing:-.035em}.price-note{color:var(--muted);font-size:11px;margin:4px 0 12px}.card-actions{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center}.card-actions .button{padding:10px 12px;font-size:13px}.detail-link{font-size:12px;font-weight:700;white-space:nowrap}.empty{padding:32px;background:white;border-radius:16px;border:1px solid var(--line);text-align:center}.notice{margin-top:24px;color:var(--muted);font-size:13px;line-height:1.55}.notice a{font-weight:700}.detail-wrap{padding:28px 0 54px}.crumbs{font-size:13px;color:var(--muted);display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:24px}.crumbs a{font-weight:700}.detail{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:40px;align-items:start}.detail-media{border:1px solid var(--line);background:white;border-radius:22px;padding:26px;min-height:430px;display:grid;place-items:center}.detail-media img{width:100%;max-height:480px;height:auto;object-fit:contain;display:block}.detail-info{background:white;border:1px solid var(--line);border-radius:22px;padding:28px}.detail-info h1{font-size:clamp(28px,3vw,42px);line-height:1.15;letter-spacing:-.045em;color:var(--deep);margin:12px 0 14px;overflow-wrap:anywhere}.category-full{color:var(--muted);font-size:13px}.detail-price{font-size:36px;font-weight:850;color:var(--emerald);line-height:1.2;margin:22px 0 0;letter-spacing:-.04em}.detail-info .price-note{font-size:13px;margin:4px 0 18px}.detail-info .button{width:100%;font-size:16px;padding:15px 22px}.detail-info .notice{background:var(--mint);border-radius:12px;padding:15px;margin-top:14px;color:#38564c}.storelinks{font-size:13px;color:var(--muted);line-height:1.65;margin:13px 0 0}.storelinks a{font-weight:700}.detail-back{display:inline-flex;margin-top:24px;font-weight:700}.site-footer{background:var(--deep);color:#cfdce8;border-top:4px solid var(--gold);padding:34px 0}.footer-inner{display:flex;justify-content:space-between;align-items:start;gap:24px}.footer-inner .brand{font-size:24px}.footer-inner p{font-size:13px;margin:8px 0 0;color:#cfdce8}.footer-links{display:flex;gap:20px;flex-wrap:wrap}.footer-links a{color:white;font-size:13px;font-weight:700}.state-page{min-height:45vh;padding:55px 0}
@media(max-width:1100px){.shop-layout{grid-template-columns:205px minmax(0,1fr)}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:760px){.container{width:calc(100% - 32px)}.nav{min-height:66px;gap:12px}.brand{font-size:24px}.navlinks{gap:12px;font-size:12px}.navlinks .app{padding:8px 10px}.hero-inner{grid-template-columns:1fr;gap:16px;padding:32px 0;min-height:0}.hero h1{font-size:46px;margin:8px 0 12px}.hero p{font-size:15px;margin-bottom:16px}.hero-visual{display:none}.shop{padding:23px 0 34px}.shop-header{align-items:center;margin-bottom:15px;gap:8px}.shop-header h2{font-size:23px}.shop-header p{font-size:12px}.sortline{font-size:11px;gap:4px}.sortline select{font-size:12px;min-width:0;padding:8px 6px}.shop-layout{grid-template-columns:1fr;gap:13px}.filters{padding:12px 14px}.filters summary{padding:0}.filters:not([open]){padding:12px 14px}.filter-list{grid-template-columns:repeat(2,minmax(0,1fr))}.grid{gap:10px}.card-media{margin:7px 7px 0;padding:6px}.product-card{border-radius:13px}.card-body{padding:9px}.card-category{font-size:9px}.card-title{font-size:13px;margin-bottom:8px}.card-price{font-size:17px}.price-note{font-size:10px;margin:4px 0 8px}.card-actions{grid-template-columns:1fr;gap:5px}.card-actions .button{padding:8px 8px;font-size:12px}.detail-link{text-align:center;font-size:11px}.notice{margin-top:18px}.detail-wrap{padding:18px 0 35px}.crumbs{font-size:12px;margin-bottom:15px}.detail{grid-template-columns:1fr;gap:14px}.detail-media{min-height:0;padding:20px;border-radius:16px}.detail-media img{max-height:300px}.detail-info{padding:19px;border-radius:16px}.detail-info h1{font-size:28px}.detail-price{font-size:30px;margin-top:16px}.site-footer{padding:24px 0}.footer-inner{flex-direction:column;gap:15px}}@media(max-width:370px){.navlinks .active{display:none}.hero h1{font-size:38px}.hero-actions{gap:9px}.hero-actions .button{padding:11px 15px}.sortline>label{display:none}.card-title{font-size:12px}}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto;transition:none}}
"""
FILTER_JS="""
(()=>{const search=document.getElementById('product-search'),sort=document.getElementById('product-sort'),grid=document.getElementById('product-grid'),count=document.getElementById('result-count'),empty=document.getElementById('no-results'),filters=document.getElementById('product-filters'),reset=document.getElementById('filter-reset');if(!grid||!search||!sort)return;const cards=Array.from(grid.querySelectorAll('.product-card')),buttons=Array.from(filters.querySelectorAll('[data-category]'));let selected='';if(window.matchMedia('(max-width:760px)').matches)filters.open=false;function update(){const q=search.value.trim().toLocaleLowerCase();let n=0;const ordered=cards.slice();if(sort.value==='price-asc')ordered.sort((a,b)=>Number(a.dataset.price)-Number(b.dataset.price));if(sort.value==='price-desc')ordered.sort((a,b)=>Number(b.dataset.price)-Number(a.dataset.price));if(sort.value==='name')ordered.sort((a,b)=>a.dataset.title.localeCompare(b.dataset.title));for(const card of ordered){const show=(!selected||card.dataset.category===selected)&&(!q||(card.dataset.title+' '+card.dataset.fullCategory).toLocaleLowerCase().includes(q));card.hidden=!show;if(show)n++;grid.append(card)}count.textContent=n+' of '+cards.length+' products';empty.hidden=n!==0;for(const button of buttons)button.setAttribute('aria-pressed',String(button.dataset.category===selected))}for(const button of buttons)button.addEventListener('click',()=>{selected=button.dataset.category;update()});search.addEventListener('input',update);sort.addEventListener('change',update);reset.addEventListener('click',()=>{selected='';search.value='';sort.value='featured';update()});update()})();
"""
def shop_href(product=None):
    if not EXACT_SHOP_ROUTE:return 'teyza://open'
    return 'teyza://open/shop'+('?product='+product if product else '')
def buy_button(product=None,label='Buy',extra=''):
    return f'<a class="button{extra}" href="{esc(shop_href(product))}">{esc(label)}</a>'
def store_links():
    return '<p class="storelinks">Download Teyza: <a href="https://play.google.com/store/apps/details?id=com.asiyedriver.asiye">Google Play</a> · <a href="https://apps.apple.com/za/app/id6827037733">App Store</a> · <a href="/download.html">Other download options</a></p>'
def app_notice():
    discovery='Open Shop to check the selected product.' if EXACT_SHOP_ROUTE else 'Open Shop → Nationwide and search for the product by name.'
    return 'Buy opens the Teyza app. '+discovery+' This website does not accept orders or payment. Prices exclude delivery; check current availability and delivery options in the Teyza app.'
def page(title,body,path,robots='index, follow',script=False):
    js='<script>'+FILTER_JS+'</script>' if script else ''
    return f'<!doctype html><html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{esc(title)} | Teyza</title><meta name="robots" content="{robots}"><link rel="canonical" href="{BASE}{esc(path)}"><style>{CSS}</style></head><body><header><div class="container nav"><a class="brand" href="/">TEYZA<span class="brand-dot">.</span></a><nav class="navlinks" aria-label="Main navigation"><a class="active" href="/products/">Nationwide</a><a class="app" href="/download.html">Get the app</a></nav></div></header>{body}<footer class="site-footer"><div class="container footer-inner"><div><a class="brand" href="/">TEYZA<span class="brand-dot">.</span></a><p>Discover. Shop. Support local.</p></div><div class="footer-links"><a href="/">Home</a><a href="/products/">Nationwide</a><a href="/download.html">Get the app</a></div></div></footer>{js}</body></html>'
def category_root(r):return r['category'].split(' / ',1)[0].strip()
def card(i,r,pinned):
    cat=category_root(r);url=path_for(i,pinned)
    return f'<article class="product-card" data-title="{esc(r["title"])}" data-category="{esc(cat)}" data-full-category="{esc(r["category"])}" data-price="{r["priceCents"]}"><a class="card-media" href="{url}"><img src="{esc(r["imageUrl"])}" alt="{esc(r["title"])}" loading="lazy" referrerpolicy="no-referrer"></a><div class="card-body"><p class="card-category">{esc(cat)}</p><h3 class="card-title"><a href="{url}">{esc(r["title"])}</a></h3><div class="card-price">{price(r["priceCents"])}</div><p class="price-note">Item only · delivery excluded</p><div class="card-actions">{buy_button(i)}<a class="detail-link" href="{url}">Details</a></div></div></article>'
def directory(rows,pinned):
    from collections import Counter
    categories=Counter(category_root(r) for r in rows.values())
    buttons=f'<button type="button" class="filter-button" data-category="" aria-pressed="true">All products <span class="filter-count">{len(rows)}</span></button>'
    for k,v in sorted(categories.items()):
        buttons+=f'<button type="button" class="filter-button" data-category="{esc(k)}" aria-pressed="false">{esc(k)} <span class="filter-count">{v}</span></button>'
    featured=next((i for i in pinned if i in rows and 'bag' in rows[i]['title'].lower()),next(i for i in pinned if i in rows))
    r=rows[featured]
    hero=f'<section class="hero"><div class="container hero-inner"><div><div class="eyebrow">Nationwide shop</div><h1>All products</h1><p>Discover everyday essentials and useful finds, all in one place. Browse the catalogue and continue in the Teyza app.</p><div class="hero-actions">{buy_button(label="Buy")}<a class="button ghost" href="#catalogue">Browse products</a></div><p class="hero-disclaimer">Buy opens the Teyza app. No payment on this website.</p>{store_links()}</div><div class="hero-visual"><a class="hero-product" href="{path_for(featured,pinned)}"><img src="{esc(r["imageUrl"])}" alt="{esc(r["title"])}" referrerpolicy="no-referrer"><span>{esc(r["title"])}</span></a></div></div></section>'
    content=f'<main class="container shop" id="catalogue"><div class="shop-header"><div><h2>Explore the catalogue</h2><p id="result-count" aria-live="polite">{len(rows)} products</p></div><div class="sortline"><label for="product-sort">Sort by</label><select id="product-sort"><option value="featured">Catalogue order</option><option value="price-asc">Price: low to high</option><option value="price-desc">Price: high to low</option><option value="name">Name: A–Z</option></select></div></div><div class="shop-layout"><details class="filters" id="product-filters" open><summary>Filters</summary><label class="filter-label" for="product-search">Search products</label><input class="searchbox" type="search" id="product-search" placeholder="Search catalogue"><div class="filter-label">Categories</div><div class="filter-list">{buttons}</div><button type="button" class="filter-reset" id="filter-reset">Clear filters</button><noscript><p>All products are shown. Use your browser’s Find feature to search.</p></noscript></details><div><section class="grid" id="product-grid" aria-label="Products">{"".join(card(i,rows[i],pinned) for i in pinned if i in rows)}</section><div class="empty" id="no-results" hidden>No products match your filters. Try a different search or clear the filters.</div><p class="notice">{app_notice()}</p>{store_links()}</div></div></main>'
    return hero+content
def detail(i,r,pinned):
    return f'<main class="container detail-wrap"><nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span>›</span><a href="/products/">Nationwide</a><span>›</span><span>{esc(category_root(r))}</span></nav><article class="detail"><div class="detail-media"><img src="{esc(r["imageUrl"])}" alt="{esc(r["title"])}" referrerpolicy="no-referrer"></div><div class="detail-info"><div class="eyebrow">Nationwide product</div><h1>{esc(r["title"])}</h1><p class="category-full">{esc(r["category"])}</p><div class="detail-price">{price(r["priceCents"])}</div><p class="price-note">Item-only listed price, excluding delivery.</p>{buy_button(i)}<p class="notice">{app_notice()}</p>{store_links()}</div></article><a class="detail-back" href="/products/">← Back to all products</a></main>'
def render(path,pinned,feed_reader=lambda:json.loads(FEED.read_text()),now=None):
    if path=='/robots.txt':
        body='User-agent: *\nDisallow: /\n'+''.join('Allow: '+x+'$\n' for x in INFO)+''.join('Allow: '+x+'\n' for x in ('/products/','/assets/app-first.css$', '/assets/app/wordmark-light.svg$','/sitemap.xml$'))+'Sitemap: '+BASE+'/sitemap.xml\n'
        return 200,'text/plain; charset=utf-8','noindex, nofollow',body
    try:
        rows=available(feed_reader(),pinned,now or dt.datetime.now(dt.timezone.utc))
    except (OSError,ValueError,KeyError,TypeError,AttributeError):
        return 503,'text/html; charset=utf-8','noindex, nofollow',page('Catalogue temporarily unavailable','<main class="container state-page"><h1>Catalogue temporarily unavailable</h1><p>Please check back later.</p></main>','/products/','noindex, nofollow')
    if path=='/sitemap.xml':
        root=ET.Element('urlset',xmlns='http://www.sitemaps.org/schemas/sitemap/0.9')
        for p in [*INFO,*(['/products/'] if rows else []),*(path_for(i,pinned) for i in pinned if i in rows)]:
            ET.SubElement(ET.SubElement(root,'url'),'loc').text=BASE+p
        return 200,'application/xml; charset=utf-8','noindex, nofollow',ET.tostring(root,encoding='unicode',xml_declaration=True)
    if path=='/products/' and rows:
        return 200,'text/html; charset=utf-8','index, follow',page('Nationwide product catalogue',directory(rows,pinned),path,script=True)
    for i in pinned:
        if path==path_for(i,pinned) and i in rows:
            r=rows[i]
            return 200,'text/html; charset=utf-8','index, follow',page(r['title'],detail(i,r,pinned),path)
    return 404,'text/html; charset=utf-8','noindex, nofollow',page('Product unavailable','<main class="container state-page"><h1>Product not currently available</h1><a href="/products/">Browse current products</a></main>','/products/','noindex, nofollow')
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
