#!/usr/bin/env python3
"""Filesystem-only regression tests; no VPS, database or provider access."""
import importlib.util,os,stat,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('installer',Path(__file__).with_name('install-real-registration-storage.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class RetainedStorage(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.addCleanup(self.t.cleanup)
        self.root=Path(self.t.name)/'root';self.root.mkdir(mode=0o700)
        self.sources={'services/test.cjs':b'fixture'}
        (self.root/'services').mkdir();(self.root/'services').chmod(0o755)
        (self.root/'services/test.cjs').write_bytes(b'fixture');(self.root/'services/test.cjs').chmod(0o644)
        sec=self.root/'private';sec.mkdir(mode=0o700);sec.chmod(0o700)
        (sec/'key.v1').write_bytes(b'x'*32);(sec/'key.v1').chmod(0o600)
        (sec/'runtime.env').write_bytes(b'fixture-env');(sec/'runtime.env').chmod(0o600)
        # Tests run unprivileged on GitHub. Mock only ownership, retain actual
        # file type and mode checks.
        real=Path.lstat
        def root_owned(q):
            st=real(q);v=list(st);v[4]=0;return os.stat_result(v)
        self.mock=patch.object(Path,'lstat',root_owned);self.mock.start();self.addCleanup(self.mock.stop)
    def verify(self):return m.verify_retained(self.root,self.sources,b'fixture-env')
    def test_locked_root_and_key_preserved(self):
        self.assertEqual(self.verify(),0o700)
        self.root.chmod(0o755)
        self.assertEqual(self.verify(),0o755)
        self.assertEqual(stat.S_IMODE((self.root/'private').stat().st_mode),0o700)
        self.assertEqual(stat.S_IMODE((self.root/'private/key.v1').stat().st_mode),0o600)
        self.assertEqual((self.root/'private/key.v1').read_bytes(),b'x'*32)
    def test_drift_rejected(self):
        (self.root/'services/test.cjs').write_bytes(b'drift')
        with self.assertRaisesRegex(RuntimeError,'source differs'):self.verify()
    def test_insecure_key_rejected(self):
        (self.root/'private/key.v1').chmod(0o644)
        with self.assertRaisesRegex(RuntimeError,'permissions'):self.verify()
    def test_extra_file_rejected(self):
        (self.root/'extra').write_bytes(b'')
        with self.assertRaisesRegex(RuntimeError,'Unexpected retained storage files'):self.verify()
    def test_wrong_env_rejected(self):
        (self.root/'private/runtime.env').write_bytes(b'other')
        with self.assertRaisesRegex(RuntimeError,'identity settings differ'):self.verify()
if __name__=='__main__':unittest.main()
