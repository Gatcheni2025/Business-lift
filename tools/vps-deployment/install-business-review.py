#!/usr/bin/env python3
"""Teyza Admin verification workspace, read-only location inbox and website claim handoff."""
import argparse, fcntl, hashlib, os, stat, subprocess, tempfile, time
from pathlib import Path

ROOT=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
WEB=Path('/opt/teyza-public-registration-site/registration-release/js/registration-real-evidence.mjs')
UNIT='teyza-staff.service'
ADMIN='https://admin.teyza.co.za'
FORM='https://teyza.co.za/registration-release/js/registration-real-evidence.mjs'
OLD='/admin/staff-v72-seller-banking-v1.js'
APP='/admin/staff-business-review-110.js'
STYLE='/admin/staff-business-review-110.css'
JS='app-business-review-110.js'
CSS='app-business-review-110.css'
OLD_JS='app-seller-banking-v1.js'
SIG='teyza_registration.staff_business_inbox_v1(bytea,text,integer)'
PINS={
 'html':'2a5fc8a08b2e01c258b1983772cfc125fb9f0b0ed34b36edfd609d1c1666f746',
 'js':'8769e3f821c77af4b0a6d0960f26d2aa3b9e3845d3af3bd0757af08256440770',
 'web':'a802e8b30d02e842d2cf9e7d4616d6f88f2e1a3b9bcb7233a7acd5e91ba8a52b',
 'auth':'6c60080da9513015aa0efe28af929781d2d505d9c489ddb1acf9889e3633b08c'
}
HOOK="""if(input.businessInbox!==undefined){
 only(input,['businessInbox']);requireAdmin(id);
 const options=input.businessInbox;
 if(!options||Array.isArray(options)||typeof options!=='object')throw err(400,'Invalid page');
 only(options,['filter','offset']);
 if(!['pending','confirmed','claimed','correction','all'].includes(options.filter)||!Number.isSafeInteger(options.offset)||options.offset<0||options.offset>1000000)throw err(400,'Invalid page');
 result=(await db.query('SELECT teyza_registration.staff_business_inbox_v1($1,$2,$3) AS r',[require('node:crypto').createHash('sha256').update(token).digest(),options.filter,options.offset])).rows[0]?.r;
 if(!result)throw err(503,'Location inbox unavailable');
}else """
def check(ok,msg):
    if not ok: raise RuntimeError(msg)
def once(s,a,b):
    check(s.count(a)==1,'Source check failed for '+a[:50])
    return s.replace(a,b,1)
def pinned(key,raw):
    check(hashlib.sha256(raw).hexdigest()==PINS[key],'Different deployed '+key+' version. Stopped before making changes.')
    return raw.decode()
def layout(html,js):
    html=once(html,'src="'+OLD+'"','src="'+APP+'"')
    tag='<link rel="stylesheet" href="/admin/staff-v72.css">'
    html=once(html,tag,tag+'<link rel="stylesheet" href="'+STYLE+'">')
    hook="if(panel==='business-verification'){loadVerification(0);loadOwnerIntake(0);loadCompletionPilot();loadRealReview(0);}"
    js=once(js,hook,hook[:-1]+'teyzaBusinessDesk();}')
    reset="function resetVerification(){"
    js=once(js,reset,reset+"document.getElementById('business-verification')?._businessDesk?.reset();")
    return html,js+'\n'+UI+'\n'
def gateway(src):
    for guard in ['const id=await auth.session(token);','if(!same(await auth.session(token),id))','if(input.referralOverview===true){']:
        check(guard in src,'Staff role or session guard differs')
    anchor="if(input.referralOverview===true){"
    asset="'"+OLD+"':['"+OLD_JS+"','text/javascript; charset=utf-8']"
    extra="'"+APP+"':['"+JS+"','text/javascript; charset=utf-8'],'"+STYLE+"':['"+CSS+"','text/css; charset=utf-8']"
    return once(once(src,anchor,HOOK+anchor),asset,asset+','+extra)

