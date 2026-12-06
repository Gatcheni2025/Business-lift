import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile
spec=importlib.util.spec_from_file_location('runner',Path(__file__).with_name('run-evidence-location-vps-acceptance.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class AcceptanceGuards(unittest.TestCase):
    def test_only_disposable_database_guard_can_be_changed(self):
        raw=(Path(__file__).with_name('011_pilot_evidence_location.sql')).read_bytes()
        db='teyza_evidence_accept_'+'a'*16
        self.assertEqual(m.migration_for_sandbox(raw,db),raw.decode().replace("current_database()<>'teyza_staff'","current_database()<>'"+db+"'",1))
        for bad in ('teyza_staff','postgres','teyza_evidence_accept_123',db+"';DROP"):
            with self.assertRaises(RuntimeError):m.migration_for_sandbox(raw,bad)
        with self.assertRaises(RuntimeError):m.migration_for_sandbox(b'SELECT 1;',db)
    def test_exact_archive_and_digest(self):
        with tempfile.TemporaryDirectory() as work:
            z=Path(work)/'sample.zip'
            with zipfile.ZipFile(z,'w') as f:
                for name in m.FILES:f.writestr(name,b'fixture')
            h=hashlib.sha256(z.read_bytes()).hexdigest()
            self.assertEqual(set(m.load(z,h)),m.FILES)
            with self.assertRaises(RuntimeError):m.load(z,'0'*64)
            with zipfile.ZipFile(z,'a') as f:f.writestr('unexpected.txt',b'fixture')
            with self.assertRaises(RuntimeError):m.load(z,hashlib.sha256(z.read_bytes()).hexdigest())
if __name__=='__main__':unittest.main()
