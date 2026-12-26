import copy, datetime as dt, json, pathlib, unittest, tempfile, os
import catalogue as c, patch, verify
class Tests(unittest.TestCase):
    def setUp(self):
        self.p=c.load_allowlist()
        self.i=next(iter(self.p));self.path=c.path_for(self.i,self.p)
        self.now=dt.datetime(2026,12,26,10,35,tzinfo=dt.timezone.utc)
        self.row=dict(id=self.i,source=c.SCOPE,title='Acrylic <script>& product',category='Tech',published=True,orderable=False,currency='ZAR',priceCents=16900,priceScope='item_only_delivery_unconfirmed',validUntil='2026-12-26T11:04:00Z',imageUrl='https://gadgetgyz.com/wp-content/uploads/2026/02/1.jpeg')
        self.f=dict(scope=c.SCOPE,checkoutEnabled=False,orderable=False,generatedAt='2026-12-26T10:34:00Z',validUntil='2026-12-26T11:04:00Z',entries=[self.row])
    def render(self,path=None):return c.render(path or self.path,self.p,lambda:self.f,self.now)
    def test_detail(self):
        s,_,r,b=self.render();self.assertEqual((s,r),(200,'index, follow'));self.assertIn('R169.00',b);self.assertIn('&lt;script&gt;&amp;',b);self.assertNotIn('<script>',b);self.assertNotIn('schema.org/Offer',b);self.assertIn('not accept orders or payment',b)
    def test_stale_and_missing(self):
        self.row['validUntil']='2026-12-26T10:34:00Z';self.assertEqual(self.render()[0],404);self.assertNotIn(self.path,self.render('/sitemap.xml')[3]);self.f['validUntil']='2026-12-26T10:34:00Z';self.assertEqual(self.render()[0],503)
    def test_bad_images_and_flags(self):
        for url in ['https://evil.example/a.jpg','https://gadgetgyz.com/wp-content/uploads/x.jpg?token=private','https://gadgetgyz.com/wp-content/uploads/../x.jpg']:
            self.row['imageUrl']=url; self.assertEqual(self.render()[0],404)
        self.f['checkoutEnabled']=True;self.assertEqual(self.render()[0],503)
    def test_duplicate(self):
        self.f['entries'].append(copy.copy(self.row));self.assertEqual(self.render()[0],503)
    def test_robots(self):
        b=self.render('/robots.txt')[3];self.assertIn('Disallow: /',b);self.assertIn('Allow: /products/',b);self.assertNotIn('Allow: /api',b);self.assertNotIn('Allow: /admin',b)
    def test_private_regression_and_robots(self):
        def probe(path):
            return (200,'noindex, nofollow') if path in verify.API else (403,'')
        before=verify.baseline(probe)
        verify.regression(before,probe)
        with self.assertRaises(ValueError):
            verify.regression(before,lambda path:(200,'') if path in verify.API else (403,''))
        with self.assertRaises(ValueError):
            verify.baseline(lambda path:(200,'index, follow'))
        rules=self.render('/robots.txt')[3]
        verify.verify_sitemap_robots(rules,[c.BASE+'/',c.BASE+self.path])
        with self.assertRaises(ValueError):verify.verify_sitemap_robots(rules,[c.BASE+'/admin/'])
        with self.assertRaises(ValueError):verify.verify_sitemap_robots(rules.replace('Allow: /products/','Allow: /'),[c.BASE+self.path])
    def test_private_baseline_gap_fixed_only_after_install(self):
        def before(path):
            return (200,'') if path=='/agent-registration.html' else (200,'noindex, nofollow')
        b=verify.baseline(before)
        with self.assertRaises(ValueError):verify.regression(b,before)
        verify.regression(b,lambda path:(200,'noindex, nofollow'))
    def test_header_inheritance_override(self):
        s='server {\n server_name teyza.co.za;\n add_header X-Robots-Tag "noindex, nofollow" always;\n location = /api/gadgetgyz-catalogue-v1.json { add_header Cache-Control no-store; alias /somewhere; }\n location = /api/supplier-catalogue-v1.json { add_header Cache-Control no-store; alias /supplier; }\n location = /agent-registration.html { add_header X-Frame-Options DENY always; try_files $uri =404; }\n location / {\n add_header Cache-Control no-cache;\n if ($request_method = GET) { add_header X-Content-Type-Options nosniff; }\n try_files $uri =404;\n }\n}\n'
        p=patch.patch(s)
        self.assertIn('location = /api/gadgetgyz-catalogue-v1.json { add_header Cache-Control no-store;',p)
        self.assertIn('location = /api/supplier-catalogue-v1.json { add_header Cache-Control no-store;',p)
        self.assertIn('location = /agent-registration.html {\n        add_header X-Robots-Tag "noindex, nofollow" always;',p)
        self.assertIn('if ($request_method = GET) { add_header X-Content-Type-Options nosniff;',p)
        self.assertIn('location / {\n add_header Cache-Control no-cache;',p)
    def test_exact_active_include_and_shared_ref_rejection(self):
        with tempfile.TemporaryDirectory() as d:
            root=pathlib.Path(d).resolve()
            main=root/'site.conf'; agent=root/'teyza-agent-native-125-location.conf'; other=root/'other.conf'
            agent.write_text('location = /agent-registration.html { add_header X-Frame-Options DENY; try_files $uri =404; }')
            main.write_text('server {\n server_name teyza.co.za;\n add_header X-Robots-Tag "noindex, nofollow" always;\n location = /api/gadgetgyz-catalogue-v1.json { alias /somewhere; }\n include teyza-agent-native-125-location.conf;\n location = / { limit_except GET { deny all; } try_files /index.html =404; }\n location / { limit_except GET { deny all; } try_files $uri $uri.html =404; }\n}\n')
            other.write_text('server { server_name admin.teyza.co.za; }')
            dump='\n'.join('# configuration file '+str(p)+':' for p in (main,agent,other))
            out,q,new=patch.plan(main,dump,root,os.getuid())
            self.assertEqual(q,agent); self.assertIn('add_header X-Robots-Tag "noindex, nofollow" always;',new); self.assertNotIn('location = /agent-registration.html',out)
            other.write_text('server { include teyza-agent-native-125-location.conf; }')
            with self.assertRaises(ValueError):patch.plan(main,dump,root,os.getuid())
    def test_local_header_diagnostics_and_retry(self):
        code,tag=verify.parse_curl_headers('HTTP/2 200\r\nSet-Cookie: private\r\nX-Robots-Tag: index, follow\r\nX-Robots-Tag: noindex, nofollow\r\n\r\n')
        self.assertEqual(code,200);self.assertEqual(verify.classify(tag),'noindex');self.assertNotIn('private',tag)
        attempts=iter([(200,'noindex, nofollow'),(200,'index, follow')])
        verify.await_indexable('/',lambda _:next(attempts),attempts=2,wait=lambda:None)
        with self.assertRaisesRegex(ValueError,'robots=noindex'):verify.await_indexable('/',lambda _:(200,'noindex, nofollow'),attempts=1)
    def test_both_app_cta_modes_directory_and_every_detail(self):
        from unittest.mock import patch
        self.f['entries']=[dict(self.row,id=i) for i in self.p]
        fallbacks=['href="https://play.google.com/store/apps/details?id=com.asiyedriver.asiye">Google Play','href="https://apps.apple.com/za/app/id6827037733">App Store','href="/download.html">Other download options']
        for exact in (False,True):
            with patch.object(c,'EXACT_SHOP_ROUTE',exact):
                status,_,robots,body=self.render('/products/')
                self.assertEqual((status,robots),(200,'index, follow'))
                self.assertEqual(body.count('class="product-card"'),50)
                self.assertEqual(body.count('href="teyza://'),51)
                self.assertIn('href="'+('teyza://open/shop' if exact else 'teyza://open')+'">Buy</a>',body)
                for i in self.p:
                    self.assertIn(c.path_for(i,self.p),body)
                    if exact:self.assertIn('href="teyza://open/shop?product='+i+'">Buy</a>',body)
                for link in fallbacks:self.assertIn(link,body)
                for i in self.p:
                    status,_,robots,detail=self.render(c.path_for(i,self.p))
                    self.assertEqual((status,robots),(200,'index, follow'))
                    href='teyza://open/shop?product='+i if exact else 'teyza://open'
                    self.assertIn('href="'+href+'">Buy</a>',detail)
                    self.assertEqual(detail.count('href="teyza://'),1)
                    for link in fallbacks:self.assertIn(link,detail)
                    self.assertIn('Buy opens the Teyza app.',detail)
                    self.assertIn('This website does not accept orders or payment.',detail)
                    self.assertNotIn('window.location',detail)
                    self.assertNotIn('http-equiv="refresh"',detail)
                self.assertIn('id="product-search"',body)
                self.assertIn('id="product-sort"',body)
                self.assertNotIn('window.location',body)
        self.row['validUntil']='2026-12-26T10:34:00Z';self.f['entries']=[self.row]
        self.assertNotIn('teyza://open',self.render()[3])
    def test_premium_public_verifier_and_sitemap_invariants(self):
        import verify_premium_update as v
        from unittest.mock import patch
        self.f['entries']=[dict(self.row,id=i) for i in self.p]
        paths={c.path_for(i,self.p):i for i in self.p}
        before=(self.render('/robots.txt')[3],self.render('/sitemap.xml')[3])
        for exact in (False,True):
            with patch.object(c,'EXACT_SHOP_ROUTE',exact):
                mode='exact' if exact else 'design'
                b=self.render('/products/')[3]
                _,current=v.inspect_html(b,'/products/',mode,paths)
                self.assertEqual(current,set(paths))
                self.assertEqual((self.render('/robots.txt')[3],self.render('/sitemap.xml')[3]),before)
                i=next(iter(self.p));path=c.path_for(i,self.p)
                self.assertEqual(v.inspect_html(self.render(path)[3],path,mode,paths)[1],{path})
                bad=b.replace('href="'+c.shop_href(i)+'">Buy</a>','href="teyza://wrong">Buy</a>',1)
                with self.assertRaises(ValueError):v.inspect_html(bad,'/products/',mode,paths)
    def test_patch(self):
        s='server {\n server_name teyza.co.za;\n add_header X-Robots-Tag "noindex, nofollow" always;\n location = /api/gadgetgyz-catalogue-v1.json { alias /somewhere; }\n location = /robots.txt {\n default_type text/plain;\n return 200 "User-agent: *\\nDisallow: /\\n";\n }\n location = /agent-registration.html { try_files $uri =404; }\n location / { try_files $uri =404; }\n}\nserver {\n server_name admin.teyza.co.za;\n add_header X-Robots-Tag "noindex, nofollow" always;\n}\n'
        p=patch.patch(s);self.assertEqual(p.count('location = /robots.txt'),1);self.assertIn('$teyza_organic_robots always',p);self.assertIn('server_name admin.teyza.co.za;\n add_header X-Robots-Tag "noindex, nofollow" always;',p);self.assertIn('default "noindex, nofollow"',patch.MAP);self.assertIn('map $request_uri',patch.MAP);self.assertNotIn('$status',patch.MAP)
        with self.assertRaises(ValueError):patch.patch(s.replace('default_type text/plain;','auth_basic restricted;'))
        with self.assertRaises(ValueError):patch.patch(s.replace('location / {','location /products/ {'))
if __name__=='__main__': unittest.main()
