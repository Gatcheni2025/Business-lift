import importlib.util,pathlib,unittest
ROOT=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('patch',ROOT/'patch-public-review-admin.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Patch(unittest.TestCase):
    def test_preserves_admin_authentication_and_reset(self):
        g="""const {makeCompletionAdmin}=require('./synthetic-completion-service.cjs');
 const completionReview=makeCompletionAdmin(db);
   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){
'/admin/staff-v72-completion-pilot.js':['app-completion-pilot.js','text/javascript; charset=utf-8']"""
        a="resetOwnerIntake();resetCompletionPilot();\nloadVerification(0);loadOwnerIntake(0);loadCompletionPilot();"
        i='<section id="verify-detail" hidden><script src="/admin/staff-v72-completion-pilot.js"></script>'
        g2,a2,i2=m.patch_admin(g,a,i,(ROOT/'admin-public-review-panel.html').read_text(),(ROOT/'admin-public-review-ui.js').read_text())
        for action in m.ACTIONS:self.assertEqual(g2.count('/admin/registrations/real/'+action+"'"),1)
        self.assertIn('await auth.session(token);requireAdmin(id)',g2)
        self.assertIn('if(!same(await auth.session(token),id))',g2)
        self.assertIn('resetCompletionPilot();resetRealReview();',a2)
        self.assertIn('loadCompletionPilot();loadRealReview(0);',a2)
        self.assertIn('src="/admin/staff-v72-real-review.js"',i2)
        self.assertNotIn('innerHTML',a2)
        with self.assertRaises(RuntimeError):m.patch_admin(g2,a2,i2,'','')
if __name__=='__main__':unittest.main()