def registration(src):
    binding="""const doc=container.ownerDocument;
 const queries=new URLSearchParams(doc.defaultView?.location?.search||'').getAll('claim');
 let target=queries.length===1&&/^ovt_[a-f0-9]{64}$/.test(queries[0])?queries[0]:null;
 const savedTarget=()=>draft.location?.kind==='existing'&&draft.location?.placeId===target;"""
    src=once(src,'const doc=container.ownerDocument;',binding)
    src=once(src,'if(page===3){',"""if(page===4&&target&&!savedTarget())page=3;
   if(page===3){
    if(target){
     el('strong','Claim the listing you selected in Teyza');
     el('p','Search from your business premises. Only an exact listing match can continue this claim. Ownership still requires Admin approval.');
     const change=button('Clear selection and search again',container,()=>{
       const win=doc.defaultView;
       const url=new URL(win.location.href);url.searchParams.delete('claim');
       win.history.replaceState(win.history.state,'',url.href);target=null;stepPage(3);
     });
     change.className='secondary block';
    }""")
    src=once(src,'const found=checkedSearch(await api.search(loc));',"""const submittedSignature=locationSignature;
     const found=checkedSearch(await api.search(loc));
     if(signature()!==submittedSignature||locationSignature!==submittedSignature){
      clearResults();notice.textContent='Location details changed. Search again.';return;
     }
     if(target&&(!found.candidates.some(x=>x.placeId===target)||found.directorySearchPending===true)){
      notice.textContent='The selected listing could not be confirmed here. Check your business name and location, then search again. No new listing was created.';
      return;
     }""")
    src=once(src,'for(const row of found.candidates){',"""for(const row of found.candidates){
      if(target&&row.placeId!==target)continue;
      if(target)el('strong','Selected in the Teyza app',results);""")
    src=once(src,"button(found.directorySearchPending===true?", "if(!target)button(found.directorySearchPending===true?")
    src=once(src,"if(draft.location)button('Continue with saved location'", "if(draft.location&&(!target||savedTarget()))button('Continue with saved location'")
    src=once(src,"draft=checkedDraft(await api.saveClaim(found.searchId,kind,id,true));stepPage(4);","""if(target&&(kind!=='existing'||id!==target))return;
      const saved=checkedDraft(await api.saveClaim(found.searchId,kind,id,true));
      if(saved.location?.kind!==kind||saved.location?.placeId!==id){notice.textContent='The selected claim could not be saved. Refresh and try again.';return;}
      draft=saved;stepPage(4);""")
    return src

