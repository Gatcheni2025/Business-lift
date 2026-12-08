import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch,Mock
import json
p=Path(__file__).resolve().parent/"prepare-commercial-launch.py"
s=importlib.util.spec_from_file_location("commercial",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class LaunchTests(unittest.TestCase):
    def test_provider_reads_only(self):
        for route in ("/transaction/initialize","/subscription","/subaccount","/plan/PLN_other","/transfer"):
            with self.assertRaises(RuntimeError):m.provider_get("unused",route)
    def test_inventory_aggregate_only_and_no_seller_binding_inference(self):
        rows=[{"subaccount_code":"ACCT_fixture","currency":"ZAR","active":1,"account_number":"sensitive-fixture"}]
        get=Mock(return_value={"data":rows,"meta":{"total":1,"page":1,"pageCount":1}})
        x=m.subaccounts("unused",get)
        self.assertEqual(x,{"providerSubaccounts":1,"activeZarSubaccounts":1,"verifiedTeyzaSellerBindings":0})
        self.assertNotIn("sensitive",json.dumps(x))
        with self.assertRaises(RuntimeError):m.subaccounts("unused",Mock(return_value={"data":rows,"meta":{"total":2,"page":1,"pageCount":1}}))
    def test_cutoff_validation(self):
        self.assertEqual(m.cutoff_date(b'{"schema":1,"approvedAfter":"2020-01-01T00:00:00.000000Z"}'),"2020-01-01T00:00:00.000000Z")
        for invalid in (b'{"schema":1,"approvedAfter":"2020-01-01;DROP TABLE"}',b'{"schema":2,"approvedAfter":"2020-01-01T00:00:00.000000Z"}',b'{"schema":1,"approvedAfter":"2099-01-01T00:00:00.000000Z"}'):
            with self.assertRaises(RuntimeError):m.cutoff_date(invalid)
    def test_refresh_preserves_emergency_pause_and_stale_history(self):
        for before,ready in [({"schema":1,"sell":[],"advertise":[]},"true"),({"schema":1,"sell":["fixture"],"advertise":[]},"false")]:
            db=SimpleNamespace(psql=Mock(return_value=ready),command=Mock(),atomic_public=Mock())
            live=SimpleNamespace(policy=lambda x:x,trusted=Mock(return_value=json.dumps(before).encode()),ADMISSION=Path("/fixture"))
            m.refresh(SimpleNamespace(m=db,live=live))
            db.command.assert_not_called();db.atomic_public.assert_not_called()
    def test_refresh_new_only_sql_and_admission(self):
        before={"schema":1,"sell":["existing"],"advertise":[]}
        after={"schema":1,"sell":["existing","new"],"advertise":["new"]}
        report={"historicalSubscriptionsModified":0,"chargesInitiated":0,"newAccountsCleared":1}
        db=SimpleNamespace(psql=Mock(side_effect=["true",json.dumps(after)]),command=Mock(return_value=SimpleNamespace(stdout=json.dumps(report).encode())),atomic_public=Mock(),PSQL=["psql"])
        live=SimpleNamespace(policy=lambda x:x,trusted=Mock(return_value=json.dumps(before).encode()),ADMISSION=Path("/fixture"),POLICY_SQL="policy")
        with patch.object(m,"local",side_effect=[b'{"schema":1,"approvedAfter":"2020-01-01T00:00:00.000000Z"}',b"verified SQL"]):
            m.refresh(SimpleNamespace(m=db,live=live))
        self.assertIn("launch_cutoff=2020-01-01T00:00:00.000000Z",db.command.call_args.args[0])
        self.assertEqual(db.command.call_args.kwargs["data"],b"verified SQL")
        self.assertEqual(json.loads(db.atomic_public.call_args.args[1]),after)
if __name__=="__main__":unittest.main()
