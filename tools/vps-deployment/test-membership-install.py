"""Exercise the self-contained release without root, a live database or any customer data."""
from pathlib import Path
from unittest.mock import patch
import runpy, shutil, subprocess, tempfile, unittest

root=Path(__file__).resolve().parents[2]
v=root/'services/teyza-vps-registration'
w=root/'web/app-first/public'
m=runpy.run_path(str(Path(__file__).with_name('install-membership-117.py')))
scope=m['install'].__globals__

class InstallTests(unittest.TestCase):
    def test_packaged_code_and_anchors(self):
        for name,value in m['DATA'].items():
            if isinstance(value,str):
                self.assertEqual(value,(v/name).read_text())
                continue
            content=((w/'js'/name) if name.endswith('mjs') else (w/name) if name.endswith('html') else v/name).read_text()
            baseline=content
            for old,new in reversed(value):
                self.assertEqual(baseline.count(new),1)
                baseline=baseline.replace(new,old,1)
            self.assertEqual(m['patch'](name,baseline.encode()).decode(),content)
            with self.assertRaises(RuntimeError):
                m['patch'](name,(baseline+value[0][0]).encode())
            with self.assertRaises(RuntimeError):
                m['patch'](name,content.encode())
    def test_gateway_with_document_support(self):
        source=(v/'public-evidence-gateway-owner-documents.cjs').read_text()
        before=source
        for old,new in reversed(m['DATA'][m['GATE']]):
            before=before.replace(new,old,1)
        self.assertEqual(m['patch'](m['GATE'],before.encode()).decode(),source)
    def test_unit_and_timer(self):
        if not shutil.which('systemd-analyze'):self.skipTest('No systemd')
        with tempfile.TemporaryDirectory() as tmp:
            paths=[Path(tmp)/m[k].name for k in ('UNIT','TIMER')]
            paths[1].write_text(m['TIMER_TEXT'])
            for key,contents in [('CARDUNIT',m['client_unit'](True)),('MAILUNIT',m['client_unit'](False)),('MAILTIMER',m['TIMER_TEXT'])]:
                file=Path(tmp)/m[key].name
                file.write_text(contents.replace('/usr/bin/node',shutil.which('node')))
                paths.append(file)
            for push in (True,False):
                service=m['unit'](push)
                self.assertEqual('TEYZA_MEMBERSHIP_PUSH=true' in service,push)
                paths[0].write_text(service.replace('/usr/bin/node',shutil.which('node')))
                subprocess.run(['systemd-analyze','verify',*paths],check=True)
    def test_nginx_only_verification_routes(self):
        before=b'limit_req zone=teyza_combined_evidence burst=15 nodelay; limit_conn teyza_combined_evidence_connections 3; location = /api/commerce/v1/payment {'
        after=m['nginx_patch'](before)
        self.assertEqual(after.count(b'location = /membership/card'),3)
        for fragment in [b'access_log off;',b'client_body_in_file_only off;',b'proxy_pass_request_headers off;',b'proxy_set_header X-Paystack-Signature $http_x_paystack_signature;']:
            self.assertEqual(after.count(fragment),3)
        with self.assertRaises(RuntimeError):m['nginx_patch'](after)
        with self.assertRaises(RuntimeError):m['nginx_patch'](before+before)
    def test_database_failure_restores_files_and_never_starts_timer(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)
            backup=d/'backup';backup.mkdir()
            p=d/'fixture.js';p.write_bytes(b'old')
            files=[(p,p.stat(),b'old',b'new')]
            commands=[]
            def fail(commit):
                self.assertTrue(commit)
                self.assertEqual(p.read_bytes(),b'new')
                raise RuntimeError('schema drift')
            fakes={n:d/m[n].name for n in ('WORKER','KEY','UNIT','TIMER','MAILUNIT','MAILTIMER','MAILSCRIPT','CARDUNIT','CARD','PAGE')}
            fakes.update(run=lambda *a:commands.append(a),sql=fail,URLS={},card_health=lambda:None,get=lambda url:b'Verify at R0')
            with patch.dict(scope,fakes),patch('os.chdir'),patch('time.sleep'),patch('tempfile.mkdtemp',return_value=str(backup)):
                with self.assertRaisesRegex(RuntimeError,'schema drift'):
                    m['install'](files,False)
            self.assertEqual(p.read_bytes(),b'old')
            self.assertEqual((backup/p.name).read_bytes(),b'old')
            self.assertFalse(any('enable' in a for a in commands))
            self.assertEqual(set(d.iterdir()),{p,backup})

if __name__=='__main__':unittest.main()
