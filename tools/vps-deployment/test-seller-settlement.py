import importlib.util
from pathlib import Path
import unittest
import json
p=Path(__file__).resolve().parent/"prepare-seller-settlement.py"
s=importlib.util.spec_from_file_location("settlement",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class SettlementTests(unittest.TestCase):
    def setUp(self):
        self.p={"id":100,"subaccount_code":"ACCT_synthetic","integration":7,"managed_by_integration":7,
          "domain":"live","currency":"ZAR","active":True,"is_verified":True,"settlement_schedule":"AUTO","product":"collection",
          "bank":123,"settlement_bank":"Fixture Bank","business_name":"Fixture shop","account_name":"Fixture Owner",
          "account_number":"1234567890","percentage_charge":0}
    def verify(self,p=None,number="1234567890",rate="0",key=b"a"*32):
        return m.evidence(self.p if p is None else p,"ACCT_synthetic","Fixture shop","Fixture Owner","Fixture Bank",number,rate,key)
    def test_bank_fields_not_in_record(self):
        result=self.verify()
        self.assertEqual(result["last4"],"7890")
        self.assertEqual(result["commissionBps"],0)
        self.assertEqual(len(result["providerFingerprint"]),64)
        self.assertNotIn("1234567890",json.dumps(result))
        self.assertNotIn("Fixture Owner",json.dumps(result))
        self.assertEqual(result,self.verify())
        self.assertNotEqual(result,self.verify(key=b"b"*32))
    def test_require_exact_live_verified_settlement(self):
        for bad in [{"domain":"test"},{"currency":"NGN"},{"active":False},{"is_verified":False},{"settlement_schedule":"MANUAL"},
          {"managed_by_integration":9},{"business_name":"Other"},{"account_name":"Other"},{"settlement_bank":"Other"},
          {"account_number":"1234567891"},{"percentage_charge":1},{"subaccount_code":"ACCT_other"},{"bank":True},{"product":"other"}]:
            with self.subTest(bad=bad),self.assertRaises(RuntimeError):self.verify({**self.p,**bad})
    def test_bank_fingerprint_same_across_provider_codes(self):
        a=self.verify()
        p={**self.p,"subaccount_code":"ACCT_other","id":101}
        b=m.evidence(p,"ACCT_other","Fixture shop","Fixture Owner","Fixture Bank","1234567890","0",b"a"*32)
        self.assertEqual(a["bankFingerprint"],b["bankFingerprint"])
        self.assertNotEqual(a["providerFingerprint"],b["providerFingerprint"])
    def test_reject_any_nonexact_fee(self):
        for v in ("nan","inf","-1","100.01","0.001",True):
            with self.assertRaises(RuntimeError):m.bps(v)
        self.assertEqual(m.bps("1.25"),125)
    def test_provider_rejects_untrusted_path(self):
        for v in ("../transaction","ACCT_a/transfer","ACCT_a?x=1","SUB_a"):
            with self.assertRaises(RuntimeError):m.provider_get("unused",v)
    def test_sql_quoting(self):
        self.assertEqual(m.literal("O'Neil"),"'O''Neil'")
        with self.assertRaises(RuntimeError):m.literal("a\0b")
if __name__=="__main__":unittest.main()
