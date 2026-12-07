#!/usr/bin/env python3
"""Administrator-only pinned welcome voucher and wizard release. No checkout or billing changes."""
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
OLD={"services/teyza-vps-registration/019_public_membership_selection.sql":"83383252276a2613e2fc9bc67ae1402ecf46a940","services/teyza-vps-registration/028_saved_address_review.sql":"9282d09523daeb94f64265d6fc9c3767d08ad39d","services/teyza-vps-registration/admin-public-review-ui.js":"33955418282a257da5b93fbf39e81ac5f037fcba","services/teyza-vps-registration/public-evidence-gateway.cjs":"b0a6171d99836fa639c9e23d962148bb52ea90c8","services/teyza-vps-registration/public-final-review.cjs":"fc6fcbeafc519fcd22699adc789fc77d470055f8","services/teyza-vps-registration/real-evidence-admin.cjs":"be89804a930b7c866adf127852e2c67d3b142ae5","web/app-first/public/business-registration-public.html":"908cb8950e9b4d9578c16161ba9e2eb4a1388731","web/app-first/public/business-registration-real.css":"6e45c5e93d9d57fe7cbe2a9fdf75d12b60cc5944","web/app-first/public/js/registration-public-evidence.mjs":"8fe3cf109283f7acf613aee05511c9d5cdeea533","web/app-first/public/js/registration-public-identity.mjs":"a36a7551a08ea2bfa299e4051d55d236ae796b2b","web/app-first/public/js/registration-real-evidence.mjs":"fb59317d507498c28b48f6c38802ccdb71af4bd7"}
NEW={"services/teyza-vps-registration/029_welcome_listing_voucher.sql":"678e82167cecfebd70c6e175f8da9420b34128d6","services/teyza-vps-registration/admin-public-review-ui.js":"5cb3c1015649bbb7ca904e664540a4bcdcd56468","services/teyza-vps-registration/public-evidence-gateway.cjs":"d52e4cfdfd5024df0d0e05a0cb3a29d1fe098cad","services/teyza-vps-registration/public-final-review.cjs":"7284bac147ba7f918e468ec07971263f4539804e","services/teyza-vps-registration/real-evidence-admin.cjs":"3bf15650dc3e0eabe2ec68541632fa622b394431","web/app-first/public/business-registration-public.html":"466328498708d62f8fbbcd6010d5874f0a1d41a5","web/app-first/public/business-registration-real.css":"f1a3775d86438454edda7058b75234a4b76dff8f","web/app-first/public/js/registration-public-evidence.mjs":"2510792512ad2bfc10caa85e8aab2377d1224cf4","web/app-first/public/js/registration-public-identity.mjs":"e541bae6e108979847d1f234f0d3a7774d34359c","web/app-first/public/js/registration-real-evidence.mjs":"e9cb06183e3149aadd6d1b8f1b3d848855708198"}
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
 ("public_membership_projection(uuid,jsonb)","019_public_membership_selection.sql",False,None),
 ("public_membership_status(text,text,text,text)","019_public_membership_selection.sql",True,"teyza_public_evidence"),
 ("public_membership_choose(text,text,text,text,text,text,text,boolean)","019_public_membership_selection.sql",True,"teyza_public_evidence"),
 ("public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)","028_saved_address_review.sql",True,"teyza_real_review")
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
def original_constraint():
    rows=json.loads(psql("SELECT coalesce(jsonb_agg(jsonb_build_object('name',conname,'definition',pg_get_constraintdef(oid))),'[]'::jsonb) FROM pg_constraint WHERE conrelid='teyza_registration.public_membership_intents'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%voucher_reference IS NOT NULL%voucher_place_id IS NOT NULL%voucher_consultant IS NOT NULL%'"))
    need(len(rows)==1,"Original voucher constraint differs")
    row=rows[0];need(re.fullmatch(r'[a-zA-Z0-9_]+',row["name"]) and row["definition"].startswith("CHECK "),"Unexpected constraint source")
    return row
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
    targets={ADMIN:P+"admin-public-review-ui.js"}
    routes={ADMIN:("admin.teyza.co.za","/admin/staff-v72-real-review.js")}
    for name in ("real-evidence-admin.cjs","public-evidence-gateway.cjs","public-final-review.cjs"):
        targets[RUNTIME/name]=P+name
    for name in ("business-registration-public.html","business-registration-real.css","js/registration-real-evidence.mjs","js/registration-public-evidence.mjs","js/registration-public-identity.mjs"):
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
def main():
    need(os.geteuid()==0 and len(sys.argv)==3,"Existing VPS administrator required")
    old,new=load(sys.argv[1],OLD),load(sys.argv[2],NEW)
    safe(LOCK)
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),"rb+") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        targets,routes=targets_and_routes()
        for path in targets:safe(path)
        need(run(["systemctl","show",STAFF,"-p","WorkingDirectory","--value"]).decode().strip()==str(ADMIN.parent),"Admin runtime differs")
        for svc,entry in [(REVIEW,"public-review-runtime.cjs"),(EVIDENCE,"public-evidence-runtime.cjs")]:
            execstart=run(["systemctl","show",svc,"-p","ExecStart","--value"]).decode()
            need(str(RUNTIME/entry) in execstart and NODE in execstart,"Private registration runtime differs")
        nginx=readiness()
        before={path:path.read_bytes() for path in targets}
        after={}
        for path,source in targets.items():
            if path in routes:
                host,route=routes[path];need(curl(host,route)==before[path],"Live asset differs: "+path.name)
            if path==ADMIN:after[path]=ui_plan(before[path],old[source],new[source])
            else:
                after[path]=file_plan(source,before[path],old[source],new[source])
            print("FILE BASELINE VERIFIED:",path.name,flush=True)
        migration=new[P+"029_welcome_listing_voucher.sql"]
        installed=schema_present()
        initial={};expected={};privileges={};definitions=[]
        for sig,source,definer,role in FUNCTIONS:
            initial[sig]=db_body(sig);expected[sig]=body(migration,sig)
            need(initial[sig]==(expected[sig] if installed else body(old[P+source],sig)),"Unknown database baseline: "+sig)
            privileges[sig]=acl(sig,definer,role)
            definitions.append(psql("SELECT pg_get_functiondef('teyza_registration."+sig+"'::regprocedure)")+"\n;\n")
            print("DATABASE BASELINE VERIFIED:",sig,flush=True)
        audit_acl()
        constraint=None if installed else original_constraint()
        def verify_database():
            print("VERIFYING WELCOME VOUCHER SCHEMA",flush=True)
            need(schema_present(),"Welcome voucher schema missing")
            for sig,source,definer,role in FUNCTIONS:
                print("VERIFYING UPDATED FUNCTION:",sig,flush=True)
                need(db_body(sig)==expected[sig] and acl(sig,definer,role)==privileges[sig],"Migration verification failed: "+sig)
            for sig,definer,role in ADDED:
                print("VERIFYING NEW FUNCTION:",sig,flush=True)
                need(db_body(sig)==body(migration,sig),"New function differs: "+sig);acl(sig,definer,role)
            print("VERIFYING VOUCHER TABLE PERMISSIONS",flush=True)
            voucher_acl();audit_acl()
            print("DATABASE SECURITY CHECKS: PASSED",flush=True)
        if installed:verify_database()
        backup=Path(tempfile.mkdtemp(prefix="teyza-welcome-wizard-",dir="/root"))
        for path in targets:
            shutil.copy2(path,backup/path.name);need((backup/path.name).read_bytes()==before[path],"File backup mismatch")
            staged=backup/("candidate-"+path.name);staged.write_bytes(after[path])
            if staged.suffix in (".js",".mjs",".cjs"):run([NODE,"--check",staged])
        rollback=None
        if not installed:
            # Roll back additive schema only when NO welcome voucher has ever
            # been issued in this deployment. Never delete customer voucher data.
            rollback=("SET LOCAL lock_timeout='5s';\n"
              "LOCK TABLE teyza_registration.welcome_listing_vouchers,teyza_registration.public_membership_intents IN ACCESS EXCLUSIVE MODE;\n"
              "DO $rollback$ BEGIN IF EXISTS(SELECT 1 FROM teyza_registration.welcome_listing_vouchers) OR EXISTS(SELECT 1 FROM teyza_registration.public_membership_intents WHERE welcome_voucher) THEN RAISE EXCEPTION 'Welcome voucher activity exists; preserve data'; END IF; END $rollback$;\n"
              +"".join(definitions)
              +"DROP FUNCTION teyza_registration.admin_issue_welcome_voucher(bytea,uuid);\n"
              +"DROP FUNCTION teyza_registration.ensure_welcome_voucher(uuid,uuid);\n"
              +"ALTER TABLE teyza_registration.public_membership_intents DROP CONSTRAINT membership_voucher_origin_check;\n"
              +"ALTER TABLE teyza_registration.public_membership_intents DROP COLUMN welcome_voucher;\n"
              +'ALTER TABLE teyza_registration.public_membership_intents ADD CONSTRAINT "'+constraint["name"]+'" '+constraint["definition"]+";\n"
              +"DROP TABLE teyza_registration.welcome_listing_vouchers;\n").encode()
            (backup/"rollback-no-voucher-activity.sql").write_bytes(rollback)
        (backup/"original-functions.sql").write_bytes("".join(definitions).encode())
        print("PINNED SOURCE, BASELINES AND BACKUP VERIFIED",flush=True)
        print("ROLLBACK BACKUP:",backup,flush=True)
        if installed and before==after:
            print("WELCOME VOUCHER AND WIZARD ALREADY DEPLOYED AND HEALTHY",flush=True);return
        migrated=False
        try:
            run(["systemctl","stop",*SERVICES],timeout=60)
            need(all(path.read_bytes()==before[path] for path in targets) and all(db_body(sig)==initial[sig] for sig in initial) and schema_present()==installed,"Concurrent change detected")
            if not installed:
                print("APPLYING DATABASE MIGRATION 029",flush=True)
                apply(b"SET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='30s';\n"+migration);migrated=True
                print("MIGRATION 029 TRANSACTION COMMITTED; VERIFYING BEFORE PUBLISHING",flush=True)
            verify_database()
            for path in targets:
                if before[path]!=after[path]:atomic(path,after[path])
            run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
            recovered(after,routes,nginx)
            verify_database()
            need(all(path.read_bytes()==after[path] for path in targets),"Final asset verification failed")
            print("DATABASE MIGRATION 029: VERIFIED",flush=True)
            print("WELCOME VOUCHER SERVICE: DEPLOYED",flush=True)
            print("ADMIN POPUPS AND REGISTRATION WIZARD: DEPLOYED",flush=True)
            print("ALL PUBLISHED ASSETS AND PRIVATE SERVICES: VERIFIED",flush=True)
            print("EXISTING APPLICATIONS RETAINED; CARD LOCK AND BILLING INACTIVE",flush=True)
        except BaseException:
            try:
                run(["systemctl","stop",*SERVICES],timeout=60)
                if migrated:
                    try:apply(rollback)
                    except Exception:
                        # A real owner may already have received a voucher.
                        # Keep the new schema and matching files, do not delete it.
                        print("ROLLBACK NOT SAFE: NEW VOUCHER SCHEMA RETAINED; ADMINISTRATOR INSPECTION REQUIRED",flush=True)
                        for path in targets:
                            if path.read_bytes()!=after[path]:atomic(path,after[path])
                        run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
                        raise
                    need(not schema_present() and all(db_body(sig)==initial[sig] for sig in initial),"Original schema not restored")
                for path in targets:
                    if path.read_bytes()!=before[path]:atomic(path,before[path])
                run(["systemctl","start",EVIDENCE,REVIEW,STAFF],timeout=60)
                recovered(before,routes,nginx)
                print("ORIGINAL SERVICE FILES AND DATABASE FUNCTIONS RESTORED",flush=True)
            except BaseException:
                print("ROLLBACK INCOMPLETE: EXISTING ADMINISTRATOR MUST INSPECT PRIVATE BACKUP",flush=True)
                raise
            raise
if __name__=="__main__":
    try:main()
    except RuntimeError as e:
        print("STOPPED:",str(e),file=sys.stderr,flush=True);sys.exit(1)
    except Exception as e:
        print("STOPPED:",type(e).__name__,file=sys.stderr,flush=True);sys.exit(1)
