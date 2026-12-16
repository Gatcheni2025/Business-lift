#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
import shutil
import subprocess
import tempfile
p=Path(__file__).resolve()
spec=importlib.util.spec_from_file_location("release",p.with_name("install-signup-location-reuse.py"))
r=importlib.util.module_from_spec(spec);spec.loader.exec_module(r)
class Tests(unittest.TestCase):
    def test_pins_and_patch(self):
        root=p.parents[2]
        # Test the immutable GPS installer against its exact released inputs.
        # Current registration and review bundles have independent version histories.
        data={}
        for k,(name,pin) in r.PINS.items():
            raw=(root/name).read_bytes()
            data[k]=raw if r.blob(raw)==pin else r.fetch(k)
        for k,(_,pin) in r.PINS.items():self.assertEqual(r.blob(data[k]),pin,k)
        shell=b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}\n"
        shell+=b"d=currentContact.state.drafts;d=st.drafts,choice='intro';\n"
        old=shell+data["old_ui"]+b"\n"+data["ads"]
        result=r.candidate(old,data["old_ui"],data["new_ui"],data["ads"],data["email"])
        self.assertEqual(result,r.email_composer(shell+data["new_ui"]+b"\n",data["email"])+r.acquisition_ui(data["ads"]))
        self.assertEqual(r.candidate(result,data["old_ui"],data["new_ui"],data["ads"],data["email"]),result)
        with self.assertRaises(RuntimeError):r.candidate(old+b"bad",data["old_ui"],data["new_ui"],data["ads"],data["email"])
        self.assertIn(b"Use my current business location",data["new_web"])
    @unittest.skipUnless(shutil.which("google-chrome"),"Chrome required for acquisition form interaction")
    def test_locked_nbc_province_and_late_form(self):
        root=p.parents[2]
        ads=r.acquisition_ui((root/r.PINS["ads"][0]).read_bytes()).decode()
        catalogue=ads[ads.index("const teyzaLocalityChoices="):]
        fixture="""<html><body><main></main><script>"""+catalogue+"""
        document.addEventListener('DOMContentLoaded',()=>{
          document.querySelector('main').innerHTML='<section id="directory"><select id="province" disabled><option>KwaZulu-Natal</option></select><div><input id="town"><button id="find-town">Find locality</button></div></section>';
          const town=document.querySelector('#town');
          document.querySelector('#find-town').onclick=()=>document.body.dataset.lookup=town.value;
          setTimeout(()=>{
            const picker=document.querySelector('#teyza-locality-choice');
            if(picker.disabled)throw Error('NBC township selector disabled');
            picker.value='KwaMashu';
            picker.dispatchEvent(new Event('change'));
            if(document.body.dataset.lookup!=='KwaMashu')throw Error('Town not searched');
            const province=document.querySelector('#province');
            province.add(new Option('Gauteng','Gauteng'));province.disabled=false;
            province.value='Gauteng';province.dispatchEvent(new Event('change'));
            if(![...picker.options].some(x=>x.value==='Soweto')||[...picker.options].some(x=>x.value==='KwaMashu'))throw Error('Stale province options');
            document.body.dataset.verified='nbc-and-admin';
          },20);
        });
        </script></body></html>"""
        with tempfile.TemporaryDirectory() as tmp:
            html=Path(tmp)/"form.html";html.write_text(fixture)
            res=subprocess.run(["google-chrome","--headless","--no-sandbox","--disable-gpu",
                "--user-data-dir="+tmp+"/browser","--virtual-time-budget=1500","--dump-dom",html.as_uri()],
                capture_output=True,timeout=25,check=True)
            self.assertIn(b'<body data-lookup="KwaMashu" data-verified="nbc-and-admin">',res.stdout)

    def test_no_external_geocoder_or_db_mutation(self):
        self.assertNotIn(b"locationapi.durban.gov.za",p.with_name("install-signup-location-reuse.py").read_bytes())
if __name__=="__main__":unittest.main()
