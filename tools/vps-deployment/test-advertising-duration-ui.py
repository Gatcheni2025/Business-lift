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
    def test_assets_only(self):
        self.assertEqual(set(m.ASSETS),{"growth-page","growth-js","growth-css"})
        for relative,old,new in m.ASSETS.values():
            self.assertNotEqual(old,new)
if __name__=="__main__":unittest.main()
