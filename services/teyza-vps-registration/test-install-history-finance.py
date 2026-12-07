import hashlib,importlib.util,json,pathlib,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parent
def load(n):
 s=importlib.util.spec_from_file_location(n,ROOT/(n+'.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
m=load('install-history-finance');patch=load('patch-admin-finance')
class Finance(unittest.TestCase):
 def test_bundle(self):
    with tempfile.TemporaryDirectory() as d:
        z=pathlib.Path(d)/'release.zip'
        subprocess.run(['git','archive','--format=zip','--output='+str(z),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
        self.assertEqual(set(m.bundle(z,hashlib.sha256(z.read_bytes()).hexdigest())),m.FILES)
 def test_admin_patch(self):
    g,a,i=patch.patch_admin("routes=['/admin/registrations/real/final-decide']; await auth.session(token);requireAdmin(id);","function resetRealReview(){ }",'<section id="real-business-review" hidden class="panel">',"<p>Finance</p>","// Finance")
    self.assertIn("requireAdmin(id)",g);self.assertIn('/admin/registrations/real/finance',g);self.assertIn('clearTeyzaFinance()',a);self.assertIn('<p>Finance</p>',i)
 def test_registry_contract(self):
    x={'schema':1,'sourceSha256':'a'*64,'sourceReadTime':'fixture','authLookupCompletedAt':'fixture','totals':{'sellerOwners':0,'legacySubscriptionCodes':0},'ownerIds':[],'emails':[],'subjects':[],'places':[],'subscriptionCodes':[],'accounts':[]}
    self.assertEqual(m.validate_registry(json.dumps(x).encode()),x)
    x['totals']['sellerOwners']=1
    with self.assertRaises(RuntimeError):m.validate_registry(json.dumps(x).encode())
if __name__=='__main__':unittest.main()
