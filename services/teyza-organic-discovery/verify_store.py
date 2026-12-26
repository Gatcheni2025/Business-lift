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
        import base64,hashlib
        module,=re.findall('<script type="module">(.*?)</script>',doc,re.S)
        token="'sha256-"+base64.b64encode(hashlib.sha256(module.encode()).digest()).decode()+"'"
        policies=h.get_all('Content-Security-Policy',[])
        assert policies,'Missing checkout CSP'
        for csp in policies:
            assert token in csp and "'unsafe-inline'" not in csp.split('script-src ',1)[1].split(';')[0] and "https://www.gstatic.com/firebasejs/12.17.1/" in csp
            assert "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com" in csp
            assert "frame-src https://business-lift-3c19c.firebaseapp.com" in csp
        assert 'identitytoolkit.googleapis.com' not in str(get(url[len(base):])[1])
    print('PASS website checkout, Paystack returns and free feed. Product count:',len(products))
if __name__=='__main__':check()
