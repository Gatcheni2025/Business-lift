import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile
from types import SimpleNamespace
spec=importlib.util.spec_from_file_location('bootstrap',Path(__file__).with_name('run-verified-evidence-bundle.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class TransportTests(unittest.TestCase):
    def test_pinned_archive_and_short_transport(self):
        self.assertLess(len(Path(m.__file__).read_bytes())*4/3+1000,8000)
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);release=root/'release.zip';previous=root/'previous.zip'
            source=b'import sys\nfrom pathlib import Path\nassert Path(sys.argv[1]).stat().st_mode & 0o777 == 0o600\nassert "--recover" in sys.argv\nassert "--apply" in sys.argv\n'
            with zipfile.ZipFile(release,'w') as z:z.writestr(m.MEMBER,source)
            with zipfile.ZipFile(previous,'w') as z:z.writestr('fixture','old')
            digest=lambda path:hashlib.sha256(path.read_bytes()).hexdigest()
            a=SimpleNamespace(bundle=release,expected_sha256=digest(release),previous_bundle=previous,previous_sha256=digest(previous),check_bundle=False,recover=True)
            self.assertEqual(m.launch(a),0)
            a.expected_sha256='0'*64
            with self.assertRaises(ValueError):m.launch(a)
            a.expected_sha256=digest(release);a.previous_sha256='0'*64
            with self.assertRaises(ValueError):m.launch(a)
            a.previous_sha256=digest(previous)
            with zipfile.ZipFile(release,'w') as z:z.writestr('wrong.py','raise Exception()')
            a.expected_sha256=digest(release)
            with self.assertRaises(ValueError):m.launch(a)
if __name__=='__main__':unittest.main()
