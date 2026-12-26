import json,urllib.request,xml.etree.ElementTree as ET,re,concurrent.futures
base='https://teyza.co.za'
def get(path):
    req=urllib.request.Request(base+path,headers={'User-Agent':'TeyzaStoreCheck/1.0'})
    with urllib.request.urlopen(req,timeout=25) as resp:
        assert resp.status==200 and resp.geturl()==base+path
        return resp.read(16000000).decode(),resp.headers
def check():
    j=json.loads(get('/api/commerce/v1/supplier-checkout')[0])
    assert j['checkoutEnabled'] and j['paymentReconciliation']==174 and j['fulfilmentMode']=='manual' and j['automaticSupplierDebits'] is False
    for q in ['','?cancel=1']:
        b=get('/api/commerce/v1/supplier-return'+q)[0]
        assert 'teyza-web174' in b and 'teyza://open/shop?return=payment' in b and '/products/order/' in b
    products=ET.fromstring(get('/products/teyza-merchant.xml')[0]).findall('channel/item')
    tags={'g':'http://base.google.com/ns/1.0'}
    def value(item,key):return item.findtext('g:'+key,namespaces=tags)
    locs=[l.text for l in ET.fromstring(get('/sitemap.xml')[0]).findall('{*}url/{*}loc')][3:]
    assert len(products)>=50 and len(products)==len(set(locs)) and [value(p,'link') for p in products]==locs
    assert len({value(p,'id') for p in products})==len(products)
    for item in products:
        assert value(item,'availability')=='in_stock' and re.fullmatch(r'[0-9]+\.[0-9]{2} ZAR',value(item,'price'))
    for item in (products[0],products[-1]):
        url=value(item,'link');assert url.startswith(base+'/products/')
        page=get(url[len(base):])[0]
        i=url[-65:-1];assert re.fullmatch('[a-f0-9]{64}',i)
        assert 'href="/products/order/'+i+'/"' in page and 'This website does not accept orders' not in page
        data=json.loads(page.split('<script type="application/ld+json">')[1].split('</script>')[0])
        assert data['offers']['price']+' ZAR'==value(item,'price') and data['offers']['url']==url
        doc,h=get('/products/order/'+i+'/')
        assert 'noindex' in h.get('X-Robots-Tag','') and 'Pay with Paystack' in doc and '@@SCRIPT@@' not in doc and 'firebase-auth.js' in doc
        for csp in h.get_all('Content-Security-Policy',[]):
            if 'script-src' in csp:
                scripts=csp.split('script-src',1)[1].split(';',1)[0]
                if "'unsafe-inline'" not in scripts or not any(x in scripts for x in ['https://www.gstatic.com','https: ',' *']):raise ValueError('Checkout scripts blocked by site policy: '+scripts)
            if 'connect-src' in csp:print('Confirm sign-in connections:',csp.split('connect-src',1)[1].split(';',1)[0])
    print('PASS website checkout, Paystack returns and free feed. Product count:',len(products))
if __name__=='__main__':check()
