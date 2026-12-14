"""Offline release and routing checks. No production credentials or hosts."""
from pathlib import Path
import hashlib
import re
import runpy
import unittest

HERE = Path(__file__).resolve().parent
BASE = HERE.parents[1] / 'services/teyza-vps-registration/benefits'
installer = runpy.run_path(str(HERE/'install-local-benefits.py'))

class InstallChecks(unittest.TestCase):
    def test_release(self):
        self.assertRegex(installer['REF'],r'^[0-9a-f]{40}$')
        self.assertEqual(set(installer['PINS']),{'actions.cjs','server.cjs','schema.sql'})
        for name,pin in installer['PINS'].items():
            self.assertEqual(hashlib.sha256((BASE/name).read_bytes()).hexdigest(),pin)
        body=(BASE/'schema.sql').read_bytes().strip()
        self.assertTrue(body.endswith(b'COMMIT;'))
        self.assertEqual(body.count(b'COMMIT;'),1)
        self.assertNotRegex(body.decode().lower(),r'(drop\s+(schema|table|role)|alter\s+table\s+teyza_registration|insert\s+into\s+teyza_registration)')
    def test_nginx(self):
        create=installer['site_config']
        sample=b'server {\n    location = /business-growth.html { }\n    location = /api/commerce/v1 { }\n}\n'
        result=create(sample)
        self.assertIn(b'proxy_pass http://127.0.0.1:18813;',result)
        self.assertEqual(result.count(b'location ^~ /local/'),1)
        self.assertEqual(re.sub(rb'location \^~ /local/ \{[^}]*\}\s*',b'',result),sample)
        for bad in [b'',sample*2,result]:
            with self.assertRaises(RuntimeError):
                create(bad)
    def test_isolation(self):
        unit=installer['unit']('/bin/node','/opt/modules','fixture')
        self.assertIn('User=teyza_local_api',unit)
        self.assertIn('ProtectSystem=strict',unit)
        self.assertNotIn('PAYSTACK',unit)
        self.assertNotIn('teyza_commerce_api',unit)

if __name__=='__main__':
    unittest.main()
