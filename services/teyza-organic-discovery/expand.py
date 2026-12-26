"""Drop-in for the existing, localhost-only discovery service."""
import sys,pathlib,json,datetime as dt,threading,re,xml.etree.ElementTree as ET
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
import catalogue as c
from project import DEST
lock=threading.Lock()
cache=None
base_render=c.render
def snapshot():
    global cache
    with lock:
        st=DEST.stat()
        key=(st.st_ino,st.st_mtime_ns)
        if not cache or cache[0]!=key:
            d=json.loads(DEST.read_text())
            rows=d['items']
            pins={i:r['slug'] for i,r in rows.items()}
            if not pins or any(not c.ID.fullmatch(i) or not c.SLUG.fullmatch(v) for i,v in pins.items()):raise ValueError('unsafe path')
            paths={c.path_for(i,pins):i for i in pins}
            cache=(key,c.stamp(d['until']),rows,pins,paths,{})
        if cache[1]<=dt.datetime.now(dt.timezone.utc):raise ValueError('expired')
        return cache[2:]
def sitemap(rows,paths):
    root=ET.Element('urlset',xmlns='http://www.sitemaps.org/schemas/sitemap/0.9')
    for path in (*c.INFO,'/products/',*paths):
        u=ET.SubElement(root,'url')
        ET.SubElement(u,'loc').text=c.BASE+path
        if path in paths and 'modified' in rows[paths[path]]:
            ET.SubElement(u,'lastmod').text=rows[paths[path]]['modified']
    return ET.tostring(root,encoding='unicode',xml_declaration=True)
# Render a bounded first page. Additional cards stay inert until a filter or page needs them.
def directory(rows,pins):
    layout=c.directory(rows,pins)
    start=layout.index('<article class="product-card"')
    end=layout.index('</section>',start)
    cards=layout[start:end].split('</article>')[:-1]
    shown=48
    return (layout[:start]+''.join(x+'</article>' for x in cards[:shown])+layout[end:]).replace('<div class="empty"', '<template id="rest">'+''.join(x+'</article>' for x in cards[shown:])+'</template><button type="button" class="button" id="more" style="margin-top:20px"'+(' hidden' if len(cards)<=shown else '')+'>Show more products</button><div class="empty"',1).replace('All products are shown. Use your browser’s Find feature to search.','Enable JavaScript for all products and filters.')
c.CSS+='[hidden]{display:none!important}.card-media{background:white;aspect-ratio:1}.card-media img{width:100%;height:100%}'
c.FILTER_JS=c.FILTER_JS.replace("const cards=Array.from(grid.querySelectorAll('.product-card'))","const more=document.getElementById('more'),cards=[...grid.children,...document.getElementById('rest').content.children]").replace("function update(){","let limit=48;more.addEventListener('click',()=>{limit+=48;update(true)});function update(append){if(append!==true)limit=48;grid.replaceChildren();").replace("card.hidden=!show;if(show)n++;grid.append(card)}","if(show&&++n<=limit)grid.append(card)}more.hidden=n<=limit;")

def render(path,*args):
    if path=='/robots.txt':return base_render(path,{})
    plain='text/html; charset=utf-8'
    try:
        rows,pins,paths,memo=snapshot()
        if path=='/sitemap.xml':
            if path not in memo:memo[path]=sitemap(rows,paths)
            return 200,'application/xml; charset=utf-8','noindex, nofollow',memo[path]
        if path=='/products/':
            if path not in memo:memo[path]=c.page('Nationwide product catalogue',directory(rows,pins),path,script=True)
            return 200,plain,'index, follow',memo[path]
        if path in paths:
            i=paths[path];r=rows[i]
            desc=c.esc(r['title']+' · '+c.price(r['priceCents'])+' excluding delivery. In stock at last update. Check delivery and order in the Teyza app.')
            body=c.detail(i,r,pins).replace('Item-only listed price, excluding delivery.','In stock at last update · Delivery calculated separately in the app.')
            doc=c.page(r['title'],body,path).replace('</head>','<meta name="description" content="'+desc+'"></head>')
            return 200,plain,'index, follow',doc
        return 404,plain,'noindex, nofollow',c.page('Product unavailable','<main class="container state-page"><h1>Product not currently available</h1><a href="/products/">Browse current products</a></main>','/products/','noindex, nofollow')
    except (OSError,TypeError,ValueError,KeyError,AttributeError):
        return 503,plain,'noindex, nofollow','Catalogue refresh in progress. Please try again shortly.'
if __name__=='__main__':
    c.render=render
    c.serve()
