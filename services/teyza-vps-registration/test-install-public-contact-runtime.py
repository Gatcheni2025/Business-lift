import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parent
def load(name,file):
    s=importlib.util.spec_from_file_location(name,ROOT/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
m=load('contact','install-public-contact-runtime.py');h=load('csp','fix-pilot-csp.py')
class Contact(unittest.TestCase):
    def test_exact_archive(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'site.zip'
            subprocess.run(['git','archive','--format=zip','--output='+str(p),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
            self.assertEqual(set(m.archive(p,hashlib.sha256(p.read_bytes()).hexdigest())),m.FILES)
    def test_exact_routes_and_notice(self):
        old='server_name teyza.co.za www.teyza.co.za;\nserver_name teyza.co.za www.teyza.co.za;\n    location = '+m.SITE+' { alias '+str(m.PAGE)+'; }\n'+m.BLOCK
        headers={h.CSP:["default-src 'none'; connect-src 'self'; script-src 'self'; frame-ancestors 'none';"],h.COOP:['same-origin'],'strict-transport-security':['max-age=31536000']}
        pilot={h.CSP:["connect-src 'self' "+' '.join(h.AUTH_CONNECT)+";"],h.COOP:['same-origin-allow-popups']}
        updated,target=m.patch_config(old,h,headers,pilot)
        self.assertEqual(updated.count('proxy_pass http://127.0.0.1:8793;'),9)
        self.assertNotIn('/public-evidence/',updated);self.assertEqual(updated.count(m.BLOCK),1)
        self.assertEqual(target[h.COOP],['same-origin-allow-popups'])
        self.assertIn("frame-ancestors 'none';",target[h.CSP][0])
        self.assertIn(b'Contact verification only:',m.patch_page(b'No invitation is required.<div class="notice" id="pilot-notice"'))
        with self.assertRaises(RuntimeError):m.patch_config(updated,h,headers,pilot)
if __name__=='__main__':unittest.main()
