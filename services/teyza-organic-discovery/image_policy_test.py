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
        s=self.fixture(); n=p.transform(s)
        self.assertEqual(n.count('add_header Content-Security-Policy $teyza_organic_image_csp always;'),1)
        self.assertIn('server_name admin.teyza.co.za;\n add_header Content-Security-Policy "'+p.OLD,n)
        self.assertIn('default "'+p.OLD+'"',p.MAP);self.assertIn('~^/products/ "'+p.NEW+'"',p.MAP)
        self.assertEqual(p.NEW.replace(' https://gadgetgyz.com/wp-content/uploads/',''),p.OLD)
    def test_unknown_and_duplicate_rejected(self):
        s=self.fixture()
        with self.assertRaises(ValueError):p.transform(s.replace("img-src 'self' data:;","img-src *;"))
        with self.assertRaises(ValueError):p.transform(s.replace('location = /api/', 'add_header Content-Security-Policy "unknown" always;\n location = /api/'))
        with self.assertRaises(ValueError):p.transform(s.replace('proxy_connect_timeout 2s;','add_header Content-Security-Policy "other" always;'))
        with self.assertRaises(ValueError):p.transform(s.replace('18650','18651'))
if __name__=='__main__':unittest.main()
