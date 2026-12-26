import unittest
import image_policy as p
class Test(unittest.TestCase):
    def fixture(self):
        return '''server {
 server_name teyza.co.za;
 add_header X-Robots-Tag $teyza_organic_robots always;
 add_header Content-Security-Policy "'''+p.OLD+'''" always;
 location = /api/gadgetgyz-catalogue-v1.json { alias /somewhere; }
 location = / { limit_except GET { deny all; } try_files /index.html =404; }
 location / { limit_except GET { deny all; } try_files $uri $uri.html =404; }
 location ^~ /products/ {
 proxy_pass http://127.0.0.1:18650;
 proxy_connect_timeout 2s;
 }
}
server {
 server_name admin.teyza.co.za;
 add_header Content-Security-Policy "'''+p.OLD+'''" always;
}
'''
    def test_exact_scope(self):
        s=self.fixture(); n,mapped,count=p.transform(s)
        self.assertEqual(n.count('add_header Content-Security-Policy $teyza_organic_image_csp_1 always;'),1)
        self.assertIn('server_name admin.teyza.co.za;\n add_header Content-Security-Policy "'+p.OLD,n)
        self.assertEqual(count,1);self.assertIn('default "'+p.OLD+'"',mapped);self.assertIn('~^/products/ "'+p.NEW+'"',mapped)
        self.assertEqual(p.NEW.replace(' https://gadgetgyz.com/wp-content/uploads/',''),p.OLD)
    def test_multiple_distinct_policies_and_optional_always(self):
        s=self.fixture()
        second=p.OLD.replace("script-src 'self' 'unsafe-inline'","script-src 'self'").replace("img-src 'self' data:","img-src 'self'")
        s=s.replace(' location = /api/', ' add_header content-security-policy "'+second+'"; # preserve comment\n location = /api/',1)
        n,mapped,count=p.transform(s)
        self.assertEqual(count,2)
        self.assertIn('add_header content-security-policy $teyza_organic_image_csp_2; # preserve comment',n)
        self.assertIn('default "'+second+'"',mapped)
        self.assertIn('~^/products/ "'+p.extend_policy(second)+'"',mapped)
        self.assertIn('default "'+p.OLD+'"',mapped)
    def test_identical_duplicate_and_nested_private_unchanged(self):
        s=self.fixture().replace(' location = /api/', ' add_header content-security-policy "'+p.OLD+'" always;\n location = /api/',1)
        n,mapped,count=p.transform(s)
        self.assertEqual(count,2);self.assertEqual(mapped.count('default "'+p.OLD+'"'),2)
        s=self.fixture().replace('alias /somewhere;', '''alias /somewhere;\n add_header Content-Security-Policy "default-src 'none'" always;''')
        n,mapped,count=p.transform(s)
        self.assertEqual(count,1);self.assertIn("default-src 'none'",n)
    def test_unknown_and_ambiguous_rejected(self):
        s=self.fixture()
        with self.assertRaises(ValueError):p.transform(s.replace("img-src 'self' data:;","img-src *;"))
        with self.assertRaises(ValueError):p.transform(s.replace('location = /api/', 'add_header Content-Security-Policy "unknown" always;\n location = /api/'))
        with self.assertRaises(ValueError):p.transform(s.replace('proxy_connect_timeout 2s;','add_header Content-Security-Policy "other" always;'))
        with self.assertRaises(ValueError):p.transform(s.replace('18650','18651'))
if __name__=='__main__':unittest.main()
