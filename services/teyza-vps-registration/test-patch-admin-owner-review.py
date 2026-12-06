import importlib.util
from pathlib import Path
import unittest
import subprocess
import tempfile
root=Path(__file__).parent
spec=importlib.util.spec_from_file_location('patch',root/'patch-admin-owner-review.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class OwnerReviewPatchTest(unittest.TestCase):
    def test_installed_source_anchors(self):
        gateway="""const {makeVerification}=require('./verification.cjs');
function fixture(db){
 const verification=makeVerification(db);
 const assets={'/admin/staff-v72-verification.js':['app-verification.js','text/javascript; charset=utf-8']};
 return async function(req,token){
 let result;
 if(false){
   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){
 }
 return result;
 };}
"""
        app="""function show(panel){if(panel==='business-verification')loadVerification(0);}
function resetVerification(){}
"""
        index='<script src="/admin/staff-v72-verification.js"></script>\n<section id="verify-detail" hidden></section>'
        result=module.patch_sources(gateway,app,index,(root/'admin-owner-review-panel.html').read_text(),(root/'admin-owner-review-ui.js').read_text())
        self.assertIn("requireAdmin(id)",result['gateway.cjs'])
        self.assertIn("'list',await jsonBody(req)",result['gateway.cjs'])
        self.assertNotIn('release_new',result['gateway.cjs'])
        self.assertIn('resetOwnerIntake();',result['app-owner-review.js'])
        self.assertIn('loadOwnerIntake(0);',result['app-owner-review.js'])
        self.assertIn('owner-identity-review',result['index.html'])
        self.assertIn('staff-v72-owner-review.js',result['index.html'])
        self.assertIn("td.textContent=value",result['app-owner-review.js'])
        with tempfile.TemporaryDirectory() as td:
            for name in ('gateway.cjs','app-owner-review.js'):
                path=Path(td)/name;path.write_text(result[name])
                subprocess.run(['node','--check',str(path)],check=True)
        with self.assertRaises(RuntimeError):
            module.patch_sources(gateway.replace('makeVerification(db)','wrong(db)'),app,index,'','')

if __name__=='__main__':unittest.main()
