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
    def test_timer_has_no_network_or_secrets(self):
        raw=m.timer_files()[Path("/etc/systemd/system")/m.SERVICE]
        self.assertIn(b"RestrictAddressFamilies=AF_UNIX",raw)
        self.assertNotIn(b"LoadCredential",raw)
        self.assertIn(b" refresh",raw)
if __name__=="__main__":unittest.main()
