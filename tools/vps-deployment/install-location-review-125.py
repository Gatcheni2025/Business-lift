#!/usr/bin/env python3
"""Direct, session-bound location review from the existing verification inbox.
No database migration, actual approval, billing or new external API is performed.
"""
import argparse, hashlib, os, re, runpy, shutil, subprocess, sys, tempfile, time
from pathlib import Path

BASE_REF='ef397faf7bcdba10944f15b11fbbcf39123b5149'
BASE_BLOB='3bcaf15a08e5673de83ba96aa2c07e5b3a9a5860'
BASE_PATH='tools/vps-deployment/install-native-agent-admin-ui-125.py'
MARK='// TEYZA_DIRECT_LOCATION_REVIEW_125'
OLD="""       if(row.request){
         const d=el('details',body,null);el('summary',d,'Review reference');
         el('p',d,'Use this request ID for the independent GPS review. Business approval is separate.');
         el('code',d,row.request);
       }"""
NEW="""       if(row.location==='pending'&&row.request){
         teyzaLocationReview125({row,body,side,el,btn,api,
           current:()=>fresh()&&root.dataset.desk==='locations',
           done:async message=>{await read(offset);if(current()&&g===generation&&root.dataset.desk==='locations')status.textContent=message;}});
       }else if(row.location==='address'&&row.confirmed){
         el('small',body,'Owner confirmed the address. No GPS request is waiting for approval.');
       }"""
UI=r"""// TEYZA_DIRECT_LOCATION_REVIEW_125
// Existing full-Admin API and active-session SQL remain authoritative.
function teyzaLocationReview125({row,body,side,el,btn,api,current,done}){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 if(row.location!=='pending'||typeof row.request!=='string'||!uuid.test(row.request))return;
 let opened=false,working=false;
 const review=btn(side,'Review & approve location',async()=>{
  if(!current()||opened||working)return;
  opened=true;review.disabled=true;
  const box=el('section',body,null,'panel');
  el('h4',box,'Review owner-submitted location');
  const notice=el('p',box,'Loading the submitted GPS pin…');notice.setAttribute('role','status');
  const close=btn(box,'Close review',()=>{if(working)return;box.remove();opened=false;review.disabled=false;});
  const fresh=()=>current()&&opened&&box.isConnected;
  try{
   // Match only this exact request ID; never fall back to a similar shop name.
   const result=await api('registrations/real/growth-list',{});
   if(!fresh())return;
   if(result?.schema!==1||!Array.isArray(result.locations)||result.locations.length>50)throw Error('Location queue unavailable.');
   const items=result.locations.filter(x=>x&&x.id===row.request);
   if(items.length!==1){
    notice.textContent='This request is not in the current review queue. Refresh locations; if more than 50 requests are waiting, process the earliest submissions first.';
    return;
   }
   const x=items[0],lat=x.latitude,lon=x.longitude,acc=x.accuracyM;
   if(typeof lat!=='number'||typeof lon!=='number'||typeof acc!=='number'||
      !Number.isFinite(lat)||!Number.isFinite(lon)||!Number.isFinite(acc)||
      lat< -35||lat> -22||lon<16||lon>34||acc<=0||acc>100)throw Error('GPS details are invalid.');
   notice.textContent='Compare the owner’s GPS pin with the actual business address and check for duplicate directory records.';
   el('strong',box,String(x.business||row.name||'Submitted business'));
   el('p',box,[x.address,x.area,x.city,x.province].filter(Boolean).join(', ')||row.address||'Address unavailable');
   el('p',box,'GPS: '+lat.toFixed(6)+', '+lon.toFixed(6)+' · accuracy '+Math.round(acc)+' m');
   const link=el('a',box,'Open submitted pin on map');
   link.href='https://www.openstreetmap.org/?mlat='+encodeURIComponent(lat)+'&mlon='+encodeURIComponent(lon)+'#map=18/'+encodeURIComponent(lat)+'/'+encodeURIComponent(lon);
   link.target='_blank';link.rel='noopener noreferrer';
   if(x.listingActive!==true){
    el('p',box,'Review held: this business does not currently meet the existing active-listing requirement. Check its membership status before approving.');
    return;
   }
   const label=el('label',box,null);
   const check=el('input',label,null);check.type='checkbox';
   label.append(' I independently verified the pin against the business premises and checked the local directory for unresolved duplicate claims.');
   const evidenceLabel=el('label',box,'Review evidence or correction reason');
   const note=el('textarea',evidenceLabel,null);note.rows=2;note.maxLength=500;
   note.placeholder='Example: checked the shop address and local directory; no duplicate found.';
   note.setAttribute('aria-label','Review evidence or correction reason');
   const buttons=el('div',box,null,'br-side');
   const approve=btn(buttons,'Approve location',()=>void decide('approve'));
   const correct=btn(buttons,'Request correction',()=>void decide('needs_correction'));
   let attempted=false;
   const valid=()=>{const s=note.value.trim();return s.length>=12&&s.length<=500&&!/[\x00-\x1f\x7f]/.test(s);};
   function update(){
    approve.disabled=attempted||working||!fresh()||!valid()||!check.checked;
    correct.disabled=attempted||working||!fresh()||!valid();
    close.disabled=working;
    check.disabled=working||attempted;note.disabled=working||attempted;
   }
   check.onchange=update;note.oninput=update;update();
   async function decide(decision){
    if(!fresh()||working||attempted||!valid()||(decision==='approve'&&!check.checked))return;
    working=true;attempted=true;update();
    notice.textContent=decision==='approve'?'Recording location approval…':'Recording correction request…';
    try{
     const r=await api('registrations/real/growth-location-decide',{id:row.request,decision,note:note.value.trim(),confirmed:true});
     if(!fresh())return;
     const expected=decision==='approve'?'approved':'needs_correction';
     if(r?.state!==expected)throw Error('Decision not confirmed.');
     notice.textContent=decision==='approve'?'Location approved.':'Correction requested.';
     await done(decision==='approve'?'Location approved successfully.':'Correction requested successfully.');
    }catch(e){
     if(fresh())notice.textContent=e?.status===409?
       'Approval was blocked by the existing eligibility or independent-review checks. Refresh locations and check the business, listing, request age and duplicate records.':
       'Decision not confirmed. Refresh the location list before retrying.';
    }finally{working=false;if(fresh())update();}
   }
  }catch{if(fresh())notice.textContent='Could not load the GPS review. Close and retry after refreshing the location list.';}
 });
}
"""

