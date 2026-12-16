"""Run the installed signup module through location permission, fix and review."""
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile

root=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location("gps",Path(__file__).with_name("update-signup-gps.py"))
gps=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gps)
old,v2=[(root/"web/app-first/public/js"/name).read_text().encode() for name in gps.VERSIONS]
# Compare just the location step and preserve the independent membership form.
new=gps.patched(old,old,v2)
assert gps.patched(v2,old,v2)==v2.replace(gps.step(v2),gps.step(new),1) and gps.patched(new,old,v2)==new
assert gps.patched(old+b"\n// installed separately",old,v2)==new+b"\n// installed separately"
fixture="""
const root=document.getElementById('signup'), events=[], searches=[];
const draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:null};
const searchId='7c6c1495-7580-4718-80fd-1bff8c963929';
const api={manualLocation:true,readiness:async()=>{},status:async()=>draft,
 reviewStatus:async()=>({state:'draft',revision:1,businessApproved:false}),
 search:async loc=>{searches.push(loc);return {schema:1,status:'directory_suggestions',searchId,reviewRequired:true,locationReviewRequired:true,directorySearchPending:true,candidates:[]};},
 saveClaim:async(id,kind,placeId,authority)=>{if(id!==searchId||kind!=='new'||placeId!==null||!authority)throw Error('claim');
 events.push('saved');return {...draft,location:{kind,placeId,reviewRequired:true}};}};
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const btn=txt=>[...root.querySelectorAll('button')].find(b=>b.textContent===txt);
const pause=()=>new Promise(r=>setTimeout(r,25));
let attempt=0,clears=0;
const geo={watchPosition(ok,err,options){
 assert(options.maximumAge===0&&options.enableHighAccuracy===true,'fresh high accuracy required');attempt++;
 if(attempt===1)setTimeout(()=>err({code:1}),0);else setTimeout(()=>{
  const pos=(accuracy,stamp)=>({timestamp:stamp,coords:{latitude:-29.8579,longitude:31.0245,accuracy}});
  ok(pos(12,Date.now()-600000));ok(pos(220,Date.now()));ok(pos(12,Date.now()));
 },0);
 return attempt;
},clearWatch(){clears++;}};
try{
 await mountRealEvidence(root,{api,geolocation:geo});
 const fields=root.querySelectorAll('input[type=text]');['Test Street 2','Avoca Hills','Durban'].forEach((x,i)=>fields[i].value=x);
 const checks=root.querySelectorAll('input[type=checkbox]');checks[0].checked=true;checks[1].checked=true;
 btn('Use my current business location').click();await pause();
 assert(root.textContent.includes('Location access is blocked')&&searches.length===0,'denial');
 btn('Use my current business location').click();await pause();
 assert(clears===2&&searches.length===1,'retry and cleanup');
 const loc=searches[0];assert(loc.accuracyM===12&&loc.latitude===-29.8579&&loc.longitude===31.0245&&loc.locationSource==='gps'&&loc.locationPublicationConsent&&loc.onSiteDeclared,'saved GPS');
 [...root.querySelectorAll('label')].find(n=>n.textContent.includes('authorized to represent')).querySelector('input').checked=true;
 btn('Save captured business location').click();await pause();
 assert(events.length===1&&root.textContent.includes('Confirm and submit evidence'),'advance');
 document.body.dataset.result='passed';
}catch(e){document.body.dataset.result='failed';document.body.dataset.error=e.message;}
"""
with tempfile.TemporaryDirectory() as folder:
    module=Path(folder)/"signup.mjs"
    module.write_bytes(new)
    subprocess.run(["node","--check",module],check=True)
    chrome=shutil.which("google-chrome") or shutil.which("chromium")
    if chrome:
        html=Path(folder)/"signup.html"
        html.write_text('<main id="signup"></main><script type="module">'+new.decode()+fixture+'</script>')
        result=subprocess.run([chrome,"--headless","--no-sandbox","--disable-gpu","--user-data-dir="+folder+"/browser",
                               "--virtual-time-budget=3000","--dump-dom",html.as_uri()],capture_output=True,check=True,timeout=35)
        assert b'<body data-result="passed">' in result.stdout, result.stdout.split(b"<body",1)[-1][:250]
        print("Signup in Chrome: permission denial, retry, stale and coarse fixes, precise GPS, saved claim and next step passed")
    else:
        print("Syntax and patch checks passed. Chrome interaction requires a browser.")
