#!/usr/bin/env python3
"""Scoped full-Admin idle upgrade. Preserve non-Admin idle and absolute expiry.
Patch only the diagnosed live staff session guards; retain private rollback files.
No payment, registration, directory, or advertisement mutation.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
STAFF=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
OLD_ASSET="app-advertising-studio-v5.js"
NEW_ASSET="app-advertising-studio-v5-idle10.js"
OLD_ROUTE=b"/admin/staff-v72-advertising-studio-v5.js"
NEW_ROUTE=b"/admin/staff-v72-advertising-studio-v5-idle10.js"
UI_PIN="295f36abb3f06b33ea9d278f3c1132d71048b35c"
OLD="s.last_activity_at>statement_timestamp()-interval '5 minutes'"
NEW="s.last_activity_at>statement_timestamp()-(CASE WHEN s.role='admin' THEN interval '10 minutes' ELSE interval '5 minutes' END)"
FUNCTIONS={
 ("teyza","app_registration_dashboard"),("teyza","crm_v7_list"),
 ("teyza","email_v72_list"),("teyza","email_v72_open"),
 ("teyza","mail_v6_allowed"),("teyza","mail_v6_staff"),
 ("teyza","manage_nbc_staff"),("teyza","nbc_ops"),
 ("teyza","nbc_ops_v5"),("teyza_registration","active_admin"),
}
INVENTORY="""SELECT coalesce(json_agg(json_build_object(
 'schema',n.nspname,'name',p.proname,'oid',p.oid,'definition',pg_get_functiondef(p.oid),
 'source',p.prosrc,'owner',p.proowner,'acl',p.proacl::text,'config',p.proconfig,
 'securityDefiner',p.prosecdef,'arguments',pg_get_function_identity_arguments(p.oid))
 ORDER BY n.nspname,p.proname),'[]'::json)::text
 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname IN ('teyza','teyza_registration') AND p.prokind='f'
 AND p.prosrc ILIKE '%last_activity_at%'"""
AUTH_IDENTITY=b"idleMs:IDLE_MS"
AUTH_NEW_IDENTITY=b"idleMs:r.role==='admin'?ADMIN_IDLE_MS:IDLE_MS"
AUTH_CONST=b"const IDLE_MS=300000;"
AUTH_NEW_CONST=b"const IDLE_MS=300000;\nconst ADMIN_IDLE_MS=600000;"
MANUAL=b"""$('continue').onclick=async()=>{if(!token)return;const g=generation,t=token;$('continue').disabled=true;try{const r=await api('activity',{activityId:++activityId},t);if(g===generation){deadline=Date.now()+r.identity.idleMs;$('workspace-status').textContent='Session renewed.';}}catch(e){if(g===generation)handleError(e,'workspace-status');}finally{$('continue').disabled=false;}};"""
AUTO=b"""
// Full Admin activity is renewed only by a trusted user gesture, never polling.
function fullAdminIdle(){return identity?.role==='admin'&&identity.scope==='full';}
let adminGestureTimer=0,adminGestureBusy=false,adminGestureLast=0,adminGesturePending=null;
const adminIdleHidden=new Map();
function resetAdminIdleActivity(){
 clearTimeout(adminGestureTimer);adminGestureTimer=0;adminGestureBusy=false;
 adminGestureLast=0;adminGesturePending=null;
}
function syncAdminIdleControls(){
 if(!fullAdminIdle()){
  for(const [node,old] of adminIdleHidden){node.hidden=old.hidden;if(old.display)node.style.setProperty('display',old.display,old.priority);else node.style.removeProperty('display');}
  adminIdleHidden.clear();return;
 }
 const workspace=$('workspace'),countdown=$('countdown'),manual=$('continue'),logout=$('logout');
 const hide=node=>{if(!node||node===logout||node.contains(logout)||node===workspace)return;
  if(!adminIdleHidden.has(node))adminIdleHidden.set(node,{hidden:node.hidden,display:node.style.getPropertyValue('display'),priority:node.style.getPropertyPriority('display')});
  node.hidden=true;node.style.setProperty('display','none','important');
 };
 // Hide the label independently if it shares a row with the Logout button.
 const walker=document.createTreeWalker(workspace,NodeFilter.SHOW_TEXT);const labels=[];
 while(walker.nextNode())if(/^\\s*Session idle time remaining\\s*:?\\s*$/i.test(walker.currentNode.nodeValue||''))labels.push(walker.currentNode);
 for(const text of labels){const span=document.createElement('span');text.parentNode.insertBefore(span,text);span.append(text);hide(span);}
 hide(countdown);hide(manual);
}
function flushAdminIdleActivity(){
 if(adminGestureBusy||adminGestureTimer||!adminGesturePending)return;
 const pending=adminGesturePending;
 if(!token||!fullAdminIdle()||pending.g!==generation||pending.t!==token||document.visibilityState!=='visible'||Date.now()-pending.at>2500){adminGesturePending=null;return;}
 if(Date.now()>=deadline){adminGesturePending=null;void signOut('Session expired. Sign in again.');return;}
 const delay=Math.max(0,1000-(Date.now()-adminGestureLast));
 if(delay){adminGestureTimer=setTimeout(()=>{adminGestureTimer=0;flushAdminIdleActivity();},delay);return;}
 adminGesturePending=null;adminGestureBusy=true;
 const g=generation,t=token,sent=Date.now();adminGestureLast=sent;
 api('activity',{activityId:++activityId},t).then(r=>{
  if(g!==generation||t!==token)return;
  if(r.identity?.idleMs!==600000||r.identity?.role!=='admin'||r.identity?.scope!=='full'){void signOut('Session policy changed. Sign in again.');return;}
  deadline=sent+r.identity.idleMs;
 }).catch(e=>{if(g===generation&&t===token)handleError(e,'workspace-status');}).finally(()=>{
  if(g===generation&&t===token){adminGestureBusy=false;flushAdminIdleActivity();}
 });
}
function noteAdminIdleActivity(event){
 if(!event.isTrusted||!token||!fullAdminIdle()||document.visibilityState!=='visible')return;
 if(Date.now()>=deadline){void signOut('Session expired. Sign in again.');return;}
 adminGesturePending={g:generation,t:token,at:Date.now()};flushAdminIdleActivity();
}
for(const event of ['pointerdown','keydown','wheel','touchmove','input','change'])document.addEventListener(event,noteAdminIdleActivity,{capture:true,passive:true});
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState!=='visible'){clearTimeout(adminGestureTimer);adminGestureTimer=0;adminGesturePending=null;}
 else if(token&&Date.now()>=deadline)void signOut('Session expired. Sign in again.');
});
"""
COUNTDOWN=b"""setInterval(()=>{if(!token)return;const sec=Math.ceil((deadline-Date.now())/1000);if(sec<=0){signOut('Session expired. Sign in again.');return;}$('countdown').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');},1000);"""
NEW_COUNTDOWN=b"""setInterval(()=>{if(!token)return;const sec=Math.ceil((deadline-Date.now())/1000);if(sec<=0){signOut('Session expired. Sign in again.');return;}if(!fullAdminIdle())$('countdown').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');},1000);"""
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected file: "+path.name)
    for p in (path,*path.parents):
        s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted source path: "+path.name)
    return path.read_bytes()
def one(raw,a,b):
    need(raw.count(a)==1,"Unexpected source anchor: "+str(a[:100]))
    return raw.replace(a,b,1)
def auth_candidate(raw):
    if AUTH_NEW_CONST in raw:
        need(raw.count(AUTH_NEW_CONST)==1 and raw.count(AUTH_NEW_IDENTITY)==1 and raw.count(NEW.encode())==1 and OLD.encode() not in raw,"Mixed authentication policy")
        return raw
    raw=one(raw,AUTH_CONST,AUTH_NEW_CONST)
    raw=one(raw,AUTH_IDENTITY,AUTH_NEW_IDENTITY)
    return one(raw,OLD.encode(),NEW.encode())
def browser_candidate(raw,check_pin=True):
    pos=raw.rfind(b"\n// Session-bound Admin growth centre.")
    need(pos>=0,"Existing advertising bundle missing")
    suffix=raw[pos+1:]
    if check_pin:need(blob(suffix) in (UI_PIN,"5f71dc460161030484e73c4c79a59754b6d695a6"),"Unexpected advertising source; install independent ads first")
    shell=raw[:pos+1]
    shell=one(shell,b"identity=r.identity;deadline=Date.now()+identity.idleMs;",b"identity=r.identity;resetAdminIdleActivity();deadline=Date.now()+identity.idleMs;")
    shell=one(shell,b"$('workspace').hidden=false;buildNav();",b"$('workspace').hidden=false;buildNav();syncAdminIdleControls();")
    shell=one(shell,b"generation++;token=null;identity=null;deadline=0;",b"resetAdminIdleActivity();generation++;token=null;identity=null;deadline=0;")
    shell=one(shell,MANUAL,MANUAL.replace(b"if(!token)return;",b"if(!token||fullAdminIdle())return;",1)+AUTO)
    shell=one(shell,COUNTDOWN,NEW_COUNTDOWN)
    return shell+suffix
def gateway_candidate(raw):
    old=b"'"+OLD_ROUTE+b"':['"+OLD_ASSET.encode()+b"','text/javascript; charset=utf-8']"
    new=b"'"+NEW_ROUTE+b"':['"+NEW_ASSET.encode()+b"','text/javascript; charset=utf-8']"
    if new in raw:
        need(raw.count(new)==1 and raw.count(old)==1,"Mixed gateway mappings")
        return raw
    return one(raw,old,old+b","+new)
def index_candidate(raw):
    old=b'src="'+OLD_ROUTE+b'"';new=b'src="'+NEW_ROUTE+b'"'
    need(raw.count(b'id="countdown"')==1 and raw.count(b'id="continue"')==1 and raw.count(b'id="logout"')==1,"Existing session controls differ")
    if new in raw:
        need(raw.count(new)==1 and old not in raw,"Mixed Admin asset references")
        return raw
    return one(raw,old,new)
def inventory(m):return json.loads(m.psql(INVENTORY))
def database_plan(rows):
    need(len(rows)==len(FUNCTIONS) and {(r["schema"],r["name"]) for r in rows}==FUNCTIONS,"Unexpected database session function inventory")
    old_count=0;new_count=0;updated=[]
    for r in rows:
        source=r["source"];definition=r["definition"]
        if source.count(OLD)==1 and NEW not in source:
            old_count+=1
            target={**r,"source":one(source,OLD,NEW),"definition":one(definition,OLD,NEW)}
        elif source.count(NEW)==1 and OLD not in source and definition.count(NEW)==1:
            new_count+=1;target=dict(r)
        else:raise RuntimeError("Unexpected idle guard: "+r["schema"]+"."+r["name"])
        updated.append(target)
    need(old_count==len(rows) or new_count==len(rows),"Mixed database idle policies; manual review required")
    return updated,old_count>0
def database_script(before,after,expire=False):
    lines=["BEGIN;","SET LOCAL lock_timeout='8s';","SET LOCAL statement_timeout='45s';","DO $idle_guard$ BEGIN"]
    for r in before:
        digest=hashlib.md5(r["definition"].encode()).hexdigest()
        lines.append(" IF (SELECT md5(pg_get_functiondef(oid)) FROM pg_proc WHERE oid="+str(int(r["oid"]))+") IS DISTINCT FROM '"+digest+"' THEN RAISE EXCEPTION 'Concurrent session definition change'; END IF;")
    lines.append("END $idle_guard$;")
    if expire:
        # Do not resurrect sessions that had already exceeded the former Admin limit.
        lines.append("UPDATE teyza.staff_sessions SET absolute_expires_at=statement_timestamp() WHERE role='admin' AND last_activity_at<=statement_timestamp()-interval '5 minutes' AND absolute_expires_at>statement_timestamp();")
    for r in after:lines.append(r["definition"].rstrip().rstrip(";")+";")
    lines.append("COMMIT;")
    return ("\n".join(lines)+"\n").encode()
def same_inventory(actual,expected):
    # pg_get_functiondef formatting is not the security boundary: compare exact
    # body and all catalog identity/ACL/owner/search_path fields as well.
    fields=("schema","name","oid","source","owner","acl","config","securityDefiner","arguments")
    return len(actual)==len(expected) and all(all(a[k]==b[k] for k in fields) for a,b in zip(actual,expected))
def load():
    need(blob(trusted(MANAGER))==MANAGER_PIN,"Existing address manager differs")
    spec=importlib.util.spec_from_file_location("address",MANAGER)
    address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
    _,g=address.load();return address,g
def install(address,g):
    m=g.m
    need(g.STAFF==STAFF,"Unexpected live staff root")
    pay=g.duration.verified_live();state=address.health(g);baseline=m.public_baseline()
    merchant_pids={u:m.output(["systemctl","show",u,"-p","MainPID","--value"]) for u in m.UNITS}
    g.wait_staff();g.wait_review()
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Staff service inactive")
    node=m.root_path(Path("/proc")/pid/"exe")
    old_path=STAFF/OLD_ASSET;new_path=STAFF/NEW_ASSET
    old=trusted(old_path);new=browser_candidate(old)
    paths={"auth":STAFF/"auth.cjs","gateway":STAFF/"gateway.cjs","index":STAFF/"index.html"}
    plan={}
    for key,path in paths.items():
        raw=trusted(path);candidate={"auth":auth_candidate,"gateway":gateway_candidate,"index":index_candidate}[key](raw)
        plan[key]=(path,raw,candidate,path.stat())
    existing=trusted(new_path) if os.path.lexists(new_path) else None
    need(existing is None or existing==new,"Unexpected session browser asset")
    plan["browser"]=(new_path,existing,new,old_path.stat())
    before=inventory(m);after,db_change=database_plan(before)
    changed_policy=plan["auth"][1]!=plan["auth"][2]
    need(changed_policy==db_change,"Mixed browser authentication and database policies; manual review required")
    with tempfile.TemporaryDirectory(prefix="teyza-idle-check-",dir="/root") as d:
        for k in ("auth","gateway","browser"):
            p=Path(d)/(k+".cjs");p.write_bytes(plan[k][2]);m.command([node,"--check",p])
    g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
    backup=Path(tempfile.mkdtemp(prefix="teyza-admin-idle-backup-",dir="/root"))
    for key,(path,raw,_,_) in plan.items():
        if raw is not None:m.write_private(backup/key,raw)
    m.write_private(backup/"database-functions.json",json.dumps(before).encode())
    m.write_private(backup/"manifest.json",json.dumps({k:str(v[0]) for k,v in plan.items()}).encode())
    changed=[];db_applied=False;restarted=False
    try:
        need(same_inventory(inventory(m),before),"Concurrent database change")
        if db_change:
            m.command(m.PSQL+["-w","-f","-"],data=database_script(before,after,True),timeout=90);db_applied=True
        need(same_inventory(inventory(m),after),"Database policy verification failed")
        print("TEN DATABASE SESSION GUARDS VERIFIED; NON-ADMIN AND ABSOLUTE LIMITS RETAINED",flush=True)
        for key in ("auth","browser","gateway","index"):
            path,raw,candidate,metadata=plan[key]
            need((raw is None and not os.path.lexists(path)) or (raw is not None and path.read_bytes()==raw),"Concurrent source change: "+key)
            if raw==candidate:continue
            g.atomic(path,candidate,metadata);changed.append(key)
        if changed:
            restarted=True;m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        g.wait_staff();g.wait_review()
        need(g.checked_admin_probe("/admin/",200)==plan["index"][2],"New Admin HTML not served")
        need(g.checked_admin_probe(NEW_ROUTE.decode(),200)==new,"New session bundle not served")
        need(g.checked_admin_probe(OLD_ROUTE.decode(),200)==old,"Previous advertising asset changed")
        g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
        g.checked_admin_probe("/internal/registration-review/growth-ad-studio",403,post=True,socket=g.SOCKET,invalid=True)
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline and all(m.output(["systemctl","show",u,"-p","MainPID","--value"])==p for u,p in merchant_pids.items()),"Unrelated payment or service change")
    except BaseException:
        for key in reversed(changed):
            path,raw,candidate,metadata=plan[key]
            need(path.read_bytes()==candidate,"Concurrent source change; private backup: "+str(backup))
            if raw is None:path.unlink()
            else:g.atomic(path,raw,metadata)
        if db_applied:
            actual=inventory(m);need(same_inventory(actual,after),"Concurrent SQL change; private backup: "+str(backup))
            m.command(m.PSQL+["-w","-f","-"],data=database_script(actual,before),timeout=90)
            need(same_inventory(inventory(m),before),"Rollback database verification failed")
        if restarted:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        print("SESSION POLICY AND ASSETS RESTORED; PREVIOUSLY EXPIRED SESSIONS REMAIN EXPIRED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("FULL ADMIN IDLE LIMIT: 10 MINUTES",flush=True)
    print("FULL ADMIN COUNTDOWN AND MANUAL RENEWAL: HIDDEN",flush=True)
    print("TRUSTED USER ACTIVITY RENEWAL: LIVE; POLLING DOES NOT RENEW",flush=True)
    print("NBC AND SUPPORT IDLE LIMIT: 5 MINUTES; ABSOLUTE EXPIRY UNCHANGED",flush=True)
    print("PAYSTACK, ADVERTISING AND REGISTRATION SERVICES UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["install"]);parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    address,g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(address,g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
