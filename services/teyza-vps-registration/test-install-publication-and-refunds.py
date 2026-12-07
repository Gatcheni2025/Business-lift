import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('m',ROOT/'install-publication-and-refunds.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Deploy(unittest.TestCase):
 def test_exact_package(self):
    with tempfile.TemporaryDirectory() as d:
        z=pathlib.Path(d)/'package.zip'
        subprocess.run(['git','archive','--format=zip','--output='+str(z),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
        self.assertEqual(set(m.bundle(z,hashlib.sha256(z.read_bytes()).hexdigest())),m.FILES)
 def test_public_read_only(self):
    old='server_name teyza.co.za www.teyza.co.za;\nserver_name teyza.co.za www.teyza.co.za;\n'+m.BLOCK
    p=m.patch_nginx(old)
    self.assertIn('location = '+m.ROUTE,p)
    self.assertIn('limit_except GET { deny all; }',p)
    self.assertIn('proxy_set_header Authorization "";',p)
    self.assertEqual(p.count(m.BLOCK),1)
    self.assertNotIn('public-evidence/',p)
    with self.assertRaises(RuntimeError):m.patch_nginx(p)
 def test_service_isolation(self):
    p=m.unit(m.PROLE,m.PAY,'/usr/bin/node','/opt/node_modules','paystack-reconciliation-worker.cjs','LoadCredential=paystack-secret:/private/key\n',True)
    self.assertIn('Type=oneshot',p);self.assertIn('User='+m.PROLE,p);self.assertIn('ProtectSystem=strict',p);self.assertNotIn('Restart=on-failure',p)
    l=m.unit(m.LROLE,m.LIST,'/usr/bin/node','/opt/node_modules','approved-listings-runtime.cjs')
    self.assertIn('User='+m.LROLE,l);self.assertNotIn('LoadCredential=',l)
 def test_no_private_data_or_selling(self):
    x={'schema':1,'provider':'teyza_verified','entries':[]}
    self.assertTrue(m.valid_listing_response(x,'spaza'))
    x['entries']=[{'ownerEmail':'private@example.invalid','sellingEnabled':True}]
    self.assertFalse(m.valid_listing_response(x,'spaza'))
 def test_waits_for_nginx_reload_only_on_transient_status(self):
    ok={'schema':1,'provider':'teyza_verified','entries':[]}
    with patch.object(m,'curl',side_effect=[(503,None),(502,None),(200,ok)]) as call,patch.object(m.time,'sleep'):
        m.wait_https()
        self.assertEqual(call.call_count,3)
    with patch.object(m,'curl',return_value=(200,{'entries':[]})) as call:
        with self.assertRaisesRegex(RuntimeError,'INVALID RESPONSE CONTRACT'):m.wait_https()
        self.assertEqual(call.call_count,1)
    with patch.object(m,'curl',return_value=(403,None)) as call,patch.object(m,'reader_diagnostics'):
        with self.assertRaisesRegex(RuntimeError,'HTTP=403'):m.wait_https()
        self.assertEqual(call.call_count,1)
 def test_loopback_rejects_error_before_route(self):
    with patch.object(m,'wait_ready'),patch.object(m,'curl',return_value=(503,None)) as call,patch.object(m,'reader_diagnostics'):
        with self.assertRaisesRegex(RuntimeError,'LOOPBACK FAILED.*HTTP=503'):m.check_loopback()
        self.assertTrue(call.call_args.args[0].startswith('http://127.0.0.1:8794'))
if __name__=='__main__':unittest.main()
