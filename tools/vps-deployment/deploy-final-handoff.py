#!/usr/bin/env python3
"""Pinned Teyza final-only registration and mobile handoff release. Notifications stay held; billing unchanged."""
import fcntl, hashlib, json, os, re, shutil, stat, subprocess, sys, tempfile, time, zipfile
from pathlib import Path
os.umask(0o077)
P="services/teyza-vps-registration/"
ADMIN=Path("/opt/teyza-staff-v72-email-411566186bb8da63/app-real-review.js")
RUNTIME=Path("/opt/teyza-registration-live-services")/P
BACKEND=RUNTIME/"real-evidence-admin.cjs"
NODE="/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node"
STAFF="teyza-staff.service"
REVIEW="teyza-public-review.service"
LOCK=Path("/etc/teyza-github-deploy/operation.lock")
W="web/app-first/public/"
WEBROOT=Path("/opt/teyza-public-registration-site")
EVIDENCE="teyza-public-evidence.service"
SERVICES=[STAFF,REVIEW,EVIDENCE]
EARLIER={"services/teyza-vps-registration/registration-policy.cjs":"cd4cded3a7eb7b79b775dbd29dcfec6a053c47b7","services/teyza-vps-registration/admin-public-review-ui.js":"5cb3c1015649bbb7ca904e664540a4bcdcd56468","web/app-first/public/business-registration-real.css":"f1a3775d86438454edda7058b75234a4b76dff8f","web/app-first/public/js/registration-real-evidence.mjs":"e9cb06183e3149aadd6d1b8f1b3d848855708198","web/app-first/public/js/registration-public-identity.mjs":"e541bae6e108979847d1f234f0d3a7774d34359c"}
OLD={"services/teyza-vps-registration/014_real_evidence_review.sql":"6cfafe738f6c852f7dd608592f99c1c23a99f7f7","services/teyza-vps-registration/018_public_evidence_integration.sql":"aac4cf383d9d88ff0d34b7d12b552fdc297c0314","services/teyza-vps-registration/019_public_membership_selection.sql":"83383252276a2613e2fc9bc67ae1402ecf46a940","services/teyza-vps-registration/021_public_final_approval.sql":"0487befe932f54414be3dab4690e3d504d5f8abd","services/teyza-vps-registration/028_saved_address_review.sql":"9282d09523daeb94f64265d6fc9c3767d08ad39d","services/teyza-vps-registration/029_welcome_listing_voucher.sql":"678e82167cecfebd70c6e175f8da9420b34128d6","services/teyza-vps-registration/030_teyza_service_selection.sql":"2130bebf9e447bb3d7fc75e42f91fa0d43d7eadc","services/teyza-vps-registration/registration-policy.cjs":"9cabfed20e24a6b5bdc3877521cdcfa713c0cb28","services/teyza-vps-registration/admin-public-review-ui.js":"d8222a6eae389baec1af46b4678b82ff40c8e652","services/teyza-vps-registration/public-evidence-gateway.cjs":"d52e4cfdfd5024df0d0e05a0cb3a29d1fe098cad","web/app-first/public/business-registration-public.html":"466328498708d62f8fbbcd6010d5874f0a1d41a5","web/app-first/public/business-registration-real.css":"53aed2378615db1a0bbf0e23115c0254a240898f","web/app-first/public/js/registration-form-model.mjs":"465155acf71cd5e7ca9627229287b01ae03dde07","web/app-first/public/js/registration-public-evidence.mjs":"2510792512ad2bfc10caa85e8aab2377d1224cf4","web/app-first/public/js/registration-public-identity.mjs":"06ed7466ea71bf9c379d66e11705eee38d6a4cb2","web/app-first/public/js/registration-real-entry.mjs":"8d57c79b8b7830b4d22552d09b61f2b258e95726","web/app-first/public/js/registration-real-evidence.mjs":"0373a3021d3a86a3802025166916b6f0227c9421"}
NEW={"services/teyza-vps-registration/registration-policy.cjs":"9cabfed20e24a6b5bdc3877521cdcfa713c0cb28","services/teyza-vps-registration/admin-public-review-ui.js":"e032db3b7d6a76f383115a2a43ee8d91acb05b54","services/teyza-vps-registration/public-evidence-gateway.cjs":"edadc1c97e5edee3ba40ac79655f581d2e2be100","web/app-first/public/business-registration-public.html":"f033da265a443d7394b8e241a8a285d522872824","web/app-first/public/business-registration-real.css":"7e6e0d6d4be9479f3d79177371eddda205139db0","web/app-first/public/js/registration-form-model.mjs":"e501b4a0dc1871760fe4b3a8e7372038778f006e","web/app-first/public/js/registration-public-evidence.mjs":"a3a504bfe85dbede81515025cd39cab27bd96d91","web/app-first/public/js/registration-public-identity.mjs":"dc92b98ce96874cbacb7a7205a7e490ab4c94445","web/app-first/public/js/registration-real-entry.mjs":"be241679af7ddc3ec3a3f0651b6ab34a34e83a3c","web/app-first/public/js/registration-real-evidence.mjs":"21b3b9e9be7c907c8ba2a72cf722d6a7e7df10ce","services/teyza-vps-registration/030_teyza_service_selection.sql":"2130bebf9e447bb3d7fc75e42f91fa0d43d7eadc","services/teyza-vps-registration/031_final_registration_workflow.sql":"77b4eb7269f3bba6c819a2f1420a599dc2436f30","services/teyza-vps-registration/032_registration_decision_delivery.sql":"02a7ee3e55ea12adc331c5e678869f0e289ca12b","services/teyza-vps-registration/registration-decision-worker.cjs":"4fb420a08adabf51ed4db8d0364ec6f7f20625c9","services/teyza-vps-registration/teyza-registration-notifier.service":"55a96204ef73f93d2a486aa43cc6e077a47a0c07","services/teyza-vps-registration/teyza-registration-notifier.timer":"c4df931da8c917391b29cbe2b2cebff281de9f59","services/teyza-vps-registration/REGISTRATION-DECISION-DELIVERY.md":"29f21618e131478921cb4fe1a50430ed77b775be"}
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    r=subprocess.run([str(a) for a in args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    if r.returncode!=0:
        if args[0]=="runuser" and "psql" in args:
            # Report SQLSTATE, not SQL text, credentials or customer records.
            codes=re.findall(r"(?:ERROR|FATAL|PANIC):\s*([0-9A-Z]{5})\b",r.stderr.decode(errors="replace"))
            if codes:print("POSTGRESQL SQLSTATE:",",".join(codes),file=sys.stderr,flush=True)
        raise RuntimeError("Command failed: "+str(args[0])+" (exit "+str(r.returncode)+")")
    return r.stdout
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def norm(b):return b.replace(b"\r\n",b"\n")
def safe(path):
    m=path.lstat()
    need(stat.S_ISREG(m.st_mode) and path.resolve()==path and m.st_uid==0 and not m.st_mode&0o022,"Untrusted target: "+path.name)
    return m
def load(path,expected):
    with zipfile.ZipFile(path) as z:
        entries=[x for x in z.infolist() if not x.is_dir()]
        need(sorted(x.filename for x in entries)==sorted(expected),"Unexpected package contents")
        result={}
        for x in entries:
            need(x.file_size<2000000,"Unexpected package size")
            b=norm(z.read(x));need(blob(b)==expected[x.filename],"Pinned source mismatch: "+x.filename)
            result[x.filename]=b
        return result
def psql(sql):
    return run(["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=sqlstate","-d","teyza_staff","-c",sql],timeout=45).decode().strip()
def apply(sql):
    run(["runuser","-u","postgres","--","psql","-X","-w","-q","-1","-v","ON_ERROR_STOP=1","-v","VERBOSITY=sqlstate","-d","teyza_staff","-f","-"],sql,timeout=60)
# Compare only reviewed function sources, preserving each existing privilege.
FUNCTIONS=[
 ("public_real_attestation_status(text,text,text,text)","018_public_evidence_integration.sql",True,"teyza_public_evidence"),
 ("public_membership_context(uuid)","019_public_membership_selection.sql",False,None),
 ("public_membership_choose(text,text,text,text,text,text,text,boolean)","029_welcome_listing_voucher.sql",True,"teyza_public_evidence"),
 ("final_current_membership(uuid,jsonb)","021_public_final_approval.sql",False,None),
 ("public_final_admin_context(bytea,uuid,integer)","021_public_final_approval.sql",True,"teyza_real_review"),
 ("public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)","030_teyza_service_selection.sql",True,"teyza_real_review"),
 ("final_owner_projection(uuid)","021_public_final_approval.sql",False,None),
 ("public_final_admin_queue(bytea,integer)","030_teyza_service_selection.sql",True,"teyza_real_review"),
 ("real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)","028_saved_address_review.sql",True,"teyza_real_review"),
 ("real_review_status(text,text,text,text)","014_real_evidence_review.sql",True,None),
 ("public_final_submit(text,text,text,text,integer,jsonb,text,boolean)","030_teyza_service_selection.sql",True,"teyza_public_evidence")
]
DECISION_FUNCTIONS=[
 ("follow_submitted_evidence_review()","031_final_registration_workflow.sql"),
 ("record_final_registration_decision()","031_final_registration_workflow.sql"),
 ("claim_registration_decision(text,timestamptz,uuid)","032_registration_decision_delivery.sql"),
 ("settle_registration_decision(uuid,text,text)","032_registration_decision_delivery.sql")
]
ADDED=[
 ("ensure_welcome_voucher(uuid,uuid)",False,None),
 ("admin_issue_welcome_voucher(bytea,uuid)",True,"teyza_real_review")
]
def canonical_sql_body(value):
    # Git/Windows SQL archives and the live PostgreSQL catalog may use
    # different line endings. Do not ignore indentation or SQL changes.
    return value.replace("\r\n","\n").strip()
def body(sql,signature):
    name=signature.split("(",1)[0]
    pattern=r"CREATE (?:OR REPLACE )?FUNCTION teyza_registration\."+re.escape(name)+r"\([\s\S]*?AS \$fn\$([\s\S]*?)\$fn\$;"
    matches=re.findall(pattern,sql.decode())
    need(len(matches)==1,"Unexpected SQL function source: "+name)
    return canonical_sql_body(matches[0])
def db_body(sig):
    raw=bytes.fromhex(psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid='teyza_registration."+sig+"'::regprocedure")).decode()
    canonical=canonical_sql_body(raw)
    if "\r\n" in raw:print("DATABASE LINE ENDINGS NORMALIZED:",sig,flush=True)
    return canonical
def acl(sig,definer,role):
    oid="'teyza_registration."+sig+"'::regprocedure"
    query=("SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'config',proconfig,'acl',proacl,'language',prolang,"
           "'public',EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),"
           "'staff',has_function_privilege('teyza_staff_app',oid,'EXECUTE'),'review',has_function_privilege('teyza_real_review',oid,'EXECUTE'),"
           "'evidence',has_function_privilege('teyza_public_evidence',oid,'EXECUTE')) FROM pg_proc WHERE oid="+oid)
    row=json.loads(psql(query))
    need(row["owner"]=="postgres" and row["definer"] is definer and row["public"] is False and row["staff"] is False
         and row["review"] is (role=="teyza_real_review") and row["evidence"] is (role=="teyza_public_evidence"),"Unexpected database privileges: "+sig)
    return row
def exists(sig):
    return psql("SELECT (to_regprocedure('teyza_registration."+sig+"') IS NOT NULL)::text")=="true"
def schema_present():
    table=psql("SELECT (to_regclass('teyza_registration.welcome_listing_vouchers') IS NOT NULL)::text")=="true"
    column=psql("SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='teyza_registration.public_membership_intents'::regclass AND attname='welcome_voucher' AND NOT attisdropped)::text")=="true"
    check=psql("SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='teyza_registration.public_membership_intents'::regclass AND conname='membership_voucher_origin_check')::text")=="true"
    flags=[table,column,check]+[exists(sig) for sig,_,_ in ADDED]
    need(all(flags) or not any(flags),"Partial or unexpected voucher schema; inspect before deploying")
    return all(flags)
def voucher_acl():
    for table in ("welcome_listing_vouchers","public_membership_intents"):
        for role in ("teyza_staff_app","teyza_real_review","teyza_public_evidence"):
            need(psql("SELECT (NOT has_table_privilege('"+role+"','teyza_registration."+table+"','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))::text")=="true","Unexpected voucher table grants")
    need(psql("SELECT (NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='teyza_registration.welcome_listing_vouchers'::regclass AND a.grantee=0))::text")=="true","Public voucher table grants")
def audit_acl():
    need(psql("SELECT (NOT has_table_privilege('teyza_real_review','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('teyza_staff_app','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('teyza_public_evidence','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE'))::text")=="true","Unexpected location audit grants")
def curl(host,route,status=False,method="GET"):
    args=["curl","--disable","--noproxy","*","--resolve",host+":443:127.0.0.1","--request",method,"-sS","--max-time","10"]
    return run(args+(["-o","/dev/null","-w","%{http_code}"] if status else ["-f"])+["https://"+host+route])
def health(socket):
    return json.loads(run(["curl","--disable","--noproxy","*","--unix-socket",socket,"-fsS","--max-time","8","http://localhost/health"]))
def readiness():
    need(all(run(["systemctl","is-active",s]).strip()==b"active" for s in SERVICES),"Registration service unavailable")
    need(curl("admin.teyza.co.za","/admin/",True)==b"200","Admin unavailable")
    e=health("/run/teyza-public-evidence/evidence.sock")
    r=health("/run/teyza-public-review/review.sock")
    p=health("/run/teyza-public-payment/payment.sock")
    need(e.get("evidenceRuntimeReady") is True and e.get("paymentsEnabled") is True and r.get("reviewReady") is True and p.get("paymentReady") is True,"Registration service not ready")
    card="/api/registration/v1/public-evidence/card-start"
    need(curl("teyza.co.za",card,True)==b"503","Pilot card route is not locked")
    need(curl("teyza.co.za",card,True,"POST")==b"503","Pilot card POST is not locked")
    need(curl("teyza.co.za","/api/registration/v1/public-intake/readiness",True)==b"403","Unexpected intake route state")
    need(run(["systemctl","show","teyza-listing-billing.timer","-p","ActiveState","--value"]).strip()==b"inactive","Automatic listing billing is not inactive")
    return hashlib.sha256(run(["nginx","-T"])).hexdigest()
def atomic(path,data):
    m=safe(path);fd,tmp=tempfile.mkstemp(prefix=".teyza-location-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data);f.flush();os.fsync(f.fileno())
            os.fchown(f.fileno(),m.st_uid,m.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode))
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def ui_plan(live,old,new):
    anchor=b"function resetRealReview(){"
    finance=anchor+b"\n clearTeyzaFinance();"
    old,new=old.rstrip(b"\n"),new.rstrip(b"\n")
    need(old.count(anchor)==new.count(anchor)==1,"Unexpected UI source")
    pairs=[(old,new),(old.replace(anchor,finance,1),new.replace(anchor,finance,1))]
    pairs += [(a.replace(b"\n",b"\r\n"),b.replace(b"\n",b"\r\n")) for a,b in pairs]
    matches=[(a,b) for a,b in pairs if live.count(a)==1]
    installed=[b for a,b in pairs if live.count(b)==1]
    if len(matches)==1 and not installed:return live.replace(*matches[0],1)
    if not matches and len(installed)==1:return live
    raise RuntimeError("Unknown Admin UI baseline; no changes made")
# Use the same route transformations applied by the original website installer.
def published(source,data):
    if source==W+"business-registration-public.html":
        for old,new in [(b'href="/business-registration-real.css"',b'href="/registration-release/business-registration-real.css"'),(b'src="/js/registration-public-identity.mjs"',b'src="/registration-release/js/registration-public-identity.mjs"')]:
            need(data.count(old)==1,"Unexpected HTML route anchor");data=data.replace(old,new)
    if source==W+"business-registration-real.css":
        old=b'url("/business-registration-pilot.css")';need(data.count(old)==1,"Unexpected CSS route anchor")
        data=data.replace(old,b'url("/registration-release/business-registration-form.css")')
    return data
def identity_variants(old,new):
    # The restricted guided deployment supported an exact earlier identity
    # variant without the approved-account billing interface. Preserve it.
    start=b"   if(f.state==='approved'){\n"
    end=b"   return;\n  }\n }catch"
    def split(data):
        need(data.count(start)==1 and data.count(end)==1,"Unexpected identity billing block")
        a=data.index(start);z=data.index(end,a)
        return data[:a]+data[z:],data[a:z]
    old_variant,old_block=split(old)
    new_variant,new_block=split(new)
    need(old_block==new_block,"Identity billing block changed; cannot preserve earlier interface safely")
    return old_variant,new_variant
def file_plan(source,live,old,new):
    baseline=published(source,old).rstrip(b"\n")
    candidate=published(source,new).rstrip(b"\n")
    current=norm(live).rstrip(b"\n")
    if current==candidate:return live
    if current==baseline:return candidate+b"\n"
    if source==W+"js/registration-public-identity.mjs":
        prior,updated=identity_variants(baseline,candidate)
        if current==updated:
            print("EARLIER IDENTITY VARIANT ALREADY UPDATED; BILLING UI UNCHANGED",flush=True)
            return live
        if current==prior:
            print("EARLIER IDENTITY VARIANT VERIFIED; BILLING UI UNCHANGED",flush=True)
            return updated+b"\n"
    raise RuntimeError("Unknown baseline: "+Path(source).name+"; normalized blob: "+blob(norm(live)))
def targets_and_routes():
    targets={ADMIN:P+"admin-public-review-ui.js",RUNTIME/"registration-policy.cjs":P+"registration-policy.cjs",RUNTIME/"public-evidence-gateway.cjs":P+"public-evidence-gateway.cjs"}
    routes={ADMIN:("admin.teyza.co.za","/admin/staff-v72-real-review.js")}
    for name in ("business-registration-public.html","business-registration-real.css","js/registration-form-model.mjs","js/registration-public-evidence.mjs","js/registration-public-identity.mjs","js/registration-real-entry.mjs","js/registration-real-evidence.mjs"):
        route="/"+name if name.endswith(".html") else "/registration-release/"+name
        dest=WEBROOT/route.lstrip("/")
        targets[dest]=W+name;routes[dest]=("teyza.co.za",route)
    return targets,routes
def recovered(expected,routes,nginx):
    deadline=time.monotonic()+90
    while True:
        try:
            if readiness()==nginx and all(curl(host,route)==expected[path] for path,(host,route) in routes.items()):return
        except Exception:pass
        need(time.monotonic()<deadline,"Services or published assets did not recover")
        time.sleep(2)
def plan_activity():
    return psql("SELECT (EXISTS(SELECT 1 FROM teyza_registration.public_final_submissions f CROSS JOIN LATERAL jsonb_array_elements_text(f.services) s(value) WHERE lower(s.value) LIKE 'teyza:%'))::text")=="true"
def verify_voucher_safeguards():
    need(schema_present(),"Migration 029 is required")
    for sig,definer,role in ADDED:acl(sig,definer,role)
    voucher_acl();audit_acl()
def istrue(sql):
    return psql("SELECT ("+sql+")::text")=="true"
def schema_flags():
    return (
        istrue("to_regclass('teyza_registration.decision_notification_outbox') IS NOT NULL"),
        istrue("EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='teyza_registration.real_capture_permits'::regclass AND attname='auto_issued' AND NOT attisdropped)"),
        istrue("EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='teyza_registration.real_review_requests'::regclass AND tgname='follow_submitted_evidence_review' AND tgenabled='O')"),
        istrue("EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='teyza_registration.public_final_submissions'::regclass AND tgname='record_final_registration_decision' AND tgenabled='O')"),
        istrue("EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_notifier')"),
        istrue("EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('teyza_registration.decision_notification_outbox') AND attname='attempt_token' AND NOT attisdropped)"),
        *[exists(sig) for sig,_ in DECISION_FUNCTIONS])
def verify_decision_schema(new):
    need(all(schema_flags()),"Incomplete final registration schema")
    need(istrue("EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_notifier' AND NOT rolcanlogin AND NOT rolsuper AND NOT rolinherit AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)"),"Notifier must remain disabled")
    need(istrue("NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE roleid=(SELECT oid FROM pg_roles WHERE rolname='teyza_registration_notifier') OR member=(SELECT oid FROM pg_roles WHERE rolname='teyza_registration_notifier'))"),"Unexpected notifier role membership")
    need(istrue("NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='teyza_registration.decision_notification_outbox'::regclass AND a.grantee=0)"),"Public decision table grants")
    for role in ("teyza_staff_app","teyza_real_review","teyza_public_evidence","teyza_registration_notifier"):
        need(istrue("NOT has_table_privilege('"+role+"','teyza_registration.decision_notification_outbox','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')"),"Unexpected decision table privileges")
    for sig,source in DECISION_FUNCTIONS:
        need(db_body(sig)==body(new[P+source],sig),"Decision function mismatch: "+sig)
        acl(sig,True,None)
        need(istrue("has_function_privilege('teyza_registration_notifier','teyza_registration."+sig+"','EXECUTE')")==source.startswith("032_"),"Unexpected notifier function privileges")
    need(istrue("EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='teyza_registration.real_capture_permits'::regclass AND conname='capture_issuer_check' AND convalidated)"),"Capture issuer constraint missing")
    need(istrue("EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='teyza_registration.decision_notification_outbox'::regclass AND conname='decision_attempt_shape' AND convalidated)"),"Decision attempt constraint missing")
    for unit in ("teyza-registration-notifier.service","teyza-registration-notifier.timer"):
        state=run(["systemctl","show",unit,"-p","ActiveState","--value"]).strip()
        need(state in (b"inactive",b"failed"),"Notifier unexpectedly active")
    print("FINAL REGISTRATION AND HELD NOTIFICATION SECURITY CHECKS: PASSED",flush=True)
def asset_plan(path,source,live,earlier,old,new):
    candidates=[old[source]]
    if source in earlier:candidates.append(earlier[source])
    for candidate in candidates:
        try:
            return ui_plan(live,candidate,new[source]) if path==ADMIN else file_plan(source,live,candidate,new[source])
        except RuntimeError:pass
    raise RuntimeError("Unknown file baseline: "+path.name+"; normalized blob: "+blob(norm(live)))
def count_existing():
    tables=("applications","public_final_submissions","public_membership_intents","welcome_listing_vouchers","consumed_vouchers","real_capture_permits","real_review_requests","public_listing_entitlements")
    return tuple(psql("SELECT count(*) FROM teyza_registration."+t) for t in tables)
def main():
    need(os.geteuid()==0 and len(sys.argv)==4,"Existing VPS administrator required")
    earlier,old,new=load(sys.argv[1],EARLIER),load(sys.argv[2],OLD),load(sys.argv[3],NEW)
    safe(LOCK)
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),"rb+") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        targets,routes=targets_and_routes()
        for path in targets:safe(path)
        need(run(["systemctl","show",STAFF,"-p","WorkingDirectory","--value"]).decode().strip()==str(ADMIN.parent),"Admin runtime differs")
        for svc,entry in [(REVIEW,"public-review-runtime.cjs"),(EVIDENCE,"public-evidence-runtime.cjs")]:
            execstart=run(["systemctl","show",svc,"-p","ExecStart","--value"]).decode()
            need(str(RUNTIME/entry) in execstart and NODE in execstart,"Private registration runtime differs")
        nginx=readiness();verify_voucher_safeguards()
        before={path:path.read_bytes() for path in targets};after={}
        for path,source in targets.items():
            if path in routes:
                host,route=routes[path];need(curl(host,route)==before[path],"Live asset differs: "+path.name)
            after[path]=asset_plan(path,source,before[path],earlier,old,new)
            print("FILE BASELINE VERIFIED:",path.name,flush=True)
        flags=schema_flags()
        need(all(flags) or not any(flags),"Partial migration 031/032; inspect before changing production")
        installed=all(flags)
        initial={};expected={};privileges={};definitions=[];service_states=[]
        prior030={"public_final_submit":"021_public_final_approval.sql","public_final_admin_queue":"021_public_final_approval.sql","public_final_admin_review":"029_welcome_listing_voucher.sql"}
        for sig,source,definer,role in FUNCTIONS:
            need(exists(sig),"Required function missing: "+sig)
            name=sig.split("(",1)[0]
            initial[sig]=db_body(sig)
            expected[sig]=body(new[P+("030_teyza_service_selection.sql" if name=="public_final_submit" else "031_final_registration_workflow.sql")],sig)
            baseline=body(old[P+source],sig)
            if installed:need(initial[sig]==expected[sig],"Installed migration differs: "+sig)
            elif name in prior030:
                prior=body(old[P+prior030[name]],sig)
                need(initial[sig] in (prior,baseline),"Unknown database baseline: "+sig)
                service_states.append(initial[sig]==baseline)
            else:need(initial[sig]==baseline,"Unknown database baseline: "+sig)
            privileges[sig]=acl(sig,definer,role)
            definitions.append(psql("SELECT pg_get_functiondef('teyza_registration."+sig+"'::regprocedure)")+"\n;\n")
            print("DATABASE BASELINE VERIFIED:",sig,flush=True)
        need(installed or all(service_states) or not any(service_states),"Partial migration 030; inspect before proceeding")
        needs030=not installed and not any(service_states)
        if needs030:need(not plan_activity(),"Existing plan selections require reconciliation before migration 030")
        def verify_database():
            for sig,source,definer,role in FUNCTIONS:
                need(db_body(sig)==expected[sig] and acl(sig,definer,role)==privileges[sig],"Database verification failed: "+sig)
            verify_voucher_safeguards();verify_decision_schema(new)
        if installed:verify_database()
        backup=Path(tempfile.mkdtemp(prefix="teyza-final-handoff-",dir="/root"))
        for path in targets:
            shutil.copy2(path,backup/path.name)
            need((backup/path.name).read_bytes()==before[path],"File backup mismatch")
            staged=backup/("candidate-"+path.name);staged.write_bytes(after[path])
            if staged.suffix in (".js",".mjs",".cjs"):run([NODE,"--check",staged])
        (backup/"original-functions.sql").write_text("".join(definitions),encoding="utf-8")
        (backup/"registration-schema-before.sql").write_bytes(run(["runuser","-u","postgres","--","pg_dump","--schema-only","--schema=teyza_registration","--no-password","-d","teyza_staff"],timeout=90))
        # Stage delivery code for a later authorized provider configuration.
        # No live service, timer, credentials or login role is enabled here.
        for name in ("registration-decision-worker.cjs","teyza-registration-notifier.service","teyza-registration-notifier.timer","REGISTRATION-DECISION-DELIVERY.md"):
            (backup/name).write_bytes(new[P+name])
        run([NODE,"--check",backup/"registration-decision-worker.cjs"])
        print("PINNED SOURCE, BASELINES AND PRIVATE BACKUP VERIFIED",flush=True)
        print("RECOVERY BACKUP:",backup,flush=True)
        if installed and before==after:
            need(curl("teyza.co.za","/api/registration/v1/public-evidence/final-status",True)==b"401","Native owner status route not verified")
            print("FINAL REGISTRATION AND APP HANDOFF ALREADY DEPLOYED",flush=True)
            return
        committed=installed
        started=False
        try:
            run(["systemctl","stop",*SERVICES],timeout=60)
            need(all(path.read_bytes()==before[path] for path in targets) and all(db_body(sig)==initial[sig] for sig in initial) and schema_flags()==flags,"Concurrent production change detected")
            counts=count_existing()
            for path in targets:
                if before[path]!=after[path]:atomic(path,after[path])
            if not installed:
                migration=(new[P+"030_teyza_service_selection.sql"]+b"\n" if needs030 else b"")+new[P+"031_final_registration_workflow.sql"]+b"\n"+new[P+"032_registration_decision_delivery.sql"]
                # All required migrations commit together; the apply helper
                # rolls the entire transaction back on any PostgreSQL error.
                print("APPLYING MIGRATIONS "+("030, " if needs030 else "")+"031 AND 032",flush=True)
                apply(b"SET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='30s';\n"+migration)
                committed=True
                print("DATABASE MIGRATIONS COMMITTED",flush=True)
            verify_database()
            need(count_existing()==counts,"Existing registration counts changed during deployment; inspect before continuing")
            run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
            started=True
            recovered(after,routes,nginx)
            verify_database()
            need(curl("teyza.co.za","/api/registration/v1/public-evidence/final-status",True)==b"401","Unauthenticated native status route must return 401")
            need(all(path.read_bytes()==after[path] for path in targets),"Final asset verification failed")
            print("MIGRATIONS 030, 031 AND 032: VERIFIED",flush=True)
            print("FINAL ADMIN APPROVAL AND RESPONSIVE REGISTRATION: DEPLOYED",flush=True)
            print("AUTOMATIC APP HANDOFF AND STORE FALLBACK: DEPLOYED",flush=True)
            print("AUTHENTICATED NATIVE OWNER STATUS ROUTE: VERIFIED (UNAUTHENTICATED ACCESS DENIED)",flush=True)
            print("NOTIFICATIONS HELD: PROVIDER CONFIGURATION AND DELIVERY ACCEPTANCE REQUIRED",flush=True)
            print("EXISTING APPLICATIONS AND VOUCHERS RETAINED; CARD LOCK AND BILLING INACTIVE",flush=True)
        except BaseException:
            # Never drop newly committed schema or automatically revert
            # approved applications, reserved vouchers or recorded decisions.
            try:
                run(["systemctl","stop",*SERVICES],timeout=60)
                if not committed:
                    committed=any(schema_flags())
                if not committed:
                    need(all(db_body(sig)==initial[sig] for sig in initial),"Database commit state uncertain")
                    for path in targets:
                        if path.read_bytes()!=before[path]:atomic(path,before[path])
                    run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
                    recovered(before,routes,nginx)
                    print("ORIGINAL FILES AND SERVICES RESTORED; NO MIGRATION COMMITTED",flush=True)
                else:
                    for path in targets:
                        if path.read_bytes()!=after[path]:atomic(path,after[path])
                    run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
                    print("COMMITTED DATABASE PRESERVED; CANDIDATE FILES RETAINED; ADMINISTRATOR INSPECTION REQUIRED",flush=True)
            except BaseException:
                print("RECOVERY INCOMPLETE: INSPECT PRIVATE BACKUP; DO NOT RERUN BLINDLY",flush=True)
                raise
            raise
if __name__=="__main__":
    try:main()
    except RuntimeError as e:
        print("STOPPED:",str(e),file=sys.stderr,flush=True);sys.exit(1)
    except Exception as e:
        print("STOPPED:",type(e).__name__,file=sys.stderr,flush=True);sys.exit(1)
