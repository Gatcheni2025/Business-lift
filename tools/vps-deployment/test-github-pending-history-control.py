import importlib.util, unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("controller",Path(__file__).with_name("teyza-github-pending-history-control.py"))
c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
class HistoryController(unittest.TestCase):
    def test_pinned_sources(self):
        data=c.history_sources(fetch=True)
        old=data["pending-history-baseline"];new=data["pending-history-sql"]
        self.assertNotEqual(c.named_body(old,c.HISTORY_NAMES[0]),c.named_body(new,c.HISTORY_NAMES[0]))
        self.assertIn("pending_legacy_registration_audit",c.named_body(new,c.ELIGIBLE))
        for sig in c.HISTORY_NAMES[1:]:
            self.assertTrue(c.named_body(old,sig))
        self.assertIn(b"pending_legacy_registration_allowed",data["pending-history-bridge"])
    def test_stage_not_remote(self):
        with patch.object(c.os,'geteuid',return_value=0),patch.dict(c.os.environ,{'SUDO_USER':c.USER}):
            with self.assertRaises(RuntimeError):c.stage_pending()
    def test_unknown_function(self):
        with self.assertRaises(RuntimeError):c.catalog_body('unapproved()')
    def test_missing_sql_body(self):
        with self.assertRaises(RuntimeError):c.named_body(b'-- wrong',c.ELIGIBLE)
    def test_delayed_socket_ready(self):
        with patch.object(c,'socket_health',side_effect=[RuntimeError('curl failed (exit 7)'),{'reviewReady':False},{'reviewReady':True}]) as health, patch.object(c,'run',return_value=b'active\n') as run, patch.object(c.time,'sleep') as sleep:
            c.wait_review_ready()
            self.assertEqual(health.call_count,3)
            self.assertEqual(sleep.call_count,2)
            run.assert_called_once_with(['systemctl','is-active','teyza-public-review.service'],timeout=5)
    def test_socket_never_ready(self):
        with patch.object(c,'socket_health',side_effect=RuntimeError('curl failed (exit 7)')),patch.object(c,'run',return_value=b'ActiveState=failed\nResult=exit-code\nExecMainStatus=1\n'),patch.object(c.time,'sleep') as sleep:
            with self.assertRaisesRegex(RuntimeError,'did not become ready'):
                c.wait_review_ready(timeout=0)
            sleep.assert_not_called()
    def test_ready_socket_inactive_service(self):
        with patch.object(c,'socket_health',return_value={'reviewReady':True}),patch.object(c,'run',side_effect=[RuntimeError('systemctl failed (exit 3)'),b'ActiveState=inactive\n']):
            with self.assertRaisesRegex(RuntimeError,'did not become ready'):
                c.wait_review_ready(timeout=0)
if __name__=='__main__':unittest.main()
