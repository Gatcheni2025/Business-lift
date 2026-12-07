import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest,zipfile
ROOT=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('combined',ROOT/'preflight-combined-registration.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class TestArchive(unittest.TestCase):
    def test_real_git_archive(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'m.zip'
            subprocess.run(['git','archive','--format=zip','--output='+str(p),'HEAD',*m.MIGRATIONS],cwd=ROOT.parents[1],check=True,capture_output=True)
            self.assertEqual(m.load(p,hashlib.sha256(p.read_bytes()).hexdigest()),[(ROOT.parents[1]/name).read_text() for name in m.MIGRATIONS])
    def test_reject_unrelated_file(self):
        with tempfile.TemporaryDirectory() as d:
            p=pathlib.Path(d)/'m.zip'
            with zipfile.ZipFile(p,'w') as z:
                for name in m.MIGRATIONS:z.writestr(name,'test')
                z.writestr('other.sql','test')
            with self.assertRaises(RuntimeError):m.load(p,hashlib.sha256(p.read_bytes()).hexdigest())
if __name__=='__main__':unittest.main()
