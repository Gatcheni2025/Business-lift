import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
root=Path(__file__).resolve().parents[2]
p=root/'services/teyza-vps-registration'
w=root/'web/app-first/public'
spec=importlib.util.spec_from_file_location('patch',p/'patch-completion-pilot.py')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class PatchTest(unittest.TestCase):
    def test_real_v8_owner_source_anchors_and_syntax(self):
        original=(p/'synthetic-evidence-pilot-gateway.cjs').read_text()
        gateway=m.patch_gateway(original)
        self.assertIn('completionActions',gateway)
        with self.assertRaises(RuntimeError):m.patch_gateway(gateway)
        browser,identity,html=m.patch_browser((w/'js/registration-evidence-location-pilot.mjs').read_text(),(w/'js/registration-identity-pilot.mjs').read_text(),(w/'business-registration-pilot.html').read_text())
        self.assertIn('STEP 8',identity);self.assertIn('?v=9',html);self.assertIn('completionSubmit',browser)
        with tempfile.TemporaryDirectory() as d:
            for name,text in [('gateway.cjs',gateway),('browser.mjs',browser),('identity.mjs',identity)]:
                file=Path(d)/name;file.write_text(text);subprocess.run(['node','--check',str(file)],check=True)
    def test_admin_patch_exact_anchors(self):
        gateway="""const {makeIdentityReview}=require('./owner-intake-service.cjs');
 const ownerIdentityReview=makeIdentityReview(db);
   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){
'/admin/staff-v72-owner-review.js':['app-owner-review.js','text/javascript; charset=utf-8']"""
        app="""function resetVerification(){
 resetOwnerIntake();
if(panel==='business-verification'){loadVerification(0);loadOwnerIntake(0);}"""
        index='<section id="verify-detail" hidden><script src="/admin/staff-v72-owner-review.js"></script>'
        g,a,i=m.patch_admin(gateway,app,index,(p/'admin-completion-pilot-panel.html').read_text(),(p/'admin-completion-pilot-ui.js').read_text())
        self.assertIn('requireAdmin(id)',g);self.assertIn('resetCompletionPilot()',a);self.assertIn('completion-pilot',i)
        with self.assertRaises(RuntimeError):m.patch_admin(g,a,i,'','')
if __name__=='__main__':unittest.main()