UI=r"""// Lives inside the existing signed-in staff bundle. All server checks remain authoritative.
function teyzaBusinessDesk(){
 const root=$('business-verification'),real=$('real-business-review'),tools=$('real-review-support-tools');
 if(!root||!tools||!real||root.hidden||!isVerificationAdmin())return;
 if(root._businessDesk){root._businessDesk.start();return;}
 const heading=root.querySelector('.section-heading');
 const el=(tag,parent,label,cls)=>{
   const n=document.createElement(tag);
   if(label!==null)n.textContent=label;
   if(cls)n.className=cls;
   parent.append(n);return n;
 };
 const btn=(parent,label,handler)=>{
   const b=el('button',parent,label);b.type='button';b.onclick=handler;return b;
 };
 const headingText=heading.querySelector('div');
 const headingTitle=headingText.querySelector('h2');
 if(headingTitle)headingTitle.textContent='Business verification';
 const intro=headingText.querySelector('.muted');
 if(intro)intro.textContent='Review ownership, check shop locations and find submitted applications.';
 const summary=tools.querySelector('summary');
 if(summary)summary.hidden=true;
 const nav=el('div',heading,null,'br-switch');
 nav.setAttribute('role','group');nav.setAttribute('aria-label','Verification views');
 const sections=[['applications','Applications'],['locations','Locations'],['records','Records'],['owners','Owner checks'],['finance','Finance'],['test','Test reviews']];
 const buttons=new Map(sections.map(([k,t])=>[k,btn(nav,t,()=>choose(k))]));
 const locationPanel=el('section',root,null,'br-locations');
 locationPanel.id='business-locations';
 const toolbar=el('div',locationPanel,null,'br-toolbar');
 el('h3',toolbar,'Shop locations');
 const filter=el('select',toolbar,null);
 filter.setAttribute('aria-label','Filter business locations');
 for(const [id,label] of [['pending','Waiting for GPS review'],['confirmed','Address confirmed'],['correction','Needs correction'],['claimed','Existing business claims'],['all','All locations']]){
   el('option',filter,label).value=id;
 }
 filter.onchange=()=>void read(0);
 btn(toolbar,'Refresh locations',()=>void read(0));
 const status=el('p',locationPanel,'','br-status');status.setAttribute('role','status');
 const list=el('div',locationPanel,null,'br-list');
 const pager=el('div',locationPanel,null,'br-pager');
 const prev=btn(pager,'Previous',()=>void read(Math.max(0,offset-20)));
 const next=btn(pager,'Next',()=>void read(offset+20));
 let seq=0,offset=0,active=false;
 function current(){return active&&!root.hidden&&isVerificationAdmin();}
 function reset(){
   active=false;seq++;offset=0;list.replaceChildren();status.textContent='';
   buttons.get('locations').textContent='Locations';buttons.get('locations').removeAttribute('title');filter.value='pending';
   tools.open=false;root.dataset.desk='applications';
 }
 function choose(k){
   if(!current())return;
   if(k!=='applications'&&typeof closeRealReviewDialog==='function')closeRealReviewDialog();
   if(k!=='records'&&typeof clearVerificationDetail==='function')clearVerificationDetail();
   root.dataset.desk=k;tools.open=!['applications','locations'].includes(k);
   for(const [id,b] of buttons)b.setAttribute('aria-pressed',String(k===id));
   if(k==='locations')void read(0);
 }
 const date=s=>new Date(s).toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'});
 async function read(start){
   if(!current())return;
   const g=generation,v=++seq;
   const fresh=()=>current()&&g===generation&&v===seq;
   list.replaceChildren();status.textContent='Checking location requests…';
   prev.disabled=next.disabled=true;
   try{
     const data=await api('crm/list',{businessInbox:{filter:filter.value,offset:start}});
     if(!fresh())return;
     if(!data||data.offset!==start||!Array.isArray(data.items)||data.items.length>20||
       !Number.isSafeInteger(data.pending)||!Number.isSafeInteger(data.total))throw Error('Bad inbox response');
     offset=start;
     buttons.get('locations').textContent='Locations ('+data.pending+')';
     buttons.get('locations').title=data.pending+' waiting for GPS review';
     const labels={pending:'GPS review needed',confirmed:'Address confirmed',recorded:'Location recorded',address:'Address only',correction:'Needs correction'};
     const approvals={approved:'Business approved',pending_review:'Business under review',needs_correction:'Application needs correction'};
     for(const row of data.items){
       const card=el('article',list,null,'br-row'),body=el('div',card,null);
       el('strong',body,row.name||'Submitted business');
       el('p',body,row.address||'Address unavailable');
       el('small',body,[approvals[row.approval],row.claimed?'Existing business claim':'',row.confirmed?'Address confirmed '+date(row.confirmed):'',
         row.request?'GPS received '+date(row.submitted)+' · accuracy '+Math.round(row.accuracy)+' m':''].filter(Boolean).join(' · '));
       const side=el('div',card,null,'br-side');
       el('span',side,labels[row.location]||'Check status','br-tag br-'+row.location);
       btn(side,'View record',()=>{if(current()){choose('records');void openVerification(row.id);}});
       if(row.request){
         const d=el('details',body,null);el('summary',d,'Review reference');
         el('p',d,'Use this request ID for the independent GPS review. Business approval is separate.');
         el('code',d,row.request);
       }
     }
     if(start&&data.items.length===0)return read(0);
     prev.disabled=!start;next.disabled=start+data.items.length>=data.total;
     status.textContent=data.items.length?(start+1)+'–'+(start+data.items.length)+' of '+data.total+' · '+data.pending+' awaiting GPS review':
       filter.value==='pending'?'No GPS reviews waiting. Choose Address confirmed or All locations to check other records.':'No records match this filter.';
   }catch(_){
     if(!fresh())return;
     buttons.get('locations').textContent='Locations · Retry';
     list.replaceChildren();status.textContent='Could not retrieve location records. Refresh or sign in again.';
   }
 }
 const detail=$('verify-detail');
 const watcher=new MutationObserver(()=>{
   if(current()&&!detail.hidden&&root.dataset.desk==='records'){
     detail.tabIndex=-1;detail.focus({preventScroll:true});detail.scrollIntoView({block:'nearest'});
   }
 });
 watcher.observe(detail,{attributes:true,attributeFilter:['hidden']});
 new MutationObserver(()=>{if(root.hidden)reset();}).observe(root,{attributes:true,attributeFilter:['hidden']});
 function start(){
   reset();active=true;choose('applications');void read(0);
 }
 root._businessDesk={start,reset};start();
}
"""

