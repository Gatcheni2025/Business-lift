import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve().parent/"install-admin-ad-navigation.py"
s=importlib.util.spec_from_file_location("nav",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class NavigationTests(unittest.TestCase):
    def test_release_pins(self):
        for rel,pin in m.PINS.values():self.assertEqual(m.blob((p.parents[2]/rel).read_bytes()),pin)
    def test_separate_menu_and_reset(self):
        old=b"""function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}
function resetRealReview(){resetGrowthAdmin();}
function loadRealReview(){organizeRealReviewWorkspace();initGrowthAdmin();}
function show(panel,title){closeMail();closeContact();if(panel!=='business-verification')resetVerification();for(const id of ['overview','roster','directory','restricted','nbc-management','operations','performance','email-centre','crm','business-verification'])$(id).hidden=id!==panel;if(panel==='business-verification'){loadVerification(0);loadRealReview(0);}}
const menu=[['overview','Dashboard'],['business-verification','Business Verification'],['roster','Staff accounts']];
"""
        suffix=b"// Session-bound Admin growth centre.\nold"
        with patch.object(m,"OLD_UI",m.blob(suffix)):
            new=m.bundle_candidate(old+b"\n"+suffix,b"new")
            self.assertIn(b"['advertising-studio','Advertising Studio']",new)
            self.assertIn(b"'crm','business-verification','advertising-studio'])",new)
            self.assertIn(b"if(panel==='advertising-studio'){initGrowthAdmin();void loadGrowthAdmin();}",new)
            self.assertIn(b"if(panel==='advertising-studio'&&!isVerificationAdmin())return;",new)
            self.assertNotIn(b"organizeRealReviewWorkspace();initGrowthAdmin();",new)
            self.assertTrue(new.endswith(b"new"))
            with self.assertRaises(RuntimeError):m.bundle_candidate(old.replace(b"identity.scope==='full'",b"true")+b"\n"+suffix,b"new")
    def test_versioned_asset_and_index_idempotent(self):
        raw=b"{'/admin/staff-v72-real-review.js':['app-real-review.js','text/javascript; charset=utf-8']}"
        new=m.gateway_candidate(raw);self.assertIn(m.OLD_ROUTE,new);self.assertIn(m.NEW_ROUTE,new);self.assertEqual(m.gateway_candidate(new),new)
        panel=b'<section id="advertising-studio" hidden></section>'
        html=b'<section class="card" id="roster" hidden><script src="/admin/staff-v72-real-review.js"></script>'
        after=m.index_candidate(html,panel);self.assertIn(panel,after);self.assertIn(m.NEW_ROUTE,after);self.assertEqual(m.index_candidate(after,panel),after)
        with self.assertRaises(RuntimeError):m.index_candidate(b"unknown",panel)
if __name__=="__main__":unittest.main()
