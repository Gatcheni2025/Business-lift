import importlib.util,pathlib,unittest
root=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('cutover',root/'prepare-combined-cutover.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Cutover(unittest.TestCase):
    def fixture(self):
        c=m.contact;h=m.headers
        old='server_name teyza.co.za www.teyza.co.za;\nserver_name teyza.co.za www.teyza.co.za;\n    location = '+c.SITE+' { alias '+str(c.PAGE)+'; }\n'+c.BLOCK
        public={h.CSP:["default-src 'none'; connect-src 'self'; script-src 'self'; frame-ancestors 'none';"],h.COOP:['same-origin'],'strict-transport-security':['max-age=31536000']}
        pilot={h.CSP:["connect-src 'self' "+' '.join(h.AUTH_CONNECT)+";"],h.COOP:['same-origin-allow-popups']}
        return old,public,pilot
    def test_exact_routes_and_private_boundaries(self):
        old,public,pilot=self.fixture()
        result,target=m.route_plan(old,public,pilot)
        self.assertEqual(result.count('proxy_pass http://127.0.0.1:8793;'),9)
        self.assertEqual(result.count('proxy_pass http://unix:'+m.SOCKET+':;'),20)
        self.assertEqual(result.count(m.contact.BLOCK),1)
        self.assertEqual(result.count('proxy_request_buffering off;'),1)
        self.assertNotIn('/internal/listing-verification/',result)
        self.assertNotIn('payment.sock',result)
        self.assertNotIn('review.sock',result)
        self.assertIn("frame-ancestors 'none';",target[m.headers.CSP][0])
        for action in m.EVIDENCE:self.assertIn('location = '+m.PREFIX+action+' {',result)
        with self.assertRaises(RuntimeError):m.route_plan(result,public,pilot)
    def test_socket_permission_and_config_separation(self):
        p=m.service_plan()
        self.assertIn('Group=teyza_evidence_proxy',p['evidence.conf'])
        self.assertIn('RuntimeDirectoryMode=0750',p['evidence.conf'])
        self.assertNotIn('LoadCredential',p['evidence.conf'])
        self.assertNotIn('teyza_checkout_socket',p['evidence.conf'])
        self.assertIn('LoadCredential=paystack-secret:',p['payment.conf'])
        self.assertIn('EnvironmentFile=/etc/teyza/combined-registration/contact-activation.env',p['contact.conf'])
        for f in ('contact.conf','evidence.conf','review.conf'):
            for flag in m.FLAGS:self.assertIn(flag+'=true',p[f])
        self.assertNotIn('listing-billing.timer','\n'.join(p.values()))
if __name__=='__main__':unittest.main()
