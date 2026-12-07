import hashlib, importlib.util, pathlib, subprocess, tempfile, unittest, zipfile
ROOT=pathlib.Path(__file__).resolve().parent
def load(name,file):
    s=importlib.util.spec_from_file_location(name,ROOT/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
m=load('real_site','stage-real-registration-site.py')
h=load('pilot_csp','fix-pilot-csp.py')
class SiteTest(unittest.TestCase):
    def setUp(self):
        self.old='server_name teyza.co.za www.teyza.co.za;\nserver_name teyza.co.za www.teyza.co.za;\n'+m.BLOCK
        self.headers={'content-security-policy':["default-src 'none'; script-src 'self' https://www.gstatic.com; connect-src 'self' https://identitytoolkit.googleapis.com; frame-ancestors 'none';"],'strict-transport-security':['max-age=31536000'],'x-content-type-options':['nosniff']}
    def test_static_only(self):
        patched,target=m.patch_config(self.old,h,self.headers)
        self.assertEqual(patched.count(m.BLOCK),1)
        for route in m.ASSETS:self.assertEqual(patched.count('location = '+route+' '),1)
        self.assertNotIn(m.PREFIX,patched);self.assertNotIn('proxy_pass',patched);self.assertNotIn(m.SOCKET,patched)
        self.assertIn("connect-src 'self';",target[h.CSP][0]);self.assertNotIn('identitytoolkit',target[h.CSP][0])
        self.assertEqual(target['strict-transport-security'],['max-age=31536000'])
        self.assertEqual(target['cache-control'],['no-store, max-age=0'])
    def test_real_git_archive(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'site.zip'
            subprocess.run(['git','archive','--format=zip','--output='+str(path),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
            with zipfile.ZipFile(path) as z:self.assertTrue(any(x.is_dir() for x in z.infolist()))
            data=m.bundle(path,hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(set(data),m.FILES)
            for name,content in data.items():self.assertEqual(content,(ROOT.parents[1]/name).read_bytes())
    def test_reject_unexpected_archive_entries(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'site.zip'
            for extra in ('unexpected/','../outside/','extra.txt',next(iter(m.FILES))):
                with zipfile.ZipFile(path,'w') as z:
                    for name in m.FILES:z.writestr(name,b'fixture')
                    # Duplicate, traversal, and unrelated entries must fail.
                    import warnings
                    with warnings.catch_warnings():
                        warnings.simplefilter('ignore',UserWarning)
                        z.writestr(extra,b'' if extra.endswith('/') else b'fixture')
                with self.assertRaises(RuntimeError):m.bundle(path,hashlib.sha256(path.read_bytes()).hexdigest())
    def test_reject_symlink_member(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'site.zip'
            with zipfile.ZipFile(path,'w') as z:
                for i,name in enumerate(sorted(m.FILES)):
                    entry=zipfile.ZipInfo(name)
                    entry.create_system=3
                    entry.external_attr=(0o120777 if i==0 else 0o100644)<<16
                    z.writestr(entry,b'fixture')
            with self.assertRaises(RuntimeError):m.bundle(path,hashlib.sha256(path.read_bytes()).hexdigest())
    def test_reject_existing_routes_and_unknown_config(self):
        for old in (self.old+'\nlocation = '+m.PAGE+' {}',self.old+'\n'+m.PREFIX,'unexpected'):
            with self.assertRaises(RuntimeError):m.patch_config(old,h,self.headers)
        with self.assertRaises(RuntimeError):m.patch_config(self.old,h,{})
if __name__=='__main__':unittest.main()