def require(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=65):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def patch(src):
    require(MARK not in src and 'teyzaLocationReview125' not in src,'Location UI already patched or name collision')
    require(src.count(OLD)==1 and src.count("function teyzaBusinessDesk(){")==1 and src.count("const fresh=()=>current()&&g===generation&&v===seq;")==1,'Existing location inbox source differs')
    require(src.count("function nativeAgent125Open(){")==1,'Installed agent management panel missing')
    return src.replace(OLD,NEW,1).rstrip()+'\n'+UI+'\n'
def self_test():
    s="function teyzaBusinessDesk(){\nconst fresh=()=>current()&&g===generation&&v===seq;\n"+OLD+"\n}\nfunction nativeAgent125Open(){ }"
    p=patch(s)
    require(p.count(MARK)==1 and OLD not in p and NEW in p,'Location patch fixture failed')
    for x in (p,s.replace('Review reference','Changed')):
        try:patch(x)
        except RuntimeError:pass
        else:raise RuntimeError('Unsafe source accepted')
def dependency(folder):
    f=folder/'agent-ui-base.py'
    f.write_bytes(run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','100000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+BASE_REF+'/'+BASE_PATH]))
    require(run(['git','hash-object',str(f)]).decode().strip()==BASE_BLOB,'Pinned agent UI baseline differs')
    return runpy.run_path(str(f))
