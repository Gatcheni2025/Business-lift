import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
import json
p=Path(__file__).resolve().parent/"install-growth-admin.py"
s=importlib.util.spec_from_file_location("growth",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class GrowthAdminTests(unittest.TestCase):
    def test_gateway_keeps_session_guard(self):
        old=b"['/admin/registrations/real/finance'] const id=await auth.session(token);requireAdmin(id);result=await genuineReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
        new=m.patch_gateway(old)
        self.assertEqual(m.patch_gateway(new),new)
        self.assertIn(b"requireAdmin(id)",new)
        for a in m.ACTIONS:self.assertIn(("/admin/registrations/real/"+a).encode(),new)
        with self.assertRaises(RuntimeError):m.patch_gateway(old.replace(b"requireAdmin(id)",b""))
    def test_ui_patch_and_retry(self):
        old=b"function resetRealReview(){ }\nif(!isVerificationAdmin()||$('business-verification').hidden)return;\ncloseRealReviewDialog();organizeRealReviewWorkspace();"
        ui=b"function initGrowthAdmin(){ }"
        new=m.patch_ui(old,ui)
        self.assertIn(b"resetGrowthAdmin();",new)
        self.assertIn(b"organizeRealReviewWorkspace();initGrowthAdmin();",new)
        self.assertEqual(m.patch_ui(new,ui),new)
    def test_paused_or_stale_admission_never_reopens(self):
        a="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
        for before,ready in [({"schema":1,"sell":[],"advertise":[]},"true"),({"schema":1,"sell":[a],"advertise":[]},"false")]:
            with patch.object(m.live,"trusted",return_value=json.dumps(before).encode()),patch.object(m.m,"psql",return_value=ready),patch.object(m.m,"atomic_public") as write:
                m.refresh();write.assert_not_called()
    def test_refresh_only_advertising_from_existing_policy(self):
        a="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";b="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
        before={"schema":1,"sell":[a],"advertise":[]}
        policy={"schema":1,"sell":[b],"advertise":[b]}
        with patch.object(m.live,"trusted",return_value=json.dumps(before).encode()),patch.object(m.m,"psql",side_effect=["true",json.dumps(policy)]),patch.object(m.m,"atomic_public") as write:
            m.refresh()
            self.assertEqual(json.loads(write.call_args.args[1]),{"schema":1,"sell":[a],"advertise":[b]})
    def test_public_probe_has_existing_csrf_headers_private_socket_does_not(self):
        from types import SimpleNamespace
        with patch.object(m.m,"command",return_value=SimpleNamespace(stdout=b'{}\n401')) as command:
            self.assertEqual(m.http("/admin/registrations/real/finance",post=True),(401,b'{}'))
            args=command.call_args.args[0]
            self.assertIn("X-Teyza-Admin: 1",args)
            self.assertIn("Origin: https://admin.teyza.co.za",args)
            self.assertFalse(any(x.startswith("Authorization:") for x in args))
        with patch.object(m.m,"command",return_value=SimpleNamespace(stdout=b'{}\n403')) as command:
            self.assertEqual(m.http("/internal/registration-review/growth-list",post=True,socket=m.SOCKET,invalid=True),(403,b'{}'))
            args=command.call_args.args[0]
            self.assertIn("--unix-socket",args)
            self.assertIn("Authorization: Bearer "+"0"*64,args)
            self.assertFalse(any(x.startswith(("Origin:","X-Teyza-Admin:")) for x in args))
    def test_rate_limit_retries_only_and_does_not_weaken_expected_status(self):
        with patch.object(m.time,"sleep") as sleep,patch.object(m,"http",side_effect=[(429,b''),(401,b'{}')]) as http:
            self.assertEqual(m.checked_admin_probe("/admin/registrations/real/finance",401,post=True),b'{}')
            self.assertEqual(http.call_count,2)
            self.assertEqual([x.args[0] for x in sleep.call_args_list],[2,4])
        for bad in (200,403,404,503):
            with patch.object(m.time,"sleep"),patch.object(m,"http",return_value=(bad,b'')) as http:
                with self.assertRaisesRegex(RuntimeError,"expected HTTP 401, received HTTP "+str(bad)):
                    m.checked_admin_probe("/admin/registrations/real/finance",401,post=True)
                self.assertEqual(http.call_count,1)
        with patch.object(m.time,"sleep"),patch.object(m,"http",return_value=(429,b'')) as http:
            with self.assertRaisesRegex(RuntimeError,"expected HTTP 401, received HTTP 429"):
                m.checked_admin_probe("/admin/registrations/real/finance",401,post=True)
            self.assertEqual(http.call_count,5)
    def test_timer_has_no_network_or_secrets(self):
        raw=m.timer_files()[Path("/etc/systemd/system")/m.SERVICE]
        self.assertIn(b"RestrictAddressFamilies=AF_UNIX",raw)
        self.assertNotIn(b"LoadCredential",raw)
        self.assertIn(b" refresh",raw)
if __name__=="__main__":unittest.main()
