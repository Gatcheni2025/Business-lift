import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest,zipfile
ROOT=pathlib.Path(__file__).resolve().parent
def load(name,file):
    s=importlib.util.spec_from_file_location(name,ROOT/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
m=load('public_stage','install-public-registration-stage.py')
h=load('pilot_csp','fix-pilot-csp.py')
class PublicStage(unittest.TestCase):
    def test_exact_archive_and_isolated_routes(self):
        with tempfile.TemporaryDirectory() as folder:
            path=pathlib.Path(folder)/'site.zip'
            subprocess.run(['git','archive','--format=zip','--output='+str(path),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
            src=m.bundle(path,hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(set(src),m.FILES)
            assets=m.public_assets(src)
            self.assertEqual(set(assets),set(m.ASSETS))
            self.assertIn(b'/registration-release/business-registration-form.css',assets['/registration-release/business-registration-real.css'])
            self.assertIn(b'No invitation is required.',assets[m.PAGE])
            self.assertIn(b'/registration-release/js/registration-public-identity.mjs',assets[m.PAGE])
            headers={'content-security-policy':["default-src 'none'; script-src 'self'; connect-src 'none'; frame-ancestors 'none';"],'strict-transport-security':['max-age=31536000']}
            old='server_name teyza.co.za www.teyza.co.za;\nserver_name teyza.co.za www.teyza.co.za;\n'+m.BLOCK
            patched,target=m.patch_config(old,h,headers)
            self.assertEqual(patched.count(m.BLOCK),1)
            self.assertNotIn('proxy_pass',patched)
            self.assertNotIn('/api/registration/v1/public-intake',patched)
            self.assertIn("connect-src 'self';",target[h.CSP][0])
            self.assertEqual(target['cache-control'],['no-store, max-age=0'])
            for route in assets:self.assertEqual(patched.count('location = '+route+' '),1)
            with self.assertRaises(RuntimeError):m.patch_config(patched,h,headers)
    def test_migrations_one_transaction_and_no_login(self):
        statements=[];original=m.db
        try:
            m.db=lambda statement:statements.append(statement)
            src={m.P+x:b'-- fixture' for x in m.MIGRATIONS}
            m.migration(src,False);m.migration(src,True)
            self.assertEqual(len(m.MIGRATIONS),6)
            for statement in statements:
                self.assertTrue(statement.startswith('BEGIN;'))
                self.assertIn('rolcanlogin',statement)
                self.assertEqual(statement.count('-- fixture'),6)
            self.assertTrue(statements[0].endswith('ROLLBACK;\n'))
            self.assertTrue(statements[1].endswith('COMMIT;\n'))
        finally:m.db=original
if __name__=='__main__':unittest.main()
