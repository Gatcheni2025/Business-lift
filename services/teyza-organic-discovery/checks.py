import datetime as dt,hashlib,sys,pathlib,json,tempfile
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parent))
import catalogue as c,project,expand as e
now=dt.datetime.now(dt.timezone.utc)
ms=int(now.timestamp()*1000)
stop=now+dt.timedelta(minutes=20)
f=dict(schema=1,scope=c.SCOPE,currency='ZAR',checkoutEnabled=False,orderable=False,entries=[],generatedAt=now.isoformat(),validUntil=stop.isoformat())
s=dict(start=ms,end=ms+1200000,products=[])
a=dict(schema=170,currency='ZAR',generatedAt=now.isoformat(),validUntil=(now+dt.timedelta(minutes=5)).isoformat(),entries=[])
for n in range(1876):
    sku='private-'+str(n)
    i=hashlib.sha256(('gadgetgyz-public\0'+sku).encode()).hexdigest()
    title='Example <script> '+str(n)
    f['entries'].append(dict(id=i,title=title,source=c.SCOPE,published=True,orderable=False,category='Electronics',currency='ZAR',priceScope='item_only_delivery_unconfirmed',priceCents=10000,imageUrl='https://gadgetgyz.com/wp-content/uploads/test.jpg',validUntil=f['validUntil']))
    s['products'].append(dict(id=i,sku=sku,stock=12,title=title,price=10000,fingerprint='f'*64))
    a['entries'].append(dict(id=i,regular=10000,approvedRegular=10001,sale=10001,marginVerified=True,minimumBps=700))
def build(old={}):return project.build(c,f,s,a,now,old)
data=build()
assert len(data['items'])==1876 and 'private-' not in json.dumps(data)
with tempfile.TemporaryDirectory() as tmp:
    e.DEST=pathlib.Path(tmp)/'items.json'
    def put(d):
        e.DEST.write_text(json.dumps(d));e.cache=None
    put(data)
    paths=list(e.snapshot()[2])
    grid=e.render('/products/')[3];assert grid.count('class="product-card"')==1876 and grid.split('<template')[0].count('class="product-card"')==48
    assert len(e.ET.fromstring(e.render('/sitemap.xml')[3]))==1879
    for p in paths:
        status,_,robots,html=e.render(p)
        assert status==200 and robots=='index, follow' and 'R100.01' in html and c.BASE+p in html and '<script>' not in html
    a['entries'][0]['sale']=9600;s['products'][1]['stock']=0;a['entries'][2]['marginVerified']=False
    d=build(data['items']);put(d)
    assert e.render(paths[1])[0]==404 and e.render(paths[2])[0]==404 and 'R96.00' in e.render(paths[0])[3]
    assert e.render('/sitemap.xml')[3].count('<lastmod>')==1 and paths[1] not in e.render('/sitemap.xml')[3]
    d['until']=now.isoformat();put(d)
    assert e.render('/sitemap.xml')[0]==503 and e.render(paths[0])[0]==503
    assert e.render('/robots.txt')[0]==200
    a['entries'].append(a['entries'][0])
    try:build()
    except ValueError:pass
    else:raise AssertionError('duplicate')
print('PASS: 1876 simulated pages, sitemap, approved prices, stock removal, expired data, duplicate IDs and escaping')
