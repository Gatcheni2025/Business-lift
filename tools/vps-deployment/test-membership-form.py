"""Run the installed signup module through membership selection and submission."""
from pathlib import Path
import shutil
import subprocess
import tempfile

root=Path(__file__).resolve().parents[2]
new=(root/'web/app-first/public/js/registration-real-evidence.mjs').read_bytes()
fixture="""
const root=document.getElementById('signup'), events=[], searches=[];
const draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:null};
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
const pause=()=>new Promise(r=>setTimeout(r,25));
try{
 for(const tier of ['listing','plus']){
  const calls=[];
  const api={finalApprovalOnly:true,readiness:async()=>{},status:async()=>draft,
   reviewStatus:async()=>({state:'pending_review',revision:1,businessApproved:false}),
   finalStatus:async()=>({state:'not_submitted'}),chooseMembership:async()=>{throw Error('legacy')},
   membershipStatus:async()=>({state:'choose_membership',welcomeReference:null}),
   startCard:async t=>calls.push('verify-'+t),savePlan:async t=>calls.push(t),finalSubmit:async(rev,services,about)=>{
    calls.push([rev,services,about]);return {state:'pending_review',membership:{tier,paymentState:'card_required'}};
   }};
  await mountRealEvidence(root,{api});await pause();
  const radios=root.querySelectorAll('input[type=radio]');
  assert(radios.length===2&&![...radios].some(r=>r.checked),'two options with no default '+root.textContent.slice(0,90));
  const submit=[...root.querySelectorAll('button')].find(b=>b.textContent.includes('R0 today'));
  root.querySelector('textarea').value='Coffee and cakes';
  const consent=root.querySelector('input[type=checkbox]');
  consent.click();root.querySelector('input[value='+tier+']').click();
  submit.click();await pause();assert(!consent.checked&&!calls.length,'require fresh consent');
  consent.click();submit.click();await pause();
  assert(JSON.stringify(calls)===JSON.stringify([tier,[1,tier==='plus'?['teyza:listing','teyza:selling']:['teyza:listing'],'Coffee and cakes']]),'submit');
  assert(!root.textContent.includes('Registration complete!'),'premature completion');
  [...root.querySelectorAll('button')].find(b=>b.textContent==='Verify card at R0').click();await pause();
  assert(calls.at(-1)==='verify-'+tier,'card step');
 }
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
        print("Both membership choices, explicit consent, no charge and submission passed")
    else:raise RuntimeError("Chrome required")
