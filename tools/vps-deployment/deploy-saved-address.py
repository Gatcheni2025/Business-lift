#!/usr/bin/env python3
"""Administrator-only pinned saved address review; never opens card checkout or starts billing."""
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
W="web/app-first/public/js/"
SITE=Path("/opt/teyza-public-registration-site/registration-release/js/registration-real-evidence.mjs")
OLD={"services/teyza-vps-registration/real-evidence-admin.cjs":"1beb8629fd7ca665b6eebb0f070acc4877f8cf20","services/teyza-vps-registration/admin-public-review-ui.js":"36394c0e5a4af459f6191ebd77b1cf1a7a32342e","services/teyza-vps-registration/public-final-review.cjs":"f6dfc8e10413df959fab364145203970c664ac42","services/teyza-vps-registration/registration-policy.cjs":"3adc13e139c1eea20b3e9eb2573558433d80bb1c","web/app-first/public/js/registration-real-evidence.mjs":"22775a1fe13a014557df0622da6cb34202824de2","services/teyza-vps-registration/026_manual_location_review.sql":"97f1cb4038af46eb46eafb6fe58d3f9e4d965208","services/teyza-vps-registration/027_admin_location_assistance.sql":"c6b09b77802837d51a84fd6ea5326b82e41ec261","services/teyza-vps-registration/021_public_final_approval.sql":"0487befe932f54414be3dab4690e3d504d5f8abd","services/teyza-vps-registration/023_listing_billing.sql":"0d2b1d4cf21735468f865be271f8caa9c750e9ae"}
NEW={"services/teyza-vps-registration/real-evidence-admin.cjs":"be89804a930b7c866adf127852e2c67d3b142ae5","services/teyza-vps-registration/admin-public-review-ui.js":"33955418282a257da5b93fbf39e81ac5f037fcba","services/teyza-vps-registration/public-final-review.cjs":"fc6fcbeafc519fcd22699adc789fc77d470055f8","services/teyza-vps-registration/registration-policy.cjs":"cd4cded3a7eb7b79b775dbd29dcfec6a053c47b7","web/app-first/public/js/registration-real-evidence.mjs":"fb59317d507498c28b48f6c38802ccdb71af4bd7","services/teyza-vps-registration/028_saved_address_review.sql":"9282d09523daeb94f64265d6fc9c3767d08ad39d"}
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    r=subprocess.run([str(a) for a in args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout)
    need(r.returncode==0,"Command failed: "+str(args[0])+" (exit "+str(r.returncode)+")")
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
    return run(["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff","-c",sql],timeout=45).decode().strip()
def apply(sql):
    run(["runuser","-u","postgres","--","psql","-X","-w","-q","-1","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],sql,timeout=60)
# Fixed signatures; preserve the existing owner, security definer and grants.
FUNCTIONS=[
 ("real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)","027_admin_location_assistance.sql","teyza_real_review"),
 ("public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)","026_manual_location_review.sql","teyza_real_review"),
 ("public_approved_listing_page(integer)","021_public_final_approval.sql","teyza_approved_listing_reader"),
 ("listing_billing_candidates()","023_listing_billing.sql","teyza_registration_payment"),
 ("listing_billing_claim(text,uuid)","023_listing_billing.sql","teyza_registration_payment")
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
def acl(sig,role):
    oid="'teyza_registration."+sig+"'::regprocedure"
    result=psql("SELECT jsonb_build_object('owner',pg_get_userbyid(proowner),'definer',prosecdef,'config',proconfig,'acl',proacl,'language',prolang,'allowed',has_function_privilege('"+role+"',oid,'EXECUTE'),'public',EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'),'staff',has_function_privilege('teyza_staff_app',oid,'EXECUTE'),'ownerRole',has_function_privilege('teyza_public_evidence',oid,'EXECUTE')) FROM pg_proc WHERE oid="+oid)
    row=json.loads(result)
    need(row["owner"]=="postgres" and row["definer"] is True and row["allowed"] is True and row["public"] is False and row["staff"] is False and row["ownerRole"] is False,"Unexpected database privileges: "+sig)
    return row
def audit_acl():
    need(psql("SELECT (NOT has_table_privilege('teyza_real_review','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('teyza_staff_app','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('teyza_public_evidence','teyza_registration.admin_location_resolutions','SELECT,INSERT,UPDATE,DELETE'))::text")=="true","Unexpected location audit grants")
def curl(host,route,status=False,method="GET"):
    args=["curl","--disable","--noproxy","*","--resolve",host+":443:127.0.0.1","--request",method,"-sS","--max-time","10"]
    return run(args+(["-o","/dev/null","-w","%{http_code}"] if status else ["-f"])+["https://"+host+route])
def health(socket):
    return json.loads(run(["curl","--disable","--noproxy","*","--unix-socket",socket,"-fsS","--max-time","8","http://localhost/health"]))
def readiness():
    need(run(["systemctl","is-active",STAFF]).strip()==b"active" and run(["systemctl","is-active",REVIEW]).strip()==b"active","Staff/review service unavailable")
    need(curl("admin.teyza.co.za","/admin/",True)==b"200","Admin unavailable")
    e=health("/run/teyza-public-evidence/evidence.sock")
    r=health("/run/teyza-public-review/review.sock")
    p=health("/run/teyza-public-payment/payment.sock")
    need(e.get("evidenceRuntimeReady") is True and r.get("reviewReady") is True and p.get("paymentReady") is True,"Registration service not ready")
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
def recovered(expected,nginx):
    deadline=time.monotonic()+90
    while True:
        try:
            if (readiness()==nginx
                and curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==expected[ADMIN]
                and curl("teyza.co.za","/registration-release/js/registration-real-evidence.mjs")==expected[SITE]):return
        except Exception:pass
        need(time.monotonic()<deadline,"Services or published assets did not recover")
        time.sleep(2)
def main():
    need(os.geteuid()==0 and len(sys.argv)==3,"Existing VPS administrator required")
    old,new=load(sys.argv[1],OLD),load(sys.argv[2],NEW)
    safe(LOCK)
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),"rb+") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        targets={ADMIN:P+"admin-public-review-ui.js",SITE:W+"registration-real-evidence.mjs",
                 BACKEND:P+"real-evidence-admin.cjs",RUNTIME/"public-final-review.cjs":P+"public-final-review.cjs",
                 RUNTIME/"registration-policy.cjs":P+"registration-policy.cjs"}
        for path in targets:safe(path)
        need(run(["systemctl","show",STAFF,"-p","WorkingDirectory","--value"]).decode().strip()==str(ADMIN.parent),"Admin runtime differs")
        execstart=run(["systemctl","show",REVIEW,"-p","ExecStart","--value"]).decode()
        need(str(RUNTIME/"public-review-runtime.cjs") in execstart and NODE in execstart,"Private review runtime differs")
        nginx=readiness()
        before={path:path.read_bytes() for path in targets}
        need(curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==before[ADMIN],"Live Admin asset differs")
        need(curl("teyza.co.za","/registration-release/js/registration-real-evidence.mjs")==before[SITE],"Live owner asset differs")
        after={}
        for path,source in targets.items():
            if path==ADMIN:after[path]=ui_plan(before[path],old[source],new[source])
            else:
                live=norm(before[path]).rstrip(b"\n")
                need(live in (old[source].rstrip(b"\n"),new[source].rstrip(b"\n")),"Unknown baseline: "+path.name)
                after[path]=before[path] if live==new[source].rstrip(b"\n") else new[source]
        migration=new[P+"028_saved_address_review.sql"]
        initial={};expected={};privileges={};definitions=[]
        for sig,source,role in FUNCTIONS:
            initial[sig]=db_body(sig);expected[sig]=body(migration,sig)
            need(initial[sig] in (body(old[P+source],sig),expected[sig]),"Unknown database baseline: "+sig)
            privileges[sig]=acl(sig,role)
            print("DATABASE BASELINE VERIFIED:",sig,flush=True)
            definitions.append(psql("SELECT pg_get_functiondef('teyza_registration."+sig+"'::regprocedure)")+"\n;\n")
        audit_acl()
        backup=Path(tempfile.mkdtemp(prefix="teyza-saved-address-",dir="/root"))
        for path in targets:
            shutil.copy2(path,backup/path.name);need((backup/path.name).read_bytes()==before[path],"File backup mismatch")
            staged=backup/("candidate-"+path.name);staged.write_bytes(after[path]);run([NODE,"--check",staged])
        rollback="".join(definitions).encode()
        (backup/"original-review-functions.sql").write_bytes(rollback)
        print("PINNED SOURCE, BASELINES AND BACKUP VERIFIED",flush=True)
        print("ROLLBACK BACKUP:",backup,flush=True)
        if initial==expected and before==after:
            print("SAVED ADDRESS REVIEW ALREADY DEPLOYED AND HEALTHY",flush=True);return
        migrated=False
        try:
            run(["systemctl","stop",STAFF,REVIEW])
            need(all(path.read_bytes()==before[path] for path in targets) and all(db_body(sig)==initial[sig] for sig in initial),"Concurrent change detected")
            if initial!=expected:
                apply(migration);migrated=True
            for sig,source,role in FUNCTIONS:
                need(db_body(sig)==expected[sig] and acl(sig,role)==privileges[sig],"Migration verification failed: "+sig)
            audit_acl()
            for path in targets:
                if before[path]!=after[path]:atomic(path,after[path])
            run(["systemctl","start",REVIEW,STAFF],timeout=60)
            recovered(after,nginx)
            need(all(path.read_bytes()==after[path] for path in targets) and all(db_body(sig)==expected[sig] for sig in expected),"Final deployment verification failed")
            print("DATABASE MIGRATION 028: VERIFIED",flush=True)
            print("ADMIN AND OWNER REGISTRATION ASSETS: VERIFIED",flush=True)
            print("SAVED ADDRESS REVIEW: DEPLOYED",flush=True)
            print("EXISTING APPLICATIONS RETAINED; CARD LOCK AND BILLING INACTIVE",flush=True)
        except BaseException:
            try:
                run(["systemctl","stop",STAFF,REVIEW])
                for path in targets:
                    if path.read_bytes()!=before[path]:atomic(path,before[path])
                if migrated:
                    apply(rollback)
                    need(all(db_body(sig)==initial[sig] for sig in initial),"Original functions not restored")
                run(["systemctl","start",REVIEW,STAFF],timeout=60)
                recovered(before,nginx)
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
