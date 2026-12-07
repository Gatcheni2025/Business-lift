import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest,io,json,urllib.error,ssl,socket
from contextlib import redirect_stdout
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
 def test_paystack_read_and_sanitized_errors(self):
    key='sk_live_'+'a'*32
    class Response(io.BytesIO):
        status=200
    cases=[
      (200,{'status':True,'data':[]},None),
      (200,{'status':True,'data':[{'domain':'live','private':'fixture-secret'}]},None),
      (200,{'status':True,'data':[{'domain':'test'}]},'TRANSACTION_DOMAIN_NOT_LIVE'),
      (200,{'status':False,'data':[]},'RESPONSE_CONTRACT_INVALID'),
      (401,{'message':'Invalid key fixture-secret'},'KEY_UNAUTHORIZED'),
      (403,{'message':'IP address not whitelisted fixture-secret'},'SOURCE_IP_REJECTED'),
      (403,{'message':'Forbidden fixture-secret'},'ACCESS_FORBIDDEN'),
      (429,{'message':'Too many requests'},'RATE_LIMITED'),
      (302,{'message':'Redirect'},'REDIRECT_DENIED'),
      (503,{'message':'Unavailable'},'PROVIDER_UNAVAILABLE')]
    for status,body,error in cases:
        with self.subTest(status=status,error=error),patch.object(m.urllib.request,'build_opener') as factory,redirect_stdout(io.StringIO()) as out:
            call=factory.return_value.open
            raw=json.dumps(body).encode()
            if status==200:call.return_value=Response(raw)
            else:call.side_effect=urllib.error.HTTPError('https://api.paystack.co/transaction',status,'secret raw error',{},io.BytesIO(raw))
            if error:
                with self.assertRaisesRegex(RuntimeError,error) as ctx:m.verify_key(key)
                self.assertNotIn(key,str(ctx.exception));self.assertNotIn('fixture-secret',str(ctx.exception));self.assertNotIn('secret raw error',str(ctx.exception))
            else:m.verify_key(key)
            self.assertNotIn(key,out.getvalue());self.assertNotIn('fixture-secret',out.getvalue())
            req=call.call_args.args[0]
            self.assertEqual(req.get_method(),'GET')
            self.assertEqual(req.full_url,'https://api.paystack.co/transaction?perPage=1&page=1')
    with patch.object(m.urllib.request,'build_opener') as factory:
        factory.return_value.open.side_effect=urllib.error.URLError(socket.gaierror(-2,'fixture-secret'))
        with self.assertRaisesRegex(RuntimeError,'DNS_FAILURE'):m.verify_key(key)
        factory.return_value.open.side_effect=urllib.error.URLError(ssl.SSLError('fixture-secret'))
        with self.assertRaisesRegex(RuntimeError,'TLS_CERTIFICATE'):m.verify_key(key)
        factory.return_value.open.side_effect=urllib.error.URLError(TimeoutError('fixture-secret'))
        with self.assertRaisesRegex(RuntimeError,'CONNECTION_TIMEOUT'):m.verify_key(key)
    with patch.object(m.urllib.request,'build_opener') as factory:
        with self.assertRaisesRegex(RuntimeError,'KEY_FORMAT_INVALID'):m.verify_key('sk_test_'+'a'*32)
        factory.assert_not_called()
if __name__=='__main__':unittest.main()
