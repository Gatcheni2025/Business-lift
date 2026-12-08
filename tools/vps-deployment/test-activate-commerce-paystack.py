import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve().parent/"activate-commerce-paystack.py"
s=importlib.util.spec_from_file_location("activate",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class ActivationTests(unittest.TestCase):
    def test_exact_eligible_ids(self):
        a="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"
        x={"schema":1,"sell":[a],"advertise":[]}
        self.assertEqual(m.policy(x),x)
        for bad in [{**x,"sell":[a,a]},{**x,"advertise":["invalid"]},{**x,"secret":"bad"},{**x,"schema":2}]:
            with self.assertRaises(RuntimeError):m.policy(bad)
    def test_ad_admission_requires_verified_public_location(self):
        for required in ["commerce_growth_clearance","revoked_at IS NULL","commerce_listing_active","legacy_review_registry","finance_provider_snapshot","locationPublicationConsent","mapPublicationPending","latitude","longitude"]:
            self.assertIn(required,m.POLICY_SQL)
    def test_moderator_requires_exact_uuid_and_positive_result(self):
        with patch.object(m.m,"psql",return_value="SET\ntrue") as f:
            m.publish_ad("aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa")
            self.assertIn("SET ROLE teyza_commerce_moderator",f.call_args.args[0])
            with self.assertRaises(RuntimeError):m.publish_ad("';DROP TABLE example;")
            self.assertEqual(f.call_count,1)
        with patch.object(m.m,"psql",return_value="SET\nfalse"):
            with self.assertRaises(RuntimeError):m.publish_ad("aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa")
if __name__=="__main__":unittest.main()
