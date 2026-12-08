import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve().parent/"stage-commerce-paystack.py"
s=importlib.util.spec_from_file_location("stage",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class StageTests(unittest.TestCase):
    def test_only_exact_webhook_route_added(self):
        before=b"server {\n    location = /api/commerce/v1/payment/health { }\n    location / { }\n}"
        after=m.candidate(before)
        self.assertEqual(after.count(m.HOOK.encode()),1)
        self.assertIn(b"proxy_pass http://127.0.0.1:18792;",after)
        self.assertEqual(m.candidate(after),after)
        self.assertTrue(after.endswith(before[before.index(b"location = /api/commerce/v1/payment/health"):]))
        with self.assertRaises(RuntimeError):m.candidate(after.replace(b"128k",b"1g"))
    def test_provider_writes_limited(self):
        for method,route in [("PATCH",m.API+"/WHK_old"),("DELETE",m.API+"/WHK_old"),("POST","/transaction/initialize"),("POST","/plan/PLN_old")]:
            with self.assertRaises(RuntimeError):m.api("unused",method,route)
    def test_existing_endpoint_is_preserved_and_reused(self):
        old={"code":"WHK_old","name":"Old","url":"https://legacy.example.invalid/hook","enabled":True,"events":["charge.success"]}
        new={"code":"WHK_new","name":m.NAME,"url":m.URL,"enabled":True,"events":sorted(m.EVENTS)}
        self.assertEqual(m.split_endpoints([old]),(old,None))
        self.assertEqual(m.split_endpoints([old,new]),(old,new))
        for items in [[old,{**new,"events":[]}],[{**old,"enabled":False},new],[new], [old,new,new]]:
            with self.assertRaises(RuntimeError):m.split_endpoints(items)
    def test_ping_ok_is_documented_success_with_optional_telemetry(self):
        for result,expected in [({"ok":True},None),({"ok":True,"http_status":None},None),({"ok":True,"http_status":200},200),({"ok":True,"http_status":204},204)]:
            self.assertEqual(m.verify_ping_result(result),expected)
        for result in [None,{},{"ok":False,"http_status":200},{"ok":True,"http_status":401},{"ok":True,"http_status":"200"},{"ok":1},{"ok":True,"http_status":True}]:
            with self.assertRaises(RuntimeError):m.verify_ping_result(result)
    def test_grouped_provider_details(self):
        x={"webhook_url_code":"WHK_new","name":"Name","webhook_url":m.URL,"enabled":True,"events":{"transactions":["charge.success"],"subscriptions":["invoice.update"]},"event_count":2}
        self.assertEqual(m.endpoint(x)["events"],["charge.success","invoice.update"])
        with self.assertRaises(RuntimeError):m.endpoint({**x,"event_count":3})
if __name__=="__main__":unittest.main()
