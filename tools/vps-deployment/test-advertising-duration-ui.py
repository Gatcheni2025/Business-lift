import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve().parent/"install-advertising-duration-ui.py"
s=importlib.util.spec_from_file_location("duration",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class AdvertisingTests(unittest.TestCase):
    def test_weekly_plan_is_separate_and_exact(self):
        p={"name":m.PLAN_NAME,"plan_code":"PLN_weekly","domain":"live","amount":2900,"currency":"ZAR","interval":"weekly","is_archived":False,"invoice_limit":None}
        self.assertEqual(m.check_weekly(p),"PLN_weekly")
        for bad in [{"amount":9900},{"interval":"monthly"},{"plan_code":m.m.SELLING_PLAN},{"is_archived":True},{"invoice_limit":5}]:
            with self.assertRaises(RuntimeError):m.check_weekly({**p,**bad})
        self.assertIsNone(m.matches([]))
        self.assertEqual(m.matches([p]),p)
        with self.assertRaises(RuntimeError):m.matches([p,p])
    def test_no_payment_operations_allowed(self):
        for method,route in [("POST","/subscription"),("POST","/transaction/initialize"),("PUT","/plan/PLN_old"),("DELETE","/plan/PLN_old"),("POST","/plan")]:
            with self.assertRaises(RuntimeError):m.api("unused",method,route)
    def test_inventory_must_be_complete(self):
        p={"name":"Existing","plan_code":"PLN_existing"}
        valid={"data":[p],"meta":{"total":1,"pageCount":1,"page":1}}
        with patch.object(m,"api",return_value=valid):self.assertEqual(m.inventory("unused"),[p])
        with patch.object(m,"api",return_value={**valid,"meta":{"total":2,"pageCount":1,"page":1}}):
            with self.assertRaises(RuntimeError):m.inventory("unused")
    def test_rate_limit_retry_requires_exact_expected_status(self):
        with patch.object(m.time,"sleep") as wait,patch.object(m.m,"http_probe",side_effect=[(429,b""),(429,b""),(403,b'{}')]) as probe:
            self.assertEqual(m.checked_probe("/api/commerce/v1/location",403,True,"POST","{}","https://example.invalid"),b'{}')
            self.assertEqual(probe.call_count,3)
            self.assertEqual([c.args[0] for c in wait.call_args_list],[2,4,8])
        with patch.object(m.time,"sleep"),patch.object(m.m,"http_probe",return_value=(429,b"")) as probe:
            with self.assertRaisesRegex(RuntimeError,"expected HTTP 403, received HTTP 429"):
                m.checked_probe("/api/commerce/v1/location",403,True,"POST","{}","https://example.invalid")
            self.assertEqual(probe.call_count,5)
        for bad in (200,401,404,503):
            with patch.object(m.time,"sleep"),patch.object(m.m,"http_probe",return_value=(bad,b"")) as probe:
                with self.assertRaisesRegex(RuntimeError,"expected HTTP 403, received HTTP "+str(bad)):
                    m.checked_probe("/api/commerce/v1/location",403,True,"POST","{}","https://example.invalid")
                self.assertEqual(probe.call_count,1)
        with patch.object(m.time,"sleep") as wait,patch.object(m.m,"http_probe",return_value=(403,b"{}")):
            self.assertEqual(m.checked_probe("/api/commerce/v1/location",403,False,"POST","{}","https://example.invalid"),b"{}")
            wait.assert_not_called()
    def test_generic_proxy_forbidden_does_not_count_as_application_proof(self):
        with patch.object(m,"checked_probe",side_effect=[b'{"ok":false,"error":"Business location verification unavailable."}',b'{"ok":false,"error":"proxy rejected"}']):
            with self.assertRaisesRegex(RuntimeError,"Location receiver response differs"):
                m.verify_merchant()
    def test_assets_only(self):
        self.assertEqual(set(m.ASSETS),{"growth-page","growth-js","growth-css"})
        for relative,old,new in m.ASSETS.values():
            self.assertNotEqual(old,new)
if __name__=="__main__":unittest.main()