THEME=r"""/* Verification is scoped to full Admin and leaves all underlying hidden flags intact. */
#business-verification[data-desk]{--pine:#07575a;--ink:#133c41;--line:#d9e7e3;--wash:#f1f7f5;color:var(--ink);background:#fff;border:1px solid var(--line);border-radius:20px;padding:clamp(14px,2vw,28px);min-width:0;max-width:100%;box-sizing:border-box}
#business-verification[data-desk] [hidden]{display:none!important}
#business-verification[data-desk] :is(button,select){max-width:100%;font-size:14px;line-height:1.25;white-space:normal;min-height:40px;border-radius:10px;padding:10px 14px;cursor:pointer}
#business-verification[data-desk] :is(button,select):focus-visible{outline:3px solid #29979f;outline-offset:2px}
#business-verification[data-desk] > .section-heading{display:flex;align-items:center;flex-wrap:wrap;gap:14px;margin:0 0 20px}
#business-verification[data-desk] > .section-heading > div:first-child{flex:1 1 300px}
#business-verification[data-desk] > .section-heading :is(h2,p){margin:0 0 5px}
#business-verification[data-desk] h2{letter-spacing:-.025em;font-size:clamp(22px,2vw,30px)}
#business-verification[data-desk] .eyebrow{color:#096a68;font-size:11px;letter-spacing:.12em}
#business-verification[data-desk]:not([data-desk=records]) #verify-refresh,
#business-verification[data-desk]:not([data-desk=applications]) #real-business-review,
#business-verification[data-desk]:not([data-desk=locations]) #business-locations,
#business-verification:is([data-desk=applications],[data-desk=locations]) #real-review-support-tools,
#business-verification[data-desk]:not([data-desk=records]) #real-review-support-tools > :not(section),
#business-verification[data-desk]:not([data-desk=owners]) #owner-identity-review,
#business-verification[data-desk]:not([data-desk=test]) #completion-pilot,
#business-verification[data-desk]:not([data-desk=finance]) #teyza-finance-panel,
#business-verification[data-desk]:not([data-desk=records]) #verify-detail{display:none!important}
#business-verification[data-desk] :is(.br-switch,#real-review-queues){display:flex;gap:6px;flex-wrap:wrap;flex:1 0 100%;padding:6px;background:var(--wash);border-radius:14px;box-sizing:border-box}
#business-verification[data-desk] :is(.br-switch,#real-review-queues) button{flex:1 1 auto;background:transparent;border:1px solid transparent;color:#345c5d;font-weight:600;box-shadow:none}
#business-verification[data-desk] :is(.br-switch,#real-review-queues) button:hover{background:white;border-color:#b4d7d2}
#business-verification[data-desk] :is(.br-switch,#real-review-queues) button[aria-pressed=true]{background:var(--pine);color:white;opacity:1;cursor:default}
#business-verification[data-desk] #real-review-queues{background:white;padding:0}
#business-verification[data-desk] #real-review-queues button{border-color:var(--line)}
#business-verification[data-desk] #real-review-queues button[aria-pressed=true]{color:#064c43;background:#d8f3e7;border-color:#94cbba}
#business-verification[data-desk] :is(.br-toolbar,.br-pager,.br-side){display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#business-verification[data-desk] .br-toolbar h3{margin:0 auto 0 0}
#business-verification[data-desk] .br-toolbar select{width:auto;border:1px solid #bdd3cf;color:var(--ink);background:#fff}
#business-verification[data-desk] :is(.br-status,#real-review-status,#real-review-page-label,#verify-status){color:#486566;font-size:14px;line-height:1.5}
#business-verification[data-desk] :is(#real-business-review,#real-review-support-tools){margin:0;border:0;padding:0;box-shadow:none;background:transparent}
#business-verification[data-desk] #real-business-review>h3{font-size:19px;margin:0 0 6px}
#business-verification[data-desk] #real-business-review>p{margin:6px 0 12px}
#business-verification[data-desk] :is(.br-row,#real-review-final>section,#real-review-evidence>section,#real-review-declarations>section){display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;border:1px solid var(--line);border-radius:14px;margin-bottom:10px;gap:12px;padding:16px;box-shadow:none;overflow-wrap:anywhere}
#business-verification[data-desk] .br-row p{margin:4px 0;color:#425e63}
#business-verification[data-desk] .br-row small{color:#466564}
#business-verification[data-desk] .br-tag{background:var(--wash);border-radius:30px;font-weight:600;font-size:12px;padding:7px 11px}
#business-verification[data-desk] .br-pending{color:#854800;background:#fff0cd}
#business-verification[data-desk] .br-correction{color:#922d24;background:#ffe6e1}
#business-verification[data-desk] .br-recorded{color:#115b43;background:#d8f3e7}
#business-verification[data-desk] .table-wrap{overflow:auto;max-width:100%;border:1px solid var(--line);border-radius:13px;margin-bottom:10px}
#business-verification[data-desk] .crm-table{width:100%;font-size:14px;text-align:left;border-collapse:collapse}
#business-verification[data-desk] :is(th,td){border-bottom:1px solid var(--line);padding:12px;text-align:left;vertical-align:middle}
#business-verification[data-desk] th{background:var(--wash);color:#39565c}
#business-verification[data-desk] #verify-detail{margin:18px 0;border:1px solid var(--line);border-radius:16px;padding:16px;scroll-margin:18px;overflow-wrap:anywhere}
#business-verification[data-desk] #verify-facts{display:grid;grid-template-columns:minmax(115px,1fr) minmax(0,2fr) minmax(115px,1fr) minmax(0,2fr);gap:1px;border-radius:10px;overflow:hidden;background:var(--line);padding:1px}
#business-verification[data-desk] #verify-facts :is(dt,dd){margin:0;padding:12px;background:white;font-size:14px;line-height:1.4}
#business-verification[data-desk] #verify-facts dt{background:var(--wash);font-weight:600;color:#3f6062}
#business-verification[data-desk] #real-review-support-tools>.notice.info{display:none}
#business-verification[data-desk] dialog::backdrop{background:#09292f77}
@media(max-width:1100px){
#business-verification[data-desk] #verify-facts{grid-template-columns:minmax(110px,1fr) minmax(0,2fr)}
#business-verification[data-desk] .br-row{grid-template-columns:1fr}
}
@media(max-width:720px){
#workspace.dashboard:has(#business-verification:not([hidden])){grid-template-columns:minmax(0,1fr);width:100%;max-width:100%}
#workspace.dashboard:has(#business-verification:not([hidden])) .sidebar{position:static;max-height:none;width:auto;max-width:100%;min-width:0;box-sizing:border-box}
#workspace.dashboard:has(#business-verification:not([hidden])) #nav{display:flex;flex-wrap:nowrap;overflow-x:auto;gap:6px}
#workspace.dashboard:has(#business-verification:not([hidden])) #nav button{flex:0 0 auto}
#business-verification[data-desk] :is(.br-switch,#real-review-queues) button{flex:1 0 42%;font-size:13px;padding:10px 5px}
#business-verification[data-desk] #verify-facts{grid-template-columns:minmax(0,1fr)}
#business-verification[data-desk] #verify-facts dt{padding:10px 10px 2px}
#business-verification[data-desk] #verify-facts dd{padding:2px 10px 10px;background:var(--wash)}
#business-verification[data-desk] .metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
#business-verification[data-desk] .crm-toolbar{display:flex;flex-wrap:wrap}
#business-verification[data-desk] .crm-table{min-width:650px}
}
"""

