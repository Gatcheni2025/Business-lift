"""No VPS access, credentials, database changes or production operations."""
import importlib.util
import unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("controller",Path(__file__).with_name("teyza-github-approve-control.py"))
c=importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
class ApprovalPlan(unittest.TestCase):
    def setUp(self):
        self.old=b"function resetRealReview(){\n oldReview();\n}\n"
        self.new=b"function resetRealReview(){\n newReview();\n}\n"
    def check_variant(self,live):
        with patch.object(c,"LIVE_ADMIN_BASELINE",c.blob(c.norm(live))):
            after=c.admin_plan(live,self.old,self.new)
            self.assertEqual(after,live.replace(b"oldReview()",b"newReview()"))
            self.assertEqual(c.admin_plan(after,self.old,self.new),after)
            with self.assertRaises(RuntimeError):
                c.admin_plan(live+b"unexpected change",self.old,self.new)
            with self.assertRaises(RuntimeError):
                c.admin_plan(after+b"unexpected change",self.old,self.new)
    def test_plain(self):
        self.check_variant(self.old)
    def test_wrapped_finance(self):
        self.check_variant(b"// wrapper\n"+self.old.replace(b"(){\n",b"(){\n clearTeyzaFinance();\n")+b"// end\n")
    def test_crlf(self):
        self.check_variant(self.old.replace(b"\n",b"\r\n"))
    def test_unknown_source(self):
        with self.assertRaises(RuntimeError):
            c.admin_plan(b"unknown",self.old,self.new)
    def test_ambiguous_source(self):
        live=self.old+self.old
        with patch.object(c,"LIVE_ADMIN_BASELINE",c.blob(live)):
            with self.assertRaises(RuntimeError):
                c.admin_plan(live,self.old,self.new)
    def test_unapproved_fetch(self):
        with self.assertRaises(RuntimeError):
            c.fetch_pinned("unapproved",c.NEW_UI)
    def test_no_remote_stage(self):
        with patch.object(c.os,"geteuid",return_value=0),patch.dict(c.os.environ,{"SUDO_USER":c.USER}):
            with self.assertRaises(RuntimeError):
                c.stage_approve()
    def test_real_pinned_release(self):
        # Fetch only publicly available, fixed-commit source assets; no VPS.
        old=c.fetch_pinned(c.PREVIOUS_RELEASE,c.OLD_UI)
        new=c.fetch_pinned(c.RELEASE,c.NEW_UI)
        self.assertIn(b"Approve",new)
        live=b"// preserved wrapper\n"+old+b"// retained suffix\n"
        with patch.object(c,"LIVE_ADMIN_BASELINE",c.blob(c.norm(live))):
            updated=c.admin_plan(live,old,new)
            self.assertEqual(updated,b"// preserved wrapper\n"+new+b"// retained suffix\n")
            self.assertEqual(c.admin_plan(updated,old,new),updated)
if __name__=="__main__":
    unittest.main()
