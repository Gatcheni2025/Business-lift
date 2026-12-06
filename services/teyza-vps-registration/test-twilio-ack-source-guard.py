import importlib.util
from pathlib import Path
import contextlib
import hashlib
import io
import tempfile
import unittest
import zipfile
spec=importlib.util.spec_from_file_location('repair',Path(__file__).with_name('deploy-twilio-ack-recovery.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class SourceGuard(unittest.TestCase):
    def test_matches_exact_archive_bytes_not_assumed_blob_hash(self):
        with contextlib.redirect_stdout(io.StringIO()):
            m.verify_previous('source.cjs',b'known source\n',b'known source\n')
            for altered in (b'known source\r\n',b'changed source\n',b'known source'):
                with self.assertRaisesRegex(RuntimeError,'differs from pinned previous archive'):
                    m.verify_previous('source.cjs',altered,b'known source\n')
    def test_checks_archive_digest_and_exact_members(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'previous.zip'
            with zipfile.ZipFile(path,'w') as z:z.writestr('source.cjs',b'known source\n')
            digest=hashlib.sha256(path.read_bytes()).hexdigest()
            self.assertEqual(m.load(path,digest,{'source.cjs'}),{'source.cjs':b'known source\n'})
            with self.assertRaises(RuntimeError):m.load(path,'0'*64,{'source.cjs'})
            with self.assertRaises(RuntimeError):m.load(path,digest,{'different.cjs'})
if __name__=='__main__':unittest.main()