SQL=r"""-- Read-only projection for the existing full Admin verification workspace.
-- No grants on raw GPS captures, application records, contacts or evidence.
CREATE FUNCTION teyza_registration.staff_business_inbox_v1(p_token bytea,p_filter text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $body$
DECLARE payload jsonb;
BEGIN
 IF p_token IS NULL OR teyza_registration.active_admin(p_token) IS NULL THEN
  RAISE EXCEPTION 'Active administrator required' USING ERRCODE='42501';
 END IF;
 IF p_filter IS NULL OR p_filter NOT IN ('pending','all','claimed','confirmed','correction') OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
  RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023';
 END IF;
 WITH entries AS (
  SELECT a.registration_id AS id, a.record#>>'{business,name}' AS name,
   concat_ws(', ',nullif(a.record#>>'{location,address}',''),nullif(a.record#>>'{location,area}',''),
     nullif(a.record#>>'{location,city}',''),nullif(a.record#>>'{location,province}','')) AS address,
   a.status AS approval, a.record#>>'{claim,kind}'='existing' AS claimed,
   CASE WHEN r.state='pending_review' THEN 'pending'
        WHEN r.state='needs_correction' AND a.record#>>'{location,mapPublicationPending}'='true' THEN 'correction'
        WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
         AND jsonb_typeof(a.record#>'{location,latitude}')='number'
         AND jsonb_typeof(a.record#>'{location,longitude}')='number' THEN 'recorded'
        ELSE 'address' END AS location,
   c.confirmed_at AS confirmed, r.submitted_at AS submitted,
   CASE WHEN r.state='pending_review' THEN r.request_id END AS request,
   CASE WHEN r.state='pending_review' THEN r.accuracy_m END AS accuracy,
   greatest(c.confirmed_at,r.submitted_at,a.submitted_at) AS received
  FROM teyza_registration.applications a
  LEFT JOIN LATERAL (
   SELECT state,request_id,submitted_at,accuracy_m FROM teyza_registration.approved_location_followups
    WHERE registration_id=a.registration_id AND state<>'superseded'
    ORDER BY (state='pending_review') DESC,submitted_at DESC,request_id LIMIT 1
  ) r ON a.status='approved'
  LEFT JOIN teyza_registration.owner_ad_address_confirmations c
    ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
    AND c.address_snapshot=teyza_registration.ad_address_snapshot(a.record)
  WHERE a.status IN ('approved','pending_review','needs_correction') AND a.submitted_at IS NOT NULL
 ), filtered AS (
  SELECT * FROM entries
   WHERE p_filter='all' OR p_filter=location OR (p_filter='claimed' AND claimed)
        OR (p_filter='confirmed' AND confirmed IS NOT NULL)
 ), page AS (
  SELECT * FROM filtered ORDER BY (location='pending') DESC,received DESC NULLS LAST,id LIMIT 20 OFFSET p_offset
 )
 SELECT jsonb_build_object('pending',(SELECT count(*) FROM entries WHERE location='pending'),
  'total',(SELECT count(*) FROM filtered),'offset',p_offset,
  'items',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY (location='pending') DESC,received DESC NULLS LAST,id) FROM page p),'[]'::jsonb))
 INTO payload;
 RETURN payload;
END $body$;
REVOKE ALL ON FUNCTION teyza_registration.staff_business_inbox_v1(bytea,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_business_inbox_v1(bytea,text,integer) TO teyza_staff_app;
"""

