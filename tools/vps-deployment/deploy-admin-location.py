#!/usr/bin/env python3
"""Administrator-only, pinned location assistance deployment. No billing changes."""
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
SIGNATURE="teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)"
OLD={P+"real-evidence-admin.cjs":"88f083824ec3bd36dae7ba623bc0a1e7bc343799",P+"admin-public-review-ui.js":"5211f075f02109babc9edc8c9af0b773e51a5c83"}
NEW={P+"real-evidence-admin.cjs":"1beb8629fd7ca665b6eebb0f070acc4877f8cf20",P+"admin-public-review-ui.js":"36394c0e5a4af459f6191ebd77b1cf1a7a32342e",P+"026_manual_location_review.sql":"97f1cb4038af46eb46eafb6fe58d3f9e4d965208",P+"027_admin_location_assistance.sql":"c6b09b77802837d51a84fd6ea5326b82e41ec261"}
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
def body(sql):
    return sql.decode().split("CREATE OR REPLACE FUNCTION teyza_registration.real_review_admin(",1)[1].split("AS $fn$",1)[1].split("$fn$;",1)[0].strip()
def db_body():
    return bytes.fromhex(psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid='"+SIGNATURE+"'::regprocedure")).decode().strip()
def acl():
    need(psql("SELECT (prosecdef AND pg_get_userbyid(proowner)='postgres' AND has_function_privilege('teyza_real_review',oid,'EXECUTE') AND NOT has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT has_function_privilege('teyza_public_evidence',oid,'EXECUTE') AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::text FROM pg_proc WHERE oid='"+SIGNATURE+"'::regprocedure")=="true","Existing independent review role or function permissions differ")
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
            if readiness()==nginx and curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==expected:return
        except Exception:pass
        need(time.monotonic()<deadline,"Admin/review health or published asset did not recover")
        time.sleep(2)
def main():
    need(os.geteuid()==0 and len(sys.argv)==3,"Existing VPS administrator required")
    old,new=load(sys.argv[1],OLD),load(sys.argv[2],NEW)
    safe(LOCK)
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),"rb+") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        safe(ADMIN);safe(BACKEND)
        need(run(["systemctl","show",STAFF,"-p","WorkingDirectory","--value"]).decode().strip()==str(ADMIN.parent),"Admin runtime differs")
        execstart=run(["systemctl","show",REVIEW,"-p","ExecStart","--value"]).decode()
        need(str(RUNTIME/"public-review-runtime.cjs") in execstart and NODE in execstart,"Private review runtime differs")
        nginx=readiness()
        before_ui=ADMIN.read_bytes();before_backend=BACKEND.read_bytes()
        need(curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==before_ui,"Live Admin asset differs")
        n=new[P+"real-evidence-admin.cjs"];o=old[P+"real-evidence-admin.cjs"]
        need(norm(before_backend) in (o,n),"Unknown private review backend baseline")
        after_ui=ui_plan(before_ui,old[P+"admin-public-review-ui.js"],new[P+"admin-public-review-ui.js"])
        after_backend=before_backend if norm(before_backend)==n else n
        prev=body(new[P+"026_manual_location_review.sql"]);target=body(new[P+"027_admin_location_assistance.sql"])
        initial=db_body();need(initial in (prev,target),"Unknown database review function baseline")
        acl()
        if initial==target:audit_acl()
        backup=Path(tempfile.mkdtemp(prefix="teyza-admin-location-",dir="/root"))
        for path in (ADMIN,BACKEND):
            shutil.copy2(path,backup/path.name);need((backup/path.name).read_bytes()==path.read_bytes(),"File backup mismatch")
        definition=psql("SELECT pg_get_functiondef('"+SIGNATURE+"'::regprocedure)").encode()+b"\n;\n"
        (backup/"original-review-function.sql").write_bytes(definition)
        for name,data in [(ADMIN.name,after_ui),(BACKEND.name,after_backend)]:
            staged=backup/("candidate-"+name);staged.write_bytes(data);run([NODE,"--check",staged])
        print("PINNED SOURCE, BASELINES AND BACKUP VERIFIED",flush=True)
        print("ROLLBACK BACKUP:",backup,flush=True)
        if initial==target and before_ui==after_ui and before_backend==after_backend:
            print("ADMIN LOCATION ASSISTANCE ALREADY DEPLOYED AND HEALTHY",flush=True);return
        migrated=False
        try:
            run(["systemctl","stop",STAFF,REVIEW])
            need(ADMIN.read_bytes()==before_ui and BACKEND.read_bytes()==before_backend and db_body()==initial,"Concurrent change detected")
            if initial!=target:
                apply(new[P+"027_admin_location_assistance.sql"]);migrated=True
            need(db_body()==target,"Database migration verification failed")
            acl();audit_acl()
            atomic(BACKEND,after_backend);atomic(ADMIN,after_ui)
            run(["systemctl","start",REVIEW,STAFF],timeout=60)
            recovered(after_ui,nginx)
            need(BACKEND.read_bytes()==after_backend and db_body()==target,"Final deployment verification failed")
            print("DATABASE MIGRATION 027: VERIFIED",flush=True)
            print("PRIVATE REVIEW SERVICE AND ADMIN ASSET: VERIFIED",flush=True)
            print("ADMIN LOCATION ASSISTANCE: DEPLOYED",flush=True)
            print("EXISTING APPLICATIONS RETAINED; CARD LOCK AND BILLING INACTIVE",flush=True)
        except BaseException:
            try:
                run(["systemctl","stop",STAFF,REVIEW])
                atomic(BACKEND,before_backend);atomic(ADMIN,before_ui)
                if migrated:
                    apply(definition)
                    need(db_body()==initial,"Original review function not restored")
                    # Keep the additive audit table; do not destroy any audit records.
                run(["systemctl","start",REVIEW,STAFF],timeout=60)
                recovered(before_ui,nginx)
                print("ORIGINAL SERVICE FILES AND REVIEW FUNCTION RESTORED; ADDITIVE AUDIT TABLE RETAINED IF CREATED",flush=True)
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
