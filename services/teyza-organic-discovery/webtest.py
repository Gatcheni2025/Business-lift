from playwright.sync_api import sync_playwright
import json,datetime as dt,pathlib,re
import storefront as w
from test_policy import checkout_csp
e=w.e
i='a'*64
r=dict(title='Headset <red>',category='Audio',priceCents=97900,slug='headset',imageUrl='https://gadgetgyz.com/wp-content/uploads/test.jpg')
rows={i:r};pins={i:'headset'};detail=w.c.path_for(i,pins)
e.snapshot=lambda:(rows,pins,{detail:i},{})
base=w.c.BASE
assert len(e.ET.fromstring(w.render(w.SOURCE)[3]).findall('channel/item'))==1
assert '979.00 ZAR' in w.render(w.SOURCE)[3]
assert 'application/ld+json' in w.render(detail)[3]
ref='teyza-supplier-10101010-1010-4010-8010-101010101010'
mode='pending'
calls=[]
def mock(route):
 u=route.request.url
 if u.startswith('https://www.gstatic.com/'):
  return route.fulfill(content_type='text/javascript',headers={'Access-Control-Allow-Origin':'*'},body="""export const initializeApp=()=>({}),initializeAuth=()=>({}), onAuthStateChanged=(a,f)=>f({uid:'buyer',emailVerified:true,email:'case@example.invalid',getIdToken:async()=>'fixture',displayName:'Buyer Example'})""")
 if u.startswith('https://checkout.paystack.com/'):return route.fulfill(body='Fake hosted payment')
 if not u.startswith(base):return route.abort()
 if u.endswith('/supplier-checkout'):
  x=route.request.post_data_json;d=x['data'];calls.append(x['action'])
  if x['action']=='quote':
   assert d['address']['phone']=='+27821234567' and d['supplierDataConsent']
   return route.fulfill(json={'ok':True,'quote':dict(quoteId='q',quoteSchema=173,items=[dict(productId=i,quantity=1,approvedUnitCents=97900)],currency='ZAR',payable=True,shippingCents=11200,subtotalCents=97900,totalCents=109100,deliveryService='Economy',estimatedArrivalFrom='2026-12-29',estimatedArrivalTo='2026-12-31',expiresAt=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=3)).isoformat())})
  if x['action']=='checkout173':assert set(d)=={'requestId','quoteId','address'}
  return route.fulfill(json={'ok':True,'payment':dict(reference=ref,orderId='O1',amountCents=109100,currency='ZAR',state='checkout_open' if x['action']=='checkout173' else mode,checkoutUrl='https://checkout.paystack.com/test')})
 status,typ,_,body=w.render(u[len(base):])
 html=body.replace('@@SCRIPT@@',pathlib.Path('checkout.js').read_text())
 headers={'Content-Security-Policy':checkout_csp(html)} if '@@SCRIPT@@' in body else {}
 return route.fulfill(status=status,content_type=typ,body=html,headers=headers)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/tmp/chromium',args=['--no-sandbox'])
 t=b.new_page(viewport=dict(width=375,height=820));t.set_default_timeout(3500);t.route('**/*',mock);t.on('pageerror',lambda e:print(e))
 t.goto(base+detail);t.get_by_text('Buy online').click()
 for k,v in dict(line1='1 Example Street',city='Durban',suburb='Central',phone='082 123 4567',postalCode='4001').items():t.fill('[name='+k+']',v)
 t.select_option('[name=province]','KwaZulu-Natal');t.check('#consent');t.get_by_text('Calculate delivery',exact=True).click()
 t.get_by_text('Total R1091.00').wait_for();assert t.is_disabled('#pay')
 assert t.evaluate('document.documentElement.scrollWidth<=innerWidth')
 t.check('#agree');t.click('#pay');t.wait_for_url('https://checkout.paystack.com/test')
 t.goto(base+w.ORDER);t.get_by_text('Payment is awaiting',exact=False).wait_for();assert not t.is_visible('#retry')
 mode='abandoned';t.click('#verify');t.wait_for_selector('#retry')
 mode='paid';t.click('#retry');t.get_by_text('Payment received.',exact=False).wait_for()
 assert calls.count('checkout173')==1 and not t.is_visible('#pay')
 print('PASS browser: mobile, address, consent, checkout total, single hosted payment, pending guard, late success')
 b.close()