def sql(q):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],q.encode()).decode().strip()
def database_checks():
    acl=sql("""
BEGIN READ ONLY;
SELECT (
  (SELECT count(*)=2 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE n.nspname='teyza_registration' AND p.proname IN ('approved_growth_admin_queue','approved_growth_admin_location')
      AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres'
      AND has_function_privilege('teyza_real_review',p.oid,'EXECUTE')
      AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))
  AND to_regprocedure('teyza_registration.staff_business_inbox_v1(bytea,text,integer)') IS NOT NULL
  AND to_regprocedure('teyza_registration.approved_location_review(uuid,text,text,text,boolean)') IS NOT NULL
)::text;
COMMIT;
""")
    require(acl=='true','Existing location review role or routine differs')
    denied=sql("""
BEGIN READ ONLY;
SET LOCAL ROLE teyza_real_review;
SELECT (teyza_registration.approved_growth_admin_location(decode(repeat('0',64),'hex'),
 '00000000-0000-0000-0000-000000000000','approve','Fixture denial only',true)->>'status'='403')::text;
ROLLBACK;
""")
    require(denied=='true','Unauthenticated location decision did not deny')
    # Aggregate only, no owner personal details or exact coordinates.
    print('Location queue (read-only):',sql("""
BEGIN READ ONLY;
SELECT jsonb_build_object('pending_gps',count(*),
 'active_listing',count(*) FILTER(WHERE teyza_registration.commerce_listing_active(r.registration_id)),
 'inactive_listing',count(*) FILTER(WHERE NOT teyza_registration.commerce_listing_active(r.registration_id)),
 'older_than_seven_days',count(*) FILTER(WHERE r.submitted_at<clock_timestamp()-interval '7 days'),
 'owner_address_confirmed_waiting_for_gps',(SELECT count(*) FROM teyza_registration.applications a
 JOIN teyza_registration.owner_ad_address_confirmations c ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
 AND c.address_snapshot=teyza_registration.ad_address_snapshot(a.record)
 WHERE a.status='approved' AND a.record#>>'{location,mapPublicationPending}'='true'
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.approved_location_followups f WHERE f.registration_id=a.registration_id AND f.state='pending_review')))
FROM teyza_registration.approved_location_followups r WHERE r.state='pending_review';
COMMIT;
"""),flush=True)
def route_check(m):
    staff=m['STAFF'];gateway=staff/'gateway.cjs';m['protected'](gateway)
    s=gateway.read_text()
    for route in ('growth-list','growth-location-decide'):
        require(s.count("'/admin/registrations/real/"+route+"'")==1,'Expected location review route missing')
    args,base=m['direct']()
    for action in ('growth-list','growth-location-decide'):
        code=run(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Host: admin.teyza.co.za','-H','Content-Type: application/json','-H','X-Teyza-Admin: 1','--data','{}',*args,base+'/admin/registrations/real/'+action]).decode()
        require(code in ('401','403'),'Unauthenticated location route did not deny')
    m['denial']()
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify','self-test'));a=parser.parse_args()
    self_test()
    if a.mode=='self-test':print('PASS: direct location UI patch and refusal fixtures');return
    require(os.geteuid()==0,'Root required')
    with tempfile.TemporaryDirectory(prefix='teyza-location-review-125-') as tmp:
        m=dependency(Path(tmp))
        p=m['active_asset']()
        # Reconstruct the exact already-installed Agent panel baseline.
        original=m['expected_from_backup'](p)
        expected=patch(original.decode()).encode()
        before=m['web_status']();require(before in ('200','302','401','403'),'Admin HTTPS unavailable')
        require(m['prop']('ActiveState')=='active','Admin service inactive')
        gate=m['gate']()
        database_checks();route_check(m)
        m['check_source'](expected)
        def verify():
            require(p.read_bytes()==expected,'Installed source differs from expected agent + location UI')
            require(m['prop']('ActiveState')=='active','Admin service inactive')
            require(m['web_status']()==before and m['gate']()==gate,'Admin device protection response changed')
            route_check(m)
            print('DIRECT_LOCATION_REVIEW_UI_INSTALLED; AGENT_UI_PRESERVED; DEVICE_GATE_PRESERVED; NO_LIVE_APPROVAL_OR_CHARGE; BROWSER_TEST_PENDING',flush=True)
        if a.mode=='verify':verify();return
        if p.read_bytes()==expected:
            print('Location review UI already installed; checking without changes.',flush=True);verify();return
        require(p.read_bytes()==original,'Live Admin differs from verified agent UI baseline')
        print('PASS: exact Admin baseline, existing protected location decision, JS syntax and refusal fixtures',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='/root/teyza-location-review-ui-125-'))
        shutil.copy2(p,backup/p.name);print('Private rollback backup:',backup,flush=True)
        mode=p.stat().st_mode&0o777
        require(p.read_bytes()==original,'Concurrent Admin change')
        old=m['prop']('MainPID')
        try:
            m['atom'](p,expected,mode);run(['systemctl','restart',m['SERVICE']])
            for _ in range(25):
                try:
                    require(m['prop']('MainPID')!=old,'Admin worker did not restart')
                    verify();break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Admin restart verification could not be confirmed')
        except Exception:
            try:
                m['atom'](p,original,mode);run(['systemctl','restart',m['SERVICE']])
                for _ in range(25):
                    try:
                        require(p.read_bytes()==original and m['web_status']()==before and m['gate']()==gate,'Rollback pending')
                        route_check(m);break
                    except Exception:time.sleep(1)
                else:raise RuntimeError('Rollback could not be confirmed')
                print('ROLLBACK_COMPLETED',file=sys.stderr)
            except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
