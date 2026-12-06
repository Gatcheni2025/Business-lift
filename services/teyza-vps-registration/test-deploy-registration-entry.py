import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('entry',Path(__file__).with_name('deploy-registration-entry.py'))
entry=importlib.util.module_from_spec(spec);spec.loader.exec_module(entry)
class RoutePatchTest(unittest.TestCase):
    def test_exact_route_only(self):
        original='server { server_name teyza.co.za www.teyza.co.za; }\nserver { server_name teyza.co.za www.teyza.co.za;\nroot '+str(entry.ROOT)+';\n    '+entry.BLOCK+'\n}'
        updated=entry.patch_config(original)
        self.assertEqual(updated.replace(entry.ENTRY+'\n    ',''),original)
        self.assertIn(entry.BLOCK,updated)
        with self.assertRaises(RuntimeError):entry.patch_config(updated)
        with self.assertRaises(RuntimeError):entry.patch_config(original.replace(entry.BLOCK,'location / { return 200; }'))
if __name__=='__main__':unittest.main()
