"""Website purchase path and free-listing source. No credentials or inbound payment callbacks here."""
import sys,pathlib,re,json,xml.etree.ElementTree as ET,base64
ROOT=pathlib.Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
import expand as e
c=e.c
ORDER='/products/order/'
SOURCE='/products/teyza-merchant.xml'
def ident(i):return 'gg-'+base64.urlsafe_b64encode(bytes.fromhex(i)).decode().rstrip('=')
def money(r):return '%d.%02d'%divmod(r['priceCents'],100)
def feed(rows,pins):
    rss=ET.Element('rss',version='2.0',attrib={'xmlns:g':'http://base.google.com/ns/1.0'})
    ch=ET.SubElement(rss,'channel')
    def tag(node,k,v):ET.SubElement(node,k).text=v
    tag(ch,'title','Teyza Nationwide');tag(ch,'link',c.BASE+'/products/');tag(ch,'description','Products delivered within South Africa')
    for i,r in rows.items():
        item=ET.SubElement(ch,'item')
        for key,v in [('id',ident(i)),('title',r['title'][:150]),('description',r['title']+' — '+r['category']),('link',c.BASE+c.path_for(i,pins)),('image_link',r['imageUrl']),('availability','in_stock'),('price',money(r)+' ZAR'),('product_type',r['category'].replace(' / ',' > ')),('excluded_destination','Shopping_ads'),('excluded_destination','Display_ads')]:tag(item,'g:'+key,v)
    return ET.tostring(rss,encoding='unicode',xml_declaration=True)
def mark(i,r,path):
    product={'@context':'https://schema.org','@type':'Product','name':r['title'],'image':r['imageUrl'],'description':r['title']+' — '+r['category'],'sku':ident(i),'offers':{'@type':'Offer','url':c.BASE+path,'priceCurrency':'ZAR','price':money(r),'availability':'https://schema.org/InStock','seller':{'@type':'Organization','name':'Teyza'}}}
    return '<script type="application/ld+json">'+json.dumps(product).replace('<',r'\u003c')+'</script>'
def link(product=None,label='Buy',extra=''):
    if not product:return '<a class="button" href="#catalogue">Shop online</a>'
    return '<a class="button" href="'+ORDER+product+'/">Buy online</a>'
def order(i,r):
    body=(ROOT/'checkout.html').read_text()
    body=body.replace('terms and returns policy</a>', 'terms</a> and <a target="_blank" rel="noopener" href="/products/returns/">returns policy</a>').replace('Terms and returns</a>', 'Terms</a> · <a href="/products/returns/">Returns and refunds</a>')
    item=''
    if r:
        item='<section class="summary"><img referrerpolicy="no-referrer" alt="" src="'+c.esc(r['imageUrl'])+'"><div><strong>'+c.esc(r['title'])+'</strong><br>'+c.price(r['priceCents'])+' each · Delivery extra</div></section>'
    return c.page('Secure checkout',body.replace('@@ITEM@@',item).replace('@@ID@@',i).replace('@@PRICE@@',str(r['priceCents'] if r else 0)),ORDER,'noindex, nofollow')
def render(path,*args):
    private='noindex, nofollow'
    if path=='/products/returns/':
        return 200,'text/html; charset=utf-8','index, follow',(ROOT/'returns.html').read_text(encoding='utf-8')
    if path=='/robots.txt':
        status,typ,robots,txt=e.render(path)
        return status,typ,robots,txt.replace('Allow: /products/', 'Allow: /returns.html$\nAllow: /products/',1)
    if path==ORDER:return 200,'text/html; charset=utf-8',private,order('',None)
    if path==SOURCE or path.startswith(ORDER):
        try:
            rows,pins,paths,memo=e.snapshot()
            if path==SOURCE:
                if path not in memo:memo[path]=feed(rows,pins)
                return 200,'application/xml; charset=utf-8',private,memo[path]
            m=re.fullmatch(ORDER+'([0-9a-f]{64})/',path)
            if m and m[1] in rows:return 200,'text/html; charset=utf-8',private,order(m[1],rows[m[1]])
            return 404,'text/plain',private,'Item unavailable'
        except (OSError,ValueError,KeyError,TypeError):return 503,'text/plain',private,'Catalogue refreshing'
    status,typ,robots,html=e.render(path)
    if status==200 and path=='/products/':
        html=html.replace('Browse the catalogue and continue in the Teyza app.','Shop online and check delivery to your address.').replace('Buy opens the Teyza app. No payment on this website.','Secure online checkout with Paystack.').replace('<a class="button ghost" href="#catalogue">Browse products</a>','')
    elif status==200 and path.startswith('/products/'):
        try:
            rows,pins,paths,_=e.snapshot();i=paths[path];r=rows[i]
            if c.price(r['priceCents']) not in html:raise ValueError()
            html=html.replace('</head>',mark(i,r,path)+'</head>').replace('<p class="storelinks">','<p><a href="'+c.esc(c.shop_href(i))+'">Open in Teyza app</a></p><p class="storelinks">')
        except (ValueError,KeyError,OSError):return 503,'text/plain',private,'Refresh product'
    return status,typ,robots,html
c.buy_button=link
c.app_notice=lambda:'Sold by Teyza. Order on this website. Delivery varies by basket and address. Standard estimate 3–5 business days. Check your actual fee and dates before payment. <a href="/terms.html">Terms</a> · <a href="/products/returns/">Returns and refunds</a> · <a href="/privacy.html">Privacy</a> · <a href="mailto:support@teyza.co.za">Contact us</a>'
if __name__=='__main__':
    c.render=render
    c.serve()
