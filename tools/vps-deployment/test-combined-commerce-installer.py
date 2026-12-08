import importlib.util
import subprocess
import unittest
from pathlib import Path

here=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",here/"install-combined-commerce-locked.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class InstallerTests(unittest.TestCase):
    def test_pins_and_migration_boundaries(self):
        base=here.parents[1]/"services/teyza-vps-registration"
        self.assertEqual(len(m.FILES),15)
        for file,sha in m.FILES.items():
            data=(base/file).read_bytes()
            self.assertEqual(m.blob(data),sha,file)
            if file.endswith(".sql"):
                body=m.migration_body(data)
                self.assertNotIn("\nCOMMIT;",body)
        with self.assertRaises(RuntimeError):m.migration_body(b"BEGIN;\nSELECT 1;\nCOMMIT;\nCOMMIT;\n")
        with self.assertRaises(RuntimeError):m.migration_body(b"SELECT 1;")
    def test_units_are_locked_no_secret_and_no_environment_override(self):
        base=here.parents[1]/"services/teyza-vps-registration"
        files={"commerce/"+u:(base/"commerce"/u).read_bytes() for u in m.UNITS}
        units=m.units(files,Path("/opt/teyza/runtime/node-v22/bin/node"),Path("/opt/teyza/node_modules"))
        for name,body in units.items():
            s=body.decode()
            self.assertIn("Environment=NODE_PATH=/opt/teyza/node_modules",s)
            self.assertIn("ExecStart=/opt/teyza/runtime/node-v22/bin/node ",s)
            self.assertNotIn("EnvironmentFile=",s)
            self.assertNotIn("LoadCredential=",s)
            self.assertNotIn("ENABLED=true",s)
            self.assertNotIn("ACCEPTED=true",s)
    def test_selling_is_separate(self):
        self.assertNotEqual(m.HISTORICAL_PLAN,m.SELLING_PLAN)
        self.assertEqual(m.SELLING_PLAN,"PLN_jh46mc7utp2v2kh")
if __name__=="__main__":unittest.main()