def run(*args,data=None):
    p=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=50)
    check(p.returncode==0,'Check failed: '+str(args[0])+' ('+str(p.returncode)+')')
    return p.stdout
def fetch(url):
    return run('curl','--disable','--proto','=https','-fsS','--max-time','25','-H','Cache-Control: no-cache',url)
def sql(q):
    return run('runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-',data=q.encode()).decode().strip()
def read(p):
    m=p.lstat()
    check(p.resolve()==p and stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,'Unexpected file permissions for '+p.name)
    return p.read_bytes()
def write(p,b,m):
    fd,name=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush()
            os.fchown(f.fileno(),m.st_uid,m.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode))
            os.fsync(f.fileno())
        os.replace(name,p)
    finally:
        if os.path.exists(name):os.unlink(name)
def probe():
    code=run('curl','--disable','--proto','=https','-sS','--max-time','15','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data','{"businessInbox":{"filter":"pending","offset":0}}',ADMIN+'/admin/crm/list')
    check(code in (b'401',b'403'),'Anonymous access was not denied')
def verify(files):
    for attempt in range(8):
        try:
            check(all(fetch(url)==b for url,b in files),'Served content does not match')
            probe()
            return
        except RuntimeError:
            if attempt==7:raise
            time.sleep(1)
def main(install):
    check(os.geteuid()==0,'Run on the Teyza VPS with sudo.')
    os.umask(0o077)
    lock=open('/run/teyza-review-desk.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    def prop(k):return run('systemctl','show',UNIT,'-p',k,'--value').decode().strip()
    check(prop('WorkingDirectory')==str(ROOT) and prop('ActiveState')=='active' and ROOT.resolve()==ROOT,'Unexpected staff service')
    pid=prop('MainPID')
    check(pid.isdigit() and int(pid)>1,'No staff service running')
    node='/proc/'+pid+'/exe'
    gw=ROOT/'gateway.cjs';html=ROOT/'index.html';old=ROOT/OLD_JS
    pinned('auth',read(ROOT/'auth.cjs'))
    g,h,j,r=map(read,[gw,html,old,WEB])
    if APP.encode() in h:
        check(read(ROOT/CSS)==THEME.encode() and UI.encode() in read(ROOT/JS) and HOOK.encode() in g and b'Selected in the Teyza app' in r and sql("SELECT (to_regprocedure('"+SIG+"') IS NOT NULL)::int;")=="1",'Partial installation')
        verify([(ADMIN+'/admin/',h),(ADMIN+APP,read(ROOT/JS)),(ADMIN+STYLE,read(ROOT/CSS)),(FORM,r)])
        print('Teyza verification desk is already installed and served.');return
    nh,nj=layout(pinned('html',h),pinned('js',j))
    nr=registration(pinned('web',r))
    ng=gateway(g.decode())
    check(all(not os.path.lexists(ROOT/n) for n in (JS,CSS)),'New Admin assets already exist')
    verify([(ADMIN+'/admin/',h),(ADMIN+OLD,j),(FORM,r)])
    for code in (ng,nj):run(node,'--check','-',data=code.encode())
    run(node,'--input-type=module','--check','-',data=nr.encode())
    check(sql("SELECT (to_regprocedure('"+SIG+"') IS NULL)::int;")=='1','Inbox function already exists')
    # Validate every queried column in a rollback, without emitting data or faking credentials.
    query=SQL[SQL.index(' WITH entries AS'):SQL.index(' RETURN payload;')]
    smoke="DO $$ DECLARE p_filter text:='pending';p_offset int:=0;payload jsonb; BEGIN "+query+" IF payload IS NULL THEN RAISE EXCEPTION 'Empty projection'; END IF; END $$;"
    acl="SELECT (has_function_privilege('teyza_staff_app','"+SIG+"','EXECUTE') AND NOT has_table_privilege('teyza_staff_app','teyza_registration.approved_location_followups','SELECT,UPDATE') AND NOT EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.oid=to_regprocedure('"+SIG+"') AND a.grantee=0))::int;"
    check(sql("BEGIN;SET LOCAL statement_timeout='10s';\n"+SQL+smoke+acl+'ROLLBACK;')=='1','Unexpected inbox access')
    print('Read-only checks passed. Admin, location inbox, registration and session guards verified.',flush=True)
    if not install:return
    plan=[(ROOT/JS,None,nj.encode(),old.stat()),(ROOT/CSS,None,THEME.encode(),old.stat()),
          (WEB,r,nr.encode(),WEB.stat()),(gw,g,ng.encode(),gw.stat()),(html,h,nh.encode(),html.stat())]
    backup=Path(tempfile.mkdtemp(prefix='teyza-review-backup-',dir='/root'))
    for p,b,after,m in plan:
        if b is not None:(backup/p.name).write_bytes(b)
    print('Private rollback backup:',backup,flush=True)
    committed=False;changed=[]
    try:
        sql('BEGIN;SET LOCAL lock_timeout=\'4s\';\n'+SQL+'COMMIT;');committed=True
        for p,b,after,m in plan:
            check((not os.path.lexists(p)) if b is None else read(p)==b,'Concurrent change to '+p.name)
            write(p,after,m);changed.append((p,b,after,m))
        run('systemctl','restart',UNIT)
        verify([(ADMIN+'/admin/',nh.encode()),(ADMIN+APP,nj.encode()),(ADMIN+STYLE,THEME.encode()),(FORM,nr.encode())])
    except BaseException:
        for p,b,after,m in reversed(changed):
            check(read(p)==after,'Concurrent edit during rollback. Review the private backup.')
            if b is None:p.unlink()
            else:write(p,b,m)
        if committed:sql('DROP FUNCTION '+SIG+';')
        if changed:run('systemctl','restart',UNIT)
        verify([(ADMIN+'/admin/',h),(ADMIN+OLD,j),(FORM,r)])
        print('Original application files restored.');raise
    print('VERIFICATION DESK ACTIVE. Location inbox and exact business claim selection served. No decisions, billing or ownership changed.')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['preflight','install'])
    main(parser.parse_args().action=='install')
