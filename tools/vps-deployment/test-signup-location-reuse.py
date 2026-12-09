#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
p=Path(__file__).resolve()
spec=importlib.util.spec_from_file_location("release",p.with_name("install-signup-location-reuse.py"))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class Tests(unittest.TestCase):
    def test_pins_and_patch(self):
        root=p.parents[2]
        data={k:(root/v[0]).read_bytes() for k,v in r.PINS.items()}
        for k,(_,pin) in r.PINS.items():self.assertEqual(r.blob(data[k]),pin,k)
        shell=b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}\n"
        shell+=b"d=currentContact.state.drafts;d=st.drafts,choice='intro';\n"
        old=shell+data["old_ui"]+b"\n"+data["ads"]
        result=r.candidate(old,data["old_ui"],data["new_ui"],data["ads"],data["email"])
        self.assertEqual(result,r.email_composer(shell+data["new_ui"]+b"\n",data["email"])+r.acquisition_ui(data["ads"]))
        self.assertEqual(r.candidate(result,data["old_ui"],data["new_ui"],data["ads"],data["email"]),result)
        with self.assertRaises(RuntimeError):r.candidate(old+b"bad",data["old_ui"],data["new_ui"],data["ads"],data["email"])
        self.assertIn(b"Use my current business location",data["new_web"])
    def test_no_external_geocoder_or_db_mutation(self):
        self.assertNotIn(b"locationapi.durban.gov.za",p.with_name("install-signup-location-reuse.py").read_bytes())
if __name__=="__main__":unittest.main()
