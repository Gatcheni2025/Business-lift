#!/usr/bin/python3 -I
"""Pinned pending legacy approval fix. Existing restricted operations only."""
import os, sys, re, pwd, grp, json, hashlib, zipfile, shutil, tempfile, stat, subprocess, fcntl, time
from pathlib import Path

USER = "teyza-deploy"
HOME = Path("/var/lib/teyza-github-deploy")
STATE = Path("/etc/teyza-github-deploy")
CONTROL = Path("/usr/local/sbin/teyza-github-control")
GATEWAY = Path("/usr/local/bin/teyza-github-gateway")
SUDOERS = Path("/etc/sudoers.d/teyza-github-deploy")
SITE = Path("/opt/teyza-public-registration-site/registration-release/js")
STAFF = Path("/opt/teyza-staff-v72-email-411566186bb8da63")
NODE = "/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node"
RELEASE = "2c9c7ff903f2ad1d2a01f638247d2b0f495e2d59"
PREVIOUS_RELEASE = "0eaa23edb7338ed69058ef9093dbcabbebd5aab1"
SOURCE = "services/teyza-vps-registration/admin-public-review-ui.js"
OLD_UI = "e032db3b7d6a76f383115a2a43ee8d91acb05b54"
NEW_UI = "6f17a773c637569aba07abc01e7093508275e3d8"
LIVE_ADMIN_BASELINE = "81f22e741786b4a4cc3fca8afddce08a8d6449e4"
APPROVED_OLD_CONTROLLERS = {
    "195f7e0c7098c32b4f568a21f7705e360ce8d2af",
    "8986b21461c7233aef39233f6e5316851f5770e7",
    "49ae436e2001aec4c29d66765ad1a33ed1492843",
    "c7812a2f8b39c3f5efb5ccfcc1f47d5da4a4ba6e",
    "dfd46e161b4994bd37fe41ff3b721e09ba17dd6a",
    "a0b479439d0867830e7137b9f389b0d5ed7a0e40",
}
FILES = ((SOURCE, STAFF/"app-real-review.js", "admin.teyza.co.za",
          "/admin/staff-v72-real-review.js", OLD_UI, NEW_UI),)
# Exact normalized file hashes observed in the 8 December production check.
# These website files are read-only for this Admin release.
WEBSITE = (
    (SITE/"registration-real-evidence.mjs",
     "21b3b9e9be7c907c8ba2a72cf722d6a7e7df10ce"),
    (SITE/"registration-public-identity.mjs",
     "02315a10a88902694591e5c353d123c853edbb08"),
)
PAYLOADS = ((STATE/"approve-old", OLD_UI), (STATE/"approve-new", NEW_UI))

ENV = {"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LC_ALL":"C"}
os.umask(0o077)

def need(ok, msg):
    if not ok:
        raise RuntimeError(msg)

def run(args, timeout=30):
    r = subprocess.run([str(a) for a in args], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                       stdin=subprocess.DEVNULL, timeout=timeout, env=ENV, cwd="/")
    need(r.returncode==0, Path(args[0]).name+" failed (exit "+str(r.returncode)+")")
    return r.stdout

def norm(b):
    return b.replace(b"\r\n", b"\n")

def blob(b):
    return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()

def verify(b, sha):
    need(sha in (blob(b),blob(norm(b))), "Approved release source mismatch")
    return b

def exclusive(path,data,mode):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,"wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.chmod(path,mode)

def secure_read(path):
    path=Path(path)
    m=path.lstat()
    need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode & 0o022
         and path.resolve()==path, "Insecure root-owned file: "+path.name)
    return path.read_bytes()

def secure_state():
    m=STATE.lstat()
    need(stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not m.st_mode & 0o077
         and STATE.resolve()==STATE, "Insecure deployment state directory")

def restricted_gateway():
    gateway=('#!/bin/sh\ncase "$SSH_ORIGINAL_COMMAND" in\n'
             '  check|deploy-guided) exec /usr/bin/sudo -n '+str(CONTROL)+' "$SSH_ORIGINAL_COMMAND" ;;\n'
             '  *) echo "Operation denied" >&2; exit 126 ;;\nesac\n').encode()
    policy=(USER+" ALL=(root) NOPASSWD: NOSETENV: "+str(CONTROL)+" check, "+
            str(CONTROL)+" deploy-guided\n").encode()
    need(secure_read(GATEWAY)==gateway,"Existing forced-command gateway differs")
    need(secure_read(SUDOERS)==policy,"Existing sudo policy differs")
    keys=secure_read(HOME/".ssh/authorized_keys").splitlines()
    prefix=('restrict,command="'+str(GATEWAY)+'" ssh-ed25519 ').encode()
    need(len(keys)==1 and keys[0].startswith(prefix),"Restricted authorized key differs")
    run(["visudo","-c"])
    print("EXISTING GITHUB KEY, FORCED COMMAND AND SUDO POLICY: VERIFIED",flush=True)

def fetch_pinned(ref, sha):
    # Only root console staging uses the network. Both paths, refs and hashes
    # are fixed. GitHub's runtime key cannot submit arbitrary payloads.
    need((ref,sha) in ((PREVIOUS_RELEASE,OLD_UI),(RELEASE,NEW_UI)),
         "Unapproved staging source")
    url="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+ref+"/"+SOURCE
    data=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2",
              "-fsS","--max-time","30","--max-filesize","200000",url],timeout=40)
    need(0<len(data)<200000 and blob(data)==sha,"Pinned Admin source hash mismatch")
    return data

def load_payloads():
    return tuple(verify(secure_read(path),sha) for path,sha in PAYLOADS)

def operation_lock():
    secure_state()
    fd=os.open(STATE/"operation.lock",os.O_RDWR|os.O_NOFOLLOW|os.O_NONBLOCK)
    m=os.fstat(fd)
    if not (stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode & 0o022):
        os.close(fd)
        raise RuntimeError("Deployment lock permissions invalid")
    return os.fdopen(fd,"rb+")

def curl(host,path,method="GET",status=False):
    args=["curl","--disable","--noproxy","*","--resolve",host+":443:127.0.0.1",
          "--request",method,"-sS","--max-time","10"]
    args+=["-o","/dev/null","-w","%{http_code}"] if status else ["-f"]
    try:
        return run(args+["https://"+host+path])
    except RuntimeError as e:
        raise RuntimeError("HTTPS probe "+method+" "+host+path+": "+str(e)) from e

def health_response(args,label):
    # Report only the fixed endpoint and status, never the response body.
    # Retry transient read-only health failures; all success contracts remain
    # strict and payment route probes are deliberately not retried here.
    for attempt in range(4):
        status=None
        try:
            result=run(args+["-w","\n%{http_code}"],timeout=12)
            body,sep,code=result.rpartition(b"\n")
            need(sep and re.fullmatch(rb"[0-9]{3}",code),"Invalid health response: "+label)
            status=int(code)
        except (RuntimeError,subprocess.TimeoutExpired) as e:
            if attempt==3:
                raise RuntimeError("Health transport failed: "+label) from e
            print("HEALTH TRANSPORT RETRY:",label,flush=True)
        else:
            if status not in (429,502,503,504):
                return status,body
            if attempt==3:
                return status,body
            print("HEALTH HTTP RETRY:",label,status,flush=True)
        time.sleep(2**attempt)
    raise RuntimeError("Health probe exhausted: "+label)

def socket_health(socket):
    need(socket in ("/run/teyza-public-evidence/evidence.sock","/run/teyza-public-review/review.sock","/run/teyza-public-payment/payment.sock"),"Unknown private health socket")
    status,body=health_response(["curl","--disable","--noproxy","*","--unix-socket",socket,
                           "-sS","--max-time","8","http://localhost/health"],socket)
    need(status==200,"Private health HTTP "+str(status)+": "+socket)
    return json.loads(body)

def intake_readiness():
    host="teyza.co.za";path="/api/registration/v1/public-intake/readiness"
    status,body=health_response(["curl","--disable","--noproxy","*","--resolve",host+":443:127.0.0.1",
                           "--request","GET","-sS","--max-time","10","https://"+host+path],host+path)
    return str(status),body

def readiness():
    nginx=run(["nginx","-T"])
    card="/api/registration/v1/public-evidence/card-start"
    intake="/api/registration/v1/public-intake/readiness"
    get=curl("teyza.co.za",card,status=True).decode()
    # Never probe POST unless unauthenticated GET confirms the closed route.
    post=curl("teyza.co.za",card,"POST",True).decode() if get=="503" else "not-tested"
    admission,intake_body=intake_readiness()
    print("CARD CHECKOUT LOOPBACK GET:",get,flush=True)
    print("CARD CHECKOUT LOOPBACK POST:",post,flush=True)
    print("INTAKE LOOPBACK:",admission,flush=True)
    print("NGINX CARD ROUTE REFERENCES:",nginx.count(card.encode()),flush=True)
    e=socket_health("/run/teyza-public-evidence/evidence.sock")
    r=socket_health("/run/teyza-public-review/review.sock")
    p=socket_health("/run/teyza-public-payment/payment.sock")
    need(e.get("evidenceRuntimeReady") is True and e.get("paymentsEnabled") is True,
         "Private evidence runtime not ready")
    need(r.get("reviewReady") is True and p.get("paymentReady") is True,"Review or payment runtime not ready")
    need(get==post=="503" and admission in ("403","200"),"Payment lock or registration readiness differs")
    if admission=="200":check_contact_readiness(intake_body)
    timer=run(["systemctl","show","teyza-listing-billing.timer","-p","ActiveState","--value"]).strip()
    need(timer==b"inactive","Automatic listing billing is not inactive")
    print("EVIDENCE, REVIEW AND PRIVATE PAYMENT HEALTH: PASSED",flush=True)
    print("PAYMENT LOCK AND REGISTRATION READINESS: VERIFIED",flush=True)
    print("AUTOMATIC LISTING BILLING: INACTIVE",flush=True)
    need(curl("teyza.co.za","/api/registration/v1/public-evidence/final-status",status=True)==b"401",
         "Mobile status authentication route not verified")
    print("MOBILE STATUS AUTHENTICATION: VERIFIED",flush=True)
    return hashlib.sha256(nginx).hexdigest()

def admin_plan(live,old,new):
    # Preserve the installed Admin wrapper and finance reset hook.
    anchor=b"function resetRealReview(){"
    finance=anchor+b"\n clearTeyzaFinance();"
    old=norm(old).rstrip(b"\n")
    new=norm(new).rstrip(b"\n")
    need(old!=new and old.count(anchor)==new.count(anchor)==1,"Unexpected Admin source")
    pairs=[(old,new),(old.replace(anchor,finance,1),new.replace(anchor,finance,1))]
    pairs += [(a.replace(b"\n",b"\r\n"),b.replace(b"\n",b"\r\n")) for a,b in pairs]
    pairs=list(dict.fromkeys(pairs))
    matches=[(a,b) for a,b in pairs if live.count(a)==1]
    if blob(norm(live))==LIVE_ADMIN_BASELINE:
        need(len(matches)==1,"Installed Admin source does not match approved baseline")
        a,b=matches[0]
        return live.replace(a,b,1)
    # Idempotent: reconstruct exactly the known original full-file baseline.
    installed=[(a,b) for a,b in pairs if live.count(b)==1
               and blob(norm(live.replace(b,a,1)))==LIVE_ADMIN_BASELINE]
    need(len(installed)==1 and not matches,"Unknown installed Admin UI baseline")
    return live

def verify_website():
    for dest,sha in WEBSITE:
        need(dest.is_file() and not dest.is_symlink() and dest.resolve()==dest,
             "Unexpected website asset path")
        live=dest.read_bytes()
        need(blob(norm(live))==sha,"Website baseline changed: "+dest.name)
        need(curl("teyza.co.za","/registration-release/js/"+dest.name)==live,
             "Website disk and HTTP bytes differ: "+dest.name)
        print("WEBSITE BASELINE VERIFIED (READ ONLY):",dest.name,flush=True)

def plan_payloads(old,new):
    verify(old,OLD_UI);verify(new,NEW_UI)
    staff=Path(run(["systemctl","show","teyza-staff.service","-p","WorkingDirectory","--value"]).decode().strip())
    need(staff==STAFF and Path(NODE).is_file(),"Admin installation or Node runtime differs")
    verify_website()
    _,dest,host,route,_,_=FILES[0]
    need(dest.is_file() and not dest.is_symlink() and dest.resolve()==dest,"Unexpected Admin target")
    live=dest.read_bytes()
    need(curl(host,route)==live,"Admin disk and HTTP bytes differ")
    candidate=admin_plan(live,old,new)
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-admin-preflight-") as folder:
        staged=Path(folder)/dest.name
        staged.write_bytes(candidate)
        run([NODE,"--check",staged])
    print("PINNED ADMIN BASELINE AND CANDIDATE SYNTAX: VERIFIED",flush=True)
    return [(dest,host,route,live,candidate)]

def plan():
    return plan_payloads(*load_payloads())

def atomic(dest,data):
    m=dest.stat()
    fd,tmp=tempfile.mkstemp(prefix=".teyza-guided-",dir=dest.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.chown(tmp,m.st_uid,m.st_gid)
        os.chmod(tmp,stat.S_IMODE(m.st_mode))
        os.replace(tmp,dest)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def verify_published(changes, restoring=False):
    # Atomic replacement can leave a web server's cached file descriptor
    # serving the previous inode. Require actual bytes from the ordinary URL;
    # do not bypass caching, reload nginx, or relax the equality check.
    deadline=time.monotonic()+90
    label="Rollback" if restoring else "Published asset"
    pending=[c for c in changes]
    reported=set()
    while pending:
        retry=[]
        for dest,host,route,live,updated in pending:
            expected=live if restoring else updated
            need(dest.read_bytes()==expected,label+" disk mismatch: "+dest.name)
            try:
                served=curl(host,route)
            except RuntimeError:
                served=None
            if served==expected:
                print(label.upper()+" VERIFIED:",dest.name,flush=True)
                continue
            if dest.name not in reported:
                print(label.upper()+" HTTP CONVERGENCE PENDING:",dest.name,
                      "EXPECTED SHA256:",hashlib.sha256(expected).hexdigest(),
                      "SERVED SHA256:",hashlib.sha256(served).hexdigest() if served is not None else "unavailable",
                      flush=True)
                reported.add(dest.name)
            retry.append((dest,host,route,live,updated))
        if not retry:
            # Recheck every asset together before accepting the release.
            for dest,host,route,live,updated in changes:
                expected=live if restoring else updated
                need(dest.read_bytes()==expected and curl(host,route)==expected,
                     label+" final verification failed: "+dest.name)
            return
        need(time.monotonic()<deadline,label+" HTTP verification timed out: "+", ".join(c[0].name for c in retry))
        pending=retry
        time.sleep(2)

def restart_admin():
    # The original staff installer restarts this fixed service to refresh
    # its in-memory JavaScript assets. No arbitrary service is accepted.
    run(["systemctl","restart","teyza-staff.service"],timeout=45)
    deadline=time.monotonic()+30
    while True:
        try:
            if (run(["systemctl","is-active","teyza-staff.service"]).strip()==b"active"
                    and curl("admin.teyza.co.za","/admin/",status=True)==b"200"):
                print("ADMIN GATEWAY RESTART AND HEALTH: PASSED",flush=True)
                return
        except RuntimeError:
            pass
        need(time.monotonic()<deadline,"Admin gateway did not recover")
        time.sleep(1)

def deploy(changes,nginx_hash):
    need(run(["systemctl","is-active","teyza-staff.service"]).strip()==b"active"
         and curl("admin.teyza.co.za","/admin/",status=True)==b"200",
         "Existing Admin gateway not healthy")
    backup=Path(tempfile.mkdtemp(prefix="teyza-github-guided-",dir="/root"))
    for dest,host,route,live,updated in changes:
        shutil.copy2(dest,backup/dest.name)
        need((backup/dest.name).read_bytes()==live,"Backup verification failed")
        with tempfile.TemporaryDirectory(dir=backup) as folder:
            staged=Path(folder)/dest.name
            staged.write_bytes(updated)
            run([NODE,"--check",staged])
    print("INTERFACE BACKUP AND SYNTAX: VERIFIED",flush=True)
    print("ROLLBACK BACKUP:",backup,flush=True)
    changed=[]
    try:
        for dest,host,route,live,updated in changes:
            need(dest.read_bytes()==live,"Concurrent release change detected")
            if live!=updated:
                changed.append((dest,live))
                atomic(dest,updated)
        if any(dest==FILES[0][1] for dest,live in changed):
            restart_admin()
        verify_published(changes)
        verify_website()
        need(readiness()==nginx_hash,"NGINX configuration changed during deployment")
    except BaseException:
        for dest,live in reversed(changed):
            expected=next(c[4] for c in changes if c[0]==dest)
            need(dest.read_bytes() in (live,expected),"Concurrent Admin change; inspect private backup")
            if dest.read_bytes()!=live:atomic(dest,live)
        if any(dest==FILES[0][1] for dest,live in changed):
            restart_admin()
        verify_published(changes, restoring=True)
        print("ORIGINAL INTERFACES RESTORED",flush=True)
        raise
    print("ADMIN APPROVE BUTTON AND POPUP: DEPLOYED")
    print("PUBLISHED ADMIN JAVASCRIPT: VERIFIED")
    print("NO DATABASE, PAYMENT OR NGINX SETTINGS CHANGED")


# Staging is the only network fetch. GitHub retains exactly check/deploy-guided.
NEXT_RELEASE="8d74901aeaeb0f676b683bf601440732e564c2f9"
CURRENT_CONTROL="a49728f435fa727063d93a63747f6dbe2de4ffc1"
P="services/teyza-vps-registration/"
BRIDGE=Path("/opt/teyza-registration-live-services")/P/"public-final-review.cjs"
CONFIG=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
PREFIX="/api/registration/v1/"
CONTACT=("readiness","intake","phone/status","phone/send","phone/confirm","whatsapp/status","whatsapp/save","whatsapp/send","whatsapp/confirm")
EVIDENCE=("entry-readiness","readiness","entry-status","entry-save","entry-withdraw","status","review-status","search","claim","submit","withdraw","upload","membership-status","membership-choose","final-status","final-submit")
GUARD="satisfy all; allow 41.10.89.17; deny all;"
OPEN="satisfy all; allow all;"
SOURCES=(
 ("document-ui",NEXT_RELEASE,P+"admin-public-review-ui.js","7da6de6b939fa2812d6a802169ab632dbf1d3855"),
 ("document-sql-old",RELEASE,P+"031_final_registration_workflow.sql","77b4eb7269f3bba6c819a2f1420a599dc2436f30"),
 ("document-sql-new",NEXT_RELEASE,P+"033_final_document_review.sql","0e7203c792ceca5c1519f1281a83b212428623a0"),
 ("document-bridge-old",RELEASE,P+"public-final-review.cjs","7284bac147ba7f918e468ec07971263f4539804e"),
 ("document-bridge-new",NEXT_RELEASE,P+"public-final-review.cjs","85c6cd7e1aca6a77f4f547557cfb6a0ff2dfcaf8"),
)
SIG="real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)"
PSQL=["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=sqlstate","-d","teyza_staff"]
def psql(query):
    return run(PSQL+["-c",query],timeout=30).decode().strip()

def apply_sql(data):
    result=subprocess.run(PSQL+["-1","-f","-"],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                          cwd="/",env=ENV,timeout=45)
    need(result.returncode==0,"Document function transaction failed; inspect private recovery backup")

def sql_body(data):
    pattern=r"CREATE OR REPLACE FUNCTION teyza_registration\.real_review_admin\([\s\S]*?AS \$fn\$([\s\S]*?)\$fn\$;"
    match=re.findall(pattern,norm(data).decode("utf-8"))
    need(len(match)==1,"Pinned document SQL function missing")
    return match[0].strip()

def db_body():
    return norm(bytes.fromhex(psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid='teyza_registration."+SIG+"'::regprocedure"))).decode().strip()

def db_acl():
    return psql("SELECT jsonb_build_object('owner',proowner,'securityDefiner',prosecdef,'acl',proacl,'config',proconfig)::text FROM pg_proc WHERE oid='teyza_registration."+SIG+"'::regprocedure")

def db_permissions():
    sig="teyza_registration."+SIG
    need(psql("SELECT (has_function_privilege('teyza_real_review','"+sig+"','EXECUTE') AND NOT has_function_privilege('teyza_public_evidence','"+sig+"','EXECUTE') AND NOT has_function_privilege('teyza_staff_app','"+sig+"','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='"+sig+"'::regprocedure AND a.grantee=0))::text")=="true","Private review grants differ")

def history_ready():
    return psql("SELECT teyza_registration.combined_history_ready()::text")=="true"

def refresh_history():
    # This is the already installed read-only Paystack finance sync, not a
    # checkout or renewal operation. Do not modify historical acceptance flags.
    if not history_ready():
        print("HISTORICAL FINANCE INVENTORY STALE OR UNAVAILABLE",flush=True)
        need(psql("SELECT coalesce((SELECT coverage_accepted AND source_freeze_accepted FROM teyza_registration.legacy_review_registry WHERE singleton),false)::text")=="true","Historical coverage/freeze not accepted")
        unit=run(["systemctl","show","teyza-finance-sync.service","-p","ExecStart","--value"]).decode()
        need("/opt/teyza-registration-live-services/" in unit and "finance-provider-sync.cjs" in unit,"Unexpected finance service")
        run(["systemctl","start","teyza-finance-sync.service"],timeout=440)
    need(history_ready(),"Read-only historical inventory still unavailable")
    print("HISTORICAL FINANCE INVENTORY: CURRENT",flush=True)
    print("READ-ONLY FINANCE TIMER:",run(["systemctl","is-active","teyza-finance-sync.timer"]).decode().strip(),flush=True) if subprocess.run(["systemctl","is-active","--quiet","teyza-finance-sync.timer"]).returncode==0 else print("READ-ONLY FINANCE TIMER: NOT ACTIVE; REVIEW REQUIRED",flush=True)

def check_contact_readiness(raw):
    x=json.loads(raw)
    need(x.get("schema")==1 and x.get("publicContactEnabled") is True and x.get("publicRegistrationEnabled") is False and x.get("phoneProvider")=="twilio" and x.get("noticeVersion")=="public-contact-v1","Contact readiness contract differs")

def config_plan(raw):
    text=raw.decode("utf-8")
    for group,actions in (("public-intake",CONTACT),("public-evidence",EVIDENCE)):
        for action in actions:
            route=PREFIX+group+"/"+action
            matches=list(re.finditer(r"location\s+=\s+"+re.escape(route)+r"\s*\{[^{}]*\}",text))
            need(len(matches)==1,"Expected exact registration route: "+action)
            m=matches[0]; block=m.group()
            required=["proxy_set_header Authorization $http_authorization;","proxy_set_header Origin $http_origin;",
                      'proxy_set_header X-Forwarded-For "";',"access_log off;","limit_req_status 429;"]
            if group=="public-intake":
                required+=["client_max_body_size 2k;","limit_req zone=teyza_public_contact burst=8 nodelay;",
                           "proxy_pass http://127.0.0.1:8793;"]
            else:
                required+=["client_max_body_size "+("10m" if action=="upload" else "4k")+";",
                           "limit_req zone=teyza_combined_evidence burst=12 nodelay;",
                           "limit_conn teyza_combined_evidence_connections 3;","limit_conn_status 429;",
                           "proxy_pass http://unix:/run/teyza-public-evidence/evidence.sock:;"]
            need(all(x in block for x in required),"Registration proxy security baseline differs: "+action)
            # Exact fixed guard, not a global allow/deny replacement.
            if block.count(GUARD)==1:
                candidate=block.replace(GUARD,OPEN,1)
            elif block.count(OPEN)==1:
                candidate=block
            else:
                raise RuntimeError("Unknown registration access rule: "+action)
            need(len(re.findall(r"\b(?:allow|deny)\s+",candidate))==1,"Unexpected additional access directives")
            text=text[:m.start()]+candidate+text[m.end():]
    return text.encode("utf-8")

def auth_probe_with_backoff(args):
    # Validation requests share the production limiter. Retry only explicit
    # 429 responses; never count a 429 (or any other unexpected code) as
    # successful authentication. Preserve all production rate limits.
    for delay in (0,5,10,20):
        if delay:
            print("AUTH PROBE RATE LIMITED; RETRY AFTER",delay,"SECONDS",flush=True)
            time.sleep(delay)
        status=run(args).decode().strip()
        if status!="429":return status
    return status

def route_probe(route,method="GET",foreign=False,private=False):
    args=["curl","--disable","--noproxy","*","-sS","--max-time","10","-o","/dev/null","-w","%{http_code}","--request",method]
    if method=="POST":
        args+=["-H","Origin: https://teyza.co.za","-H","Content-Type: application/json","-d","{}"]
    elif foreign:args+=["-H","Origin: https://example.invalid"]
    if private:args+=["http://127.0.0.1:8793"+route]
    else:args+=["--resolve","teyza.co.za:443:127.0.0.1","https://teyza.co.za"+route]
    return auth_probe_with_backoff(args)

def verify_public_routes():
    check_contact_readiness(curl("teyza.co.za",PREFIX+"public-intake/readiness"))
    for route,method,foreign,expected in (
        ("public-intake/intake","POST",False,"401"),
        ("public-intake/readiness","GET",True,"403"),
        ("public-evidence/entry-readiness","GET",False,"401"),
        ("public-evidence/final-submit","POST",False,"401"),
        ("public-evidence/final-status","GET",True,"403")):
        actual=route_probe(PREFIX+route,method,foreign)
        print("REGISTRATION ROUTE:",route,"HTTP",actual,flush=True)
        need(actual==expected,"Registration route authentication check failed: "+route)
    print("FREE REGISTRATION ROUTES: PUBLIC; AUTHENTICATION AND RATE LIMITS RETAINED",flush=True)

def fetch_sources():
    data={}
    for name,ref,path,sha in SOURCES:
        url="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+ref+"/"+path
        b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000",url],timeout=45)
        need(0<len(b)<500000 and blob(b)==sha,"Pinned source mismatch: "+name)
        data[name]=b
    return data

def staged_sources():
    return {name:verify(secure_read(STATE/name),sha) for name,ref,path,sha in SOURCES}

def admin_upgrade(live,old,current,new):
    anchor=b"function resetRealReview(){"
    finance=anchor+b"\n clearTeyzaFinance();"
    current=norm(current).rstrip(b"\n");new=norm(new).rstrip(b"\n")
    need(current!=new and current.count(anchor)==new.count(anchor)==1,"Unexpected Admin source")
    pairs=[(current,new),(current.replace(anchor,finance,1),new.replace(anchor,finance,1))]
    pairs += [(a.replace(b"\n",b"\r\n"),b.replace(b"\n",b"\r\n")) for a,b in pairs]
    matches=[(a,b) for a,b in pairs if live.count(a)==1]
    if len(matches)==1:
        need(admin_plan(live,old,current)==live,"Previously approved Admin deployment not installed")
        return live.replace(*matches[0],1)
    installed=[(a,b) for a,b in pairs if live.count(b)==1]
    need(not matches and len(installed)==1,"Unknown Admin interface version")
    a,b=installed[0]; prior=live.replace(b,a,1)
    need(admin_plan(prior,old,current)==prior,"Cannot reconstruct previous Admin baseline")
    return live

def release_plan(data):
    readiness();verify_website();db_permissions()
    need(history_ready(),"Historical inventory stale; run root staging again to refresh")
    old,current=load_payloads()
    admin=STAFF/"app-real-review.js"
    for file in (admin,BRIDGE):
        need(file.is_file() and not file.is_symlink() and file.resolve()==file,"Unexpected installed path")
    live=admin.read_bytes()
    need(curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==live,"Admin asset HTTP baseline differs")
    updated=admin_upgrade(live,old,current,data["document-ui"])
    bridge=BRIDGE.read_bytes()
    need(bridge in (data["document-bridge-old"],data["document-bridge-new"]) or norm(bridge) in (norm(data["document-bridge-old"]),norm(data["document-bridge-new"])),"Unknown private approval bridge baseline")
    old_body=sql_body(data["document-sql-old"]);new_body=sql_body(data["document-sql-new"])
    need(db_body() in (old_body,new_body),"Unknown document database function baseline")
    conf=CONFIG.resolve(strict=True);need(conf.is_file() and conf.stat().st_uid==0,"Unexpected nginx config path")
    raw=conf.read_bytes();candidate=config_plan(raw)
    # Compare the actual service before allowing public route activation.
    check_contact_readiness(run(["curl","--disable","--noproxy","*","-fsS","--max-time","10","http://127.0.0.1:8793"+PREFIX+"public-intake/readiness"]))
    need(route_probe(PREFIX+"public-intake/intake","POST",private=True)=="401","Private contact authentication failed")
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-registration-preflight-") as folder:
        for name,body in (("admin.js",updated),("bridge.cjs",data["document-bridge-new"])):
            path=Path(folder)/name;path.write_bytes(body);run([NODE,"--check",path])
    print("ADMIN UI, PRIVATE DOCUMENT FUNCTION, APPROVAL BRIDGE AND EXACT REGISTRATION ROUTES: VERIFIED",flush=True)
    return (admin,live,updated,bridge,conf,raw,candidate,old_body,new_body)

def deploy_registration(data):
    admin,live,updated,bridge,conf,raw,candidate,old_body,new_body=release_plan(data)
    before=db_body();acl=db_acl()
    backup=Path(tempfile.mkdtemp(prefix="teyza-registration-release-",dir="/root"))
    for path in (admin,BRIDGE,conf):
        shutil.copy2(path,backup/path.name)
        need((backup/path.name).read_bytes()==path.read_bytes(),"Recovery backup mismatch")
    definition=psql("SELECT pg_get_functiondef('teyza_registration."+SIG+"'::regprocedure)")+"\n;\n"
    (backup/"document-function-original.sql").write_text(definition,encoding="utf-8")
    print("RECOVERY BACKUP:",backup,flush=True)
    changes=[(admin,"admin.teyza.co.za","/admin/staff-v72-real-review.js",live,updated)]
    sql_changed=False;review_changed=False;admin_changed=False;nginx_changed=False
    try:
        need(db_body()==before and db_acl()==acl and admin.read_bytes()==live and BRIDGE.read_bytes()==bridge and conf.read_bytes()==raw,"Concurrent production change")
        if before!=new_body:
            apply_sql(data["document-sql-new"]);sql_changed=True
        need(db_body()==new_body and db_acl()==acl,"Document function or grants changed unexpectedly")
        db_permissions()
        if bridge!=data["document-bridge-new"]:
            atomic(BRIDGE,data["document-bridge-new"]);review_changed=True
            run(["systemctl","restart","teyza-public-review.service"],timeout=60)
        if live!=updated:
            atomic(admin,updated);admin_changed=True;restart_admin()
        verify_published(changes)
        verify_website()
        if raw!=candidate:
            need(conf.read_bytes()==raw,"Concurrent proxy configuration change")
            atomic(conf,candidate);nginx_changed=True
            run(["nginx","-t"]);run(["systemctl","reload","nginx"]);time.sleep(4)
        deadline=time.monotonic()+25
        while True:
            if route_probe(PREFIX+"public-intake/readiness")=="200":break
            need(time.monotonic()<deadline,"Public registration readiness did not recover")
            time.sleep(3)
        verify_public_routes();readiness();db_permissions()
        need(db_body()==new_body and db_acl()==acl,"Final document security verification failed")
        need(admin.read_bytes()==updated and BRIDGE.read_bytes()==data["document-bridge-new"] and conf.read_bytes()==candidate,"Release asset verification failed")
    except BaseException:
        try:
            if nginx_changed:
                need(conf.read_bytes()==candidate,"Concurrent proxy change; inspect backup")
                atomic(conf,raw);run(["nginx","-t"]);run(["systemctl","reload","nginx"]);time.sleep(3)
            if review_changed:run(["systemctl","stop","teyza-public-review.service"],timeout=60)
            if sql_changed:
                need(db_body()==new_body and db_acl()==acl,"Concurrent database function change")
                apply_sql(definition.encode());need(db_body()==before and db_acl()==acl,"Database function restore failed")
            if review_changed:
                need(BRIDGE.read_bytes()==data["document-bridge-new"],"Concurrent bridge change")
                atomic(BRIDGE,bridge);run(["systemctl","start","teyza-public-review.service"],timeout=60)
            if admin_changed:
                need(admin.read_bytes()==updated,"Concurrent Admin change")
                atomic(admin,live);restart_admin()
            verify_published(changes,restoring=True)
            print("ORIGINAL CODE AND ROUTES RESTORED; APPLICATION DATA RETAINED",flush=True)
        except BaseException:
            print("RECOVERY REQUIRES ADMINISTRATOR INSPECTION OF PRIVATE BACKUP",flush=True)
            raise
        raise
    print("ADMIN VIEW, PRIVATE DOCUMENTS AND COMMENT-FREE APPROVAL: DEPLOYED",flush=True)
    print("PUBLIC FREE BUSINESS REGISTRATION ROUTES: ACTIVATED",flush=True)
    print("PAYMENT LOCK, EXISTING APPLICATIONS AND VOUCHER SAFEGUARDS RETAINED",flush=True)

def stage_registration():
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,"Authorized administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        restricted_gateway()
        current=secure_read(CONTROL);candidate=Path(__file__).read_bytes()
        need(current==candidate or blob(norm(current))==CURRENT_CONTROL,"Unexpected previous restricted controller")
        compile(candidate,str(CONTROL),"exec")
        data=fetch_sources()
        refresh_history()
        release_plan(data)
        for name,b in data.items():
            if os.path.lexists(STATE/name):need(secure_read(STATE/name)==b,"Unexpected staged source: "+name)
        backup=Path(tempfile.mkdtemp(prefix="teyza-controller-registration-",dir="/root"))
        shutil.copy2(CONTROL,backup/"controller-original")
        need((backup/"controller-original").read_bytes()==current,"Controller backup failed")
        created=[]
        try:
            for name,b in data.items():
                if not os.path.lexists(STATE/name):
                    exclusive(STATE/name,b,0o600);created.append(STATE/name)
            need(staged_sources()==data and secure_read(CONTROL)==current,"Controller or payload changed")
            if current!=candidate:atomic(CONTROL,candidate)
            need(secure_read(CONTROL)==candidate,"Controller installation failed")
            restricted_gateway()
        except BaseException:
            if secure_read(CONTROL)==candidate and current!=candidate:atomic(CONTROL,current)
            for path in reversed(created):path.unlink()
            raise
        print("GITHUB FREE REGISTRATION RELEASE STAGED:",NEXT_RELEASE,flush=True)
        print("NO PRODUCTION REGISTRATION OR PAYMENT ROUTES CHANGED DURING STAGING",flush=True)


# Migration 034 is deliberately independent of the earlier public-route and
# document release. The installed UI, NGINX and payment configuration are read-only.
HISTORY_RELEASE="dc2199a158ee524a99d8bad67d43a93f289c082f"
HISTORY_CONTROLLER_BASE="bd234c536c0bb16ddb917444b37931116af46f4c"
HISTORY_PREVIOUS_CONTROLLER="56ee889df53a4ce8a403b1c144fcd1dd3ac38562"
HISTORY_SOURCES=(
 ("pending-history-sql",HISTORY_RELEASE,P+"034_pending_legacy_registration.sql","0484d80f6ecfbb7ffdbb704a2f4733e59d0bd9b8"),
 ("pending-history-bridge",HISTORY_RELEASE,P+"public-final-review.cjs","c4b255ac31266cc6d367800ca656cf6b7835df91"),
 ("pending-history-baseline",NEXT_RELEASE,P+"024_history_finance.sql","e3410bfcadcf880e1d1656a0430746af17f3c4d5"),
)
HISTORY_NAMES=("guard_final_history()","guard_live_card_history()","guard_renewal_history()","assert_new_history(uuid,text)","legacy_registration_verdict(text,text,text,text,text)")
ELIGIBLE="pending_legacy_registration_allowed(uuid)"
AUDIT="teyza_registration.pending_legacy_registration_audit"

def history_sources(fetch=False):
    data={}
    for name,ref,path,sha in HISTORY_SOURCES:
        if fetch:
            b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+ref+"/"+path],timeout=45)
            need(0<len(b)<500000 and blob(b)==sha,"Pinned history source mismatch: "+name)
        else:b=verify(secure_read(STATE/name),sha)
        data[name]=b
    return data

def named_body(data,sig):
    name=sig.split("(")[0]
    pattern=r"CREATE (?:OR REPLACE )?FUNCTION teyza_registration\."+re.escape(name)+r"\([\s\S]*?AS \$fn\$([\s\S]*?)\$fn\$;"
    matches=re.findall(pattern,norm(data).decode("utf-8"))
    need(len(matches)==1,"Pinned SQL body missing: "+name)
    return matches[0].strip()

def catalog_body(sig):
    need(sig in HISTORY_NAMES+(ELIGIBLE,),"Unexpected database function")
    h=psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")
    return norm(bytes.fromhex(h)).decode().strip() if h else None

def catalog_contract(sig):
    # Explicit signatures needed by both the migration preflight and deploy.
    need(sig in HISTORY_NAMES+(ELIGIBLE,MIGRATION_QUEUE,SIG),"Unexpected database function")
    result=psql("SELECT jsonb_build_object('owner',proowner,'securityDefiner',prosecdef,'acl',proacl,'config',proconfig)::text FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")
    need(bool(result),"Missing database function contract: "+sig)
    return result

def verify_history_triggers():
    need(psql("SELECT (count(*)=3 AND bool_and(tgenabled='O' AND tgfoid=to_regprocedure('teyza_registration.'||tgname||'()')))::text FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('guard_live_card_history','guard_final_history','guard_renewal_history')")=="true","Historical triggers not verified")

def verify_pending_security():
    sig="teyza_registration."+ELIGIBLE
    need(psql("SELECT (prosecdef AND proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'])::text FROM pg_proc WHERE oid='"+sig+"'::regprocedure")=="true","Pending-history function security differs")
    need(psql("SELECT (has_function_privilege('teyza_real_review','"+sig+"','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='"+sig+"'::regprocedure AND a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_real_review'))))::text")=="true","Pending-history function grants differ")
    for role in ("teyza_public_evidence","teyza_staff_app","teyza_registration_payment","teyza_finance_sync"):
        need(psql("SELECT has_function_privilege('"+role+"','"+sig+"','EXECUTE')::text")=="false","Unexpected history function access")
    need(psql("SELECT (relkind='r' AND relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+AUDIT+"'::regclass")=="true","Continuation audit table privileges differ")
    need(psql("SELECT (count(*)=3)::text FROM pg_constraint WHERE conrelid='"+AUDIT+"'::regclass AND contype IN ('p','u')")=="true","Continuation audit uniqueness constraints differ")
    print("PENDING HISTORY AUDIT AND PRIVATE FUNCTION GRANTS: VERIFIED",flush=True)

def pending_plan(data):
    nginx=readiness();verify_website();db_permissions()
    need(history_ready(),"Historical inventory stale; stage again with authorized administrator")
    old_release=staged_sources()
    old,current=load_payloads()
    admin=STAFF/"app-real-review.js"
    live=admin.read_bytes()
    need(admin_upgrade(live,old,current,old_release["document-ui"])==live and curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==live,"Latest Admin UI must remain unchanged")
    need(db_body()==sql_body(old_release["document-sql-new"]),"Private document review baseline differs")
    verify_public_routes()
    need(BRIDGE.is_file() and not BRIDGE.is_symlink() and BRIDGE.resolve()==BRIDGE,"Unexpected private review path")
    bridge=BRIDGE.read_bytes()
    new=data["pending-history-bridge"]
    need(norm(bridge) in (norm(old_release["document-bridge-new"]),norm(new)),"Unknown final approval service baseline")
    guard=HISTORY_NAMES[0];baseline=data["pending-history-baseline"];candidate=data["pending-history-sql"]
    for sig in HISTORY_NAMES[1:]:
        need(catalog_body(sig)==named_body(baseline,sig),"Existing history guard changed: "+sig)
    verify_history_triggers()
    allowed=catalog_body(ELIGIBLE);old_guard=named_body(baseline,guard);new_guard=named_body(candidate,guard)
    live_guard=catalog_body(guard)
    table=psql("SELECT (to_regclass('"+AUDIT+"') IS NOT NULL)::text")=="true"
    if live_guard==old_guard and allowed is None and not table:
        need(norm(bridge)==norm(old_release["document-bridge-new"]),"New bridge without migration")
        migrated=False
    elif live_guard==new_guard and allowed==named_body(candidate,ELIGIBLE) and table:
        verify_pending_security();migrated=True
    else:raise RuntimeError("Unknown or incomplete migration 034 baseline")
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-pending-preflight-") as folder:
        path=Path(folder)/"bridge.cjs";path.write_bytes(new);run([NODE,"--check",path])
    print("APPROVAL BRIDGE, HISTORY GUARDS, EXISTING UI AND PUBLIC ROUTES: VERIFIED",flush=True)
    return bridge,new,migrated,nginx

def wait_review_ready(timeout=30):
    # systemd may return before asynchronous database checks and socket bind.
    deadline=time.monotonic()+timeout
    while True:
        try:
            health=socket_health("/run/teyza-public-review/review.sock")
            if isinstance(health,dict) and health.get("reviewReady") is True:
                if run(["systemctl","is-active","teyza-public-review.service"],timeout=5).strip()==b"active":
                    print("RESTARTED PRIVATE REVIEW SOCKET: READY",flush=True)
                    return
        except (RuntimeError,subprocess.TimeoutExpired,json.JSONDecodeError):
            pass
        if time.monotonic()>=deadline:
            break
        time.sleep(min(0.5,max(0,deadline-time.monotonic())))
    try:
        status=run(["systemctl","show","teyza-public-review.service","-p","ActiveState","-p","SubState","-p","Result","-p","ExecMainStatus"],timeout=5)
        print("PRIVATE REVIEW SERVICE STATE:",status.decode("utf-8",errors="replace").strip().replace("\n","; "),flush=True)
    except (RuntimeError,subprocess.TimeoutExpired):
        print("PRIVATE REVIEW SERVICE STATE: unavailable",flush=True)
    raise RuntimeError("Private review service did not become ready after restart")

def deploy_pending(data):
    bridge,new,migrated,nginx=pending_plan(data)
    before={sig:catalog_contract(sig) for sig in HISTORY_NAMES}
    backup=Path(tempfile.mkdtemp(prefix="teyza-pending-history-release-",dir="/root"))
    shutil.copy2(BRIDGE,backup/"public-final-review.cjs")
    need((backup/"public-final-review.cjs").read_bytes()==bridge,"Bridge recovery backup differs")
    (backup/"guard-final-history.sql").write_text(psql("SELECT pg_get_functiondef('teyza_registration.guard_final_history()'::regprocedure)")+"\n;\n",encoding="utf-8")
    print("RECOVERY BACKUP:",backup,flush=True)
    changed=False
    try:
        if not migrated:
            need(BRIDGE.read_bytes()==bridge and catalog_body(HISTORY_NAMES[0])==named_body(data["pending-history-baseline"],HISTORY_NAMES[0]),"Concurrent approval release change")
            apply_sql(b"SET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='30s';\n"+data["pending-history-sql"])
            print("MIGRATION 034 TRANSACTION COMMITTED",flush=True)
        else:
            print("MIGRATION 034 ALREADY COMMITTED: NOT REAPPLIED",flush=True)
        need(catalog_body(HISTORY_NAMES[0])==named_body(data["pending-history-sql"],HISTORY_NAMES[0]) and catalog_body(ELIGIBLE)==named_body(data["pending-history-sql"],ELIGIBLE),"Migration SQL verification failed")
        verify_pending_security();verify_history_triggers()
        need(all(catalog_contract(sig)==before[sig] for sig in HISTORY_NAMES),"Existing history function ownership or grants changed")
        need(BRIDGE.read_bytes()==bridge,"Concurrent review service change")
        if bridge!=new:
            atomic(BRIDGE,new);changed=True
            run(["systemctl","restart","teyza-public-review.service"],timeout=60)
            wait_review_ready()
        need(BRIDGE.read_bytes()==new,"Published review service differs")
        need(readiness()==nginx,"Production proxy changed")
        verify_website();verify_pending_security();verify_history_triggers()
        for sig in HISTORY_NAMES[1:]:
            need(catalog_body(sig)==named_body(data["pending-history-baseline"],sig),"Payment/history guard changed")
    except BaseException:
        # Never erase a committed migration or audit row: a real approval may
        # have succeeded after the service restarted. Restore the old bridge
        # (which fails closed for historical accounts) only if safe to do so.
        if changed and BRIDGE.read_bytes()==new:
            atomic(BRIDGE,bridge)
            print("ORIGINAL APPROVAL BRIDGE FILE RESTORED",flush=True)
            try:
                run(["systemctl","restart","teyza-public-review.service"],timeout=60)
                wait_review_ready()
                print("ORIGINAL APPROVAL SERVICE: HEALTH VERIFIED",flush=True)
            except (RuntimeError,subprocess.TimeoutExpired):
                print("ORIGINAL APPROVAL SERVICE HEALTH NOT CONFIRMED; ADMINISTRATOR INSPECTION REQUIRED",flush=True)
        print("COMMITTED MIGRATION AND APPROVAL RECORDS, IF ANY, RETAINED; INSPECT BACKUP",flush=True)
        raise
    print("PENDING LEGACY FREE REGISTRATION CONTINUATION: DEPLOYED",flush=True)
    print("DUPLICATE, LIVE CARD AND RENEWAL GUARDS: RETAINED",flush=True)
    print("NO WEBSITE, ADMIN UI, NGINX OR BILLING SETTINGS CHANGED",flush=True)

def stage_pending():
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,"Authorized administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        restricted_gateway()
        current=secure_read(CONTROL);candidate=Path(__file__).read_bytes()
        need(current==candidate or blob(norm(current)) in (HISTORY_CONTROLLER_BASE,HISTORY_PREVIOUS_CONTROLLER),"Unknown previous controller")
        compile(candidate,str(CONTROL),"exec")
        data=history_sources(fetch=True);refresh_history();pending_plan(data)
        for name,b in data.items():
            if os.path.lexists(STATE/name):need(secure_read(STATE/name)==b,"Unexpected staged payload: "+name)
        backup=Path(tempfile.mkdtemp(prefix="teyza-controller-history-",dir="/root"))
        shutil.copy2(CONTROL,backup/"controller-original")
        need((backup/"controller-original").read_bytes()==current,"Controller backup mismatch")
        created=[]
        try:
            for name,b in data.items():
                if not os.path.lexists(STATE/name):exclusive(STATE/name,b,0o600);created.append(STATE/name)
            need(history_sources()==data and secure_read(CONTROL)==current,"Concurrent staging change")
            if current!=candidate:atomic(CONTROL,candidate)
            restricted_gateway();need(secure_read(CONTROL)==candidate,"Controller install mismatch")
        except BaseException:
            if current!=candidate and secure_read(CONTROL)==candidate:atomic(CONTROL,current)
            for path in reversed(created):path.unlink()
            raise
        print("GITHUB PENDING HISTORY RELEASE STAGED:",HISTORY_RELEASE,flush=True)
        print("NO APPLICATION OR PAYMENT CHANGES DURING STAGING",flush=True)

# 035 retains the same forced command and sudo contract. The root console
# stages exact GitHub blobs and privately derived identity bindings.
MIGRATION_RELEASE="689a4f5fa060333dd4f866f59940338677d33c5d"
MIGRATION_CONTROL_BASE="fd81fa52489d0b8655fade1ab5e57a4655a5249a"
MIGRATION_PREVIOUS_CONTROLLER="5e3d14aa78a11da7656c8a447fab355219886e0e"
MIGRATION_FIRST_CONTROLLER="6eddf4e051e6a357a0da47771b64caf91b981750"
MIGRATION_FILES=(
 ("migration-sql",P+"035_admin_migration_reconciliation.sql","23f38b3c22eba9506037030e411f6ae956a7719b"),
 ("migration-admin",P+"admin-public-review-ui.js","d1e2fad3d8eff13b9f69792a5be8813378a16bf7"),
 ("migration-bridge",P+"public-final-review.cjs","d2f590bba2f5ac00760f7f777e558e6124828ffb"),
)
MIGRATION_QUEUE="public_final_admin_queue(bytea,integer)"
MIGRATION_FUNCTIONS=(
 "legacy_migration_candidate(uuid)","legacy_migration_review_summary(uuid)",
 "public_final_admin_migration_review(bytea,uuid,integer,jsonb,text,text,integer)",
 "legacy_migration_approval_ready(uuid)",
)
MIGRATION_TABLES=("legacy_migration_provider_bindings","legacy_migration_review_intents","legacy_migration_approval_audit")
MIGRATION_BINDINGS=STATE/"migration-bindings"

def migration_sources(fetch=False):
    data={}
    for name,path,sha in MIGRATION_FILES:
        if fetch:
            source="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+MIGRATION_RELEASE+"/"+path
            b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000",source],timeout=45)
            need(0<len(b)<500000 and blob(b)==sha,"Pinned migration source mismatch: "+name)
        else:b=verify(secure_read(STATE/name),sha)
        data[name]=b
    return data

def migration_body(sig):
    need(sig in MIGRATION_FUNCTIONS+(MIGRATION_QUEUE,),"Unexpected migration signature")
    h=psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")
    return norm(bytes.fromhex(h)).decode().strip() if h else None

def read_bindings(path):
    p=Path(path)
    need(p.is_absolute() and p.resolve()==p,"Unexpected private bindings path")
    m=p.lstat()
    need(stat.S_ISREG(m.st_mode) and not m.st_mode & 0o077 and 0<m.st_size<=1000000,"Private bindings file permissions or size invalid")
    raw=p.read_bytes()
    x=json.loads(raw)
    need(type(x) is dict and set(x)=={"schema","sourceSha256","bindings"} and x["schema"]==1 and re.fullmatch("[a-f0-9]{64}",x["sourceSha256"]) is not None,"Private bindings contract invalid")
    rows=x["bindings"]
    need(type(rows) is list and 0<len(rows)<=5000,"Private bindings count invalid")
    keys=set()
    for item in rows:
        need(type(item) is dict and set(item)=={"historicalUid","providerKeySha256"} and re.fullmatch("[A-Za-z0-9_.:-]{1,128}",item["historicalUid"]) is not None and re.fullmatch("[a-f0-9]{64}",item["providerKeySha256"]) is not None,"Private binding shape invalid")
        need(item["providerKeySha256"] not in keys,"Ambiguous historical provider binding")
        keys.add(item["providerKeySha256"])
    return raw

def binding_payload(raw):
    # No original subjects, personal details or raw snapshot are sent to GitHub.
    return "convert_from(decode('"+raw.hex()+"','hex'),'UTF8')::jsonb"

def binding_cte(raw):
    return ("WITH p AS (SELECT "+binding_payload(raw)+" AS data), "
            "bindings AS (SELECT p.data->>'sourceSha256' AS source_sha256,b.\"historicalUid\" AS historical_uid,b.\"providerKeySha256\" AS provider_key_sha256 FROM p CROSS JOIN LATERAL jsonb_to_recordset(p.data->'bindings') AS b(\"historicalUid\" text,\"providerKeySha256\" text)) ")

def binding_valid_query(raw):
    return binding_cte(raw)+"""SELECT coalesce((SELECT h.coverage_accepted AND h.source_freeze_accepted AND h.source_sha256=p.data->>'sourceSha256'
 AND NOT EXISTS(SELECT 1 FROM bindings b WHERE NOT coalesce((h.data->'ownerIds') ? b.historical_uid,false)
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(h.data->'accounts') a WHERE a->>'uid'=b.historical_uid AND a->'authMatched'='true'::jsonb AND a->'flags' IN ('[]'::jsonb,'["legacy_payment_review"]'::jsonb))
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(h.data->'subjects') s WHERE encode(sha256(convert_to(s.value,'UTF8')),'hex')=b.provider_key_sha256))
 FROM teyza_registration.legacy_review_registry h CROSS JOIN p WHERE h.singleton),false)"""

def private_query(sql):
    r=subprocess.run(PSQL+["-f","-"],input=(sql+";\n").encode(),stdout=subprocess.PIPE,stderr=subprocess.PIPE,cwd="/",env=ENV,timeout=30)
    need(r.returncode==0,"Private binding validation failed")
    return r.stdout.decode().strip()

def verify_binding_source(raw):
    need(private_query("SELECT ("+binding_valid_query(raw)+")::text")=="true","Bindings do not match the accepted frozen historical source")

def binding_insert(raw):
    # Validate again inside the schema transaction. Preserve source/finance rows.
    return ("LOCK TABLE teyza_registration.legacy_review_registry IN SHARE MODE;\n"
            "DO $binding$ BEGIN IF NOT ("+binding_valid_query(raw)+") THEN RAISE EXCEPTION 'Historical binding mismatch'; END IF; END $binding$;\n"
            +binding_cte(raw)+"INSERT INTO teyza_registration.legacy_migration_provider_bindings(source_sha256,historical_uid,provider_key_sha256) SELECT source_sha256,historical_uid,provider_key_sha256 FROM bindings;\n").encode()

def verify_binding_rows(raw):
    q=binding_cte(raw)+"""SELECT (NOT EXISTS(SELECT * FROM bindings EXCEPT SELECT source_sha256,historical_uid,provider_key_sha256 FROM teyza_registration.legacy_migration_provider_bindings)
 AND NOT EXISTS(SELECT source_sha256,historical_uid,provider_key_sha256 FROM teyza_registration.legacy_migration_provider_bindings EXCEPT SELECT * FROM bindings))::text"""
    need(private_query(q)=="true","Imported bindings differ from the staged private projection")

def migration_admin_plan(live,previous,new,old,current):
    anchor=b"function resetRealReview(){"
    finance=anchor+b"\n clearTeyzaFinance();"
    a=norm(previous).rstrip(b"\n");b=norm(new).rstrip(b"\n")
    need(a!=b and a.count(anchor)==b.count(anchor)==1,"Unexpected migration Admin UI")
    pairs=[(a,b),(a.replace(anchor,finance,1),b.replace(anchor,finance,1))]
    pairs=list(dict.fromkeys(pairs+[(x.replace(b"\n",b"\r\n"),y.replace(b"\n",b"\r\n")) for x,y in pairs]))
    matches=[(x,y) for x,y in pairs if live.count(x)==1]
    if len(matches)==1:
        need(admin_upgrade(live,old,current,previous)==live,"Document review baseline not installed")
        return live.replace(*matches[0],1)
    installed=[(x,y) for x,y in pairs if live.count(y)==1]
    need(not matches and len(installed)==1,"Unknown migration Admin UI baseline")
    x,y=installed[0];prior=live.replace(y,x,1)
    need(admin_upgrade(prior,old,current,previous)==prior,"Cannot reconstruct document review baseline")
    return live

def verify_migration_security(data,raw):
    for sig in MIGRATION_FUNCTIONS:
        full="teyza_registration."+sig
        need(migration_body(sig)==named_body(data["migration-sql"],sig),"Migration function differs: "+sig)
        role_grant=sig in MIGRATION_FUNCTIONS[2:]
        grant_condition="(SELECT oid FROM pg_roles WHERE rolname='teyza_real_review')" if role_grant else "p.proowner"
        need(psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,"+grant_condition+")) AND has_function_privilege('teyza_real_review','"+full+"','EXECUTE')="+str(role_grant).lower()+")::text FROM pg_proc p WHERE oid='"+full+"'::regprocedure")=="true","Migration function permissions differ: "+sig)
        for role in ("teyza_public_evidence","teyza_staff_app","teyza_registration_payment","teyza_finance_sync"):
            need(psql("SELECT has_function_privilege('"+role+"','"+full+"','EXECUTE')::text")=="false","Unexpected migration function access")
    for name in MIGRATION_TABLES:
        full="teyza_registration."+name
        need(psql("SELECT (relkind='r' AND relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+full+"'::regclass")=="true","Migration audit/bindings table access differs")
    need(psql("SELECT (NOT EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_review_intents))::text")=="true","Unfinished migration intent")
    verify_binding_rows(raw)
    print("MIGRATION AUDIT, PRIVATE BINDINGS AND FUNCTION GRANTS: VERIFIED",flush=True)

def migration_contracts():
    return {sig:catalog_contract(sig) for sig in HISTORY_NAMES+(ELIGIBLE,MIGRATION_QUEUE,SIG)}

def migration_controller_bytes(raw):
    candidate=norm(raw)
    need(candidate.startswith(b"#!/usr/bin/python3 -I\n"),"Unexpected controller interpreter")
    compile(candidate,str(CONTROL),"exec")
    return candidate

def migration_plan(data,raw):
    nginx=readiness();verify_website();db_permissions();verify_public_routes()
    need(history_ready(),"Historical inventory stale; authorized root staging required")
    verify_binding_source(raw)
    prior=history_sources();doc=staged_sources();old,current=load_payloads()
    admin=STAFF/"app-real-review.js"
    for f in (admin,BRIDGE):
        need(f.is_file() and not f.is_symlink() and f.resolve()==f,"Unexpected production path")
    live=admin.read_bytes();bridge=BRIDGE.read_bytes()
    need(curl("admin.teyza.co.za","/admin/staff-v72-real-review.js")==live,"Admin HTTP bytes differ")
    updated=migration_admin_plan(live,doc["document-ui"],data["migration-admin"],old,current)
    need(db_body()==sql_body(doc["document-sql-new"]),"Private document review baseline differs")
    need(norm(bridge) in (norm(prior["pending-history-bridge"]),norm(data["migration-bridge"])),"Unknown approval bridge baseline")
    for sig in HISTORY_NAMES[1:]:
        need(catalog_body(sig)==named_body(prior["pending-history-baseline"],sig),"Existing payment/history guard changed")
    need(catalog_body(ELIGIBLE)==named_body(prior["pending-history-sql"],ELIGIBLE),"Pending legacy continuation changed")
    verify_history_triggers();verify_pending_security()
    old_guard=named_body(prior["pending-history-sql"],HISTORY_NAMES[0])
    new_guard=named_body(data["migration-sql"],HISTORY_NAMES[0])
    old_queue=named_body(doc["document-sql-old"],MIGRATION_QUEUE)
    new_queue=named_body(data["migration-sql"],MIGRATION_QUEUE)
    present=[psql("SELECT (to_regclass('teyza_registration."+n+"') IS NOT NULL)::text")=="true" for n in MIGRATION_TABLES]
    if not any(present):
        need(catalog_body(HISTORY_NAMES[0])==old_guard and migration_body(MIGRATION_QUEUE)==old_queue and all(migration_body(s) is None for s in MIGRATION_FUNCTIONS),"Unknown pre-035 database baseline")
        need(norm(bridge)==norm(prior["pending-history-bridge"]) and live!=updated,"Migration UI or service installed before schema")
        migrated=False
    elif all(present):
        need(catalog_body(HISTORY_NAMES[0])==new_guard and migration_body(MIGRATION_QUEUE)==new_queue,"Migration 035 database functions differ")
        verify_migration_security(data,raw);migrated=True
    else:raise RuntimeError("Incomplete migration 035")
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-migration-preflight-") as folder:
        for n,v in (("admin.js",updated),("bridge.cjs",data["migration-bridge"])):
            f=Path(folder)/n;f.write_bytes(v);run([NODE,"--check",f])
    migration_contracts()
    print("ALL MIGRATION DATABASE FUNCTION CONTRACTS: VERIFIED",flush=True)
    print("MIGRATION RELEASE PREFLIGHT: PASSED",flush=True)
    return admin,live,updated,bridge,migrated,nginx

def deploy_migration(data,raw):
    admin,live,updated,bridge,migrated,nginx=migration_plan(data,raw)
    before=migration_contracts()
    names=tuple(before)
    backup=Path(tempfile.mkdtemp(prefix="teyza-migration-035-release-",dir="/root"))
    for file in (admin,BRIDGE):
        shutil.copy2(file,backup/file.name)
        need((backup/file.name).read_bytes()==file.read_bytes(),"Recovery backup mismatch")
    for name,sig in (("guard-final-history.sql",HISTORY_NAMES[0]),("final-admin-queue.sql",MIGRATION_QUEUE)):
        (backup/name).write_text(psql("SELECT pg_get_functiondef('teyza_registration."+sig+"'::regprocedure)")+"\n;\n",encoding="utf-8")
    print("RECOVERY BACKUP:",backup,flush=True)
    review_changed=False;admin_changed=False
    changes=[(admin,"admin.teyza.co.za","/admin/staff-v72-real-review.js",live,updated)]
    try:
        need(admin.read_bytes()==live and BRIDGE.read_bytes()==bridge,"Concurrent application change")
        if not migrated:
            apply_sql(b"SET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='30s';\n"+data["migration-sql"]+b"\n"+binding_insert(raw))
            print("MIGRATION 035 AND PRIVATE BINDINGS: TRANSACTION COMMITTED",flush=True)
        else:print("MIGRATION 035 ALREADY COMMITTED: NOT REAPPLIED",flush=True)
        verify_migration_security(data,raw);verify_history_triggers()
        need(catalog_body(HISTORY_NAMES[0])==named_body(data["migration-sql"],HISTORY_NAMES[0]) and migration_body(MIGRATION_QUEUE)==named_body(data["migration-sql"],MIGRATION_QUEUE),"Migration functions not installed")
        need(all(catalog_contract(s)==before[s] for s in names),"Existing function ownership or grants changed")
        need(BRIDGE.read_bytes()==bridge and admin.read_bytes()==live,"Concurrent code change")
        if norm(bridge)!=norm(data["migration-bridge"]):
            atomic(BRIDGE,data["migration-bridge"]);review_changed=True
            run(["systemctl","restart","teyza-public-review.service"],timeout=60);wait_review_ready()
        if live!=updated:
            atomic(admin,updated);admin_changed=True;restart_admin()
        verify_published(changes);verify_migration_security(data,raw)
        final_plan=migration_plan(data,raw)
        # migration_plan already performed full live readiness and route checks.
        # Compare its verified config digest, then independently recheck the
        # actual config bytes and DB grants without another burst of HTTP probes.
        need(final_plan[-1]==nginx and hashlib.sha256(run(["nginx","-T"])).hexdigest()==nginx and migration_contracts()==before,"Existing routing or permissions changed")
        print("FINAL ROUTING AND DATABASE PERMISSIONS: VERIFIED",flush=True)
    except BaseException:
        try:
            if admin_changed:
                need(admin.read_bytes()==updated,"Concurrent Admin change; inspect backup")
                atomic(admin,live);restart_admin()
            if review_changed:
                need(BRIDGE.read_bytes()==data["migration-bridge"],"Concurrent bridge change; inspect backup")
                atomic(BRIDGE,bridge);run(["systemctl","restart","teyza-public-review.service"],timeout=60);wait_review_ready()
            verify_published(changes,restoring=True)
            print("ORIGINAL APPLICATION CODE RESTORED; COMMITTED MIGRATION AND AUDIT RECORDS RETAINED",flush=True)
        except BaseException:
            print("PRIVATE RECOVERY BACKUP REQUIRES ADMINISTRATOR INSPECTION",flush=True)
            raise
        raise
    print("ADMIN MIGRATION REVIEW AND PRIVATE APPROVAL NOTE: DEPLOYED",flush=True)
    print("EXISTING SUBSCRIPTIONS, PAYMENT LOCK AND PUBLIC ROUTES RETAINED",flush=True)

def stage_migration(path):
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,"Authorized administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);restricted_gateway()
        current=secure_read(CONTROL);candidate=migration_controller_bytes(Path(__file__).read_bytes())
        need(current==candidate or blob(norm(current)) in (MIGRATION_CONTROL_BASE,MIGRATION_FIRST_CONTROLLER,MIGRATION_PREVIOUS_CONTROLLER),"Unknown previous restricted controller")
        data=migration_sources(fetch=True);raw=read_bindings(path);refresh_history();migration_plan(data,raw)
        staged={**data,"migration-bindings":raw}
        for name,v in staged.items():
            if os.path.lexists(STATE/name):need(secure_read(STATE/name)==v,"Unexpected staged migration payload: "+name)
        backup=Path(tempfile.mkdtemp(prefix="teyza-controller-migration-035-",dir="/root"))
        shutil.copy2(CONTROL,backup/"controller-original")
        need((backup/"controller-original").read_bytes()==current,"Controller backup mismatch")
        created=[]
        try:
            for name,v in staged.items():
                if not os.path.lexists(STATE/name):exclusive(STATE/name,v,0o600);created.append(STATE/name)
            need(migration_sources()==data and secure_read(MIGRATION_BINDINGS)==raw and secure_read(CONTROL)==current,"Concurrent staging change")
            if current!=candidate:atomic(CONTROL,candidate)
            restricted_gateway();need(secure_read(CONTROL)==candidate,"Controller install mismatch")
        except BaseException:
            if current!=candidate and secure_read(CONTROL)==candidate:atomic(CONTROL,current)
            for f in reversed(created):f.unlink()
            raise
        print("GITHUB MIGRATION 035 RELEASE STAGED:",MIGRATION_RELEASE,flush=True)
        print("NO APPLICATION, HISTORICAL RECORD OR PAYMENT CHANGES DURING STAGING",flush=True)

# 036–038: root-staged, fixed-source release using the existing forced command.
# Never starts payment/notification workers, alters roles, or publishes private evidence.
WORKSPACE_RELEASE="a1edad1c7edc335b2d59cf1665377155c720ab2f"
WORKSPACE_PREVIOUS_CONTROLLER="995b71da3137ecb99581c8168c126a9076dd9db5"
WORKSPACE_MIGRATION035_CONTROLLER="3a3308a589ea669d6934c1a6dfb9dbd5f3439d6d"
WORKSPACE_ROOT=BRIDGE.parent
# The original publication installer uses its own isolated runtime root.
WORKSPACE_LISTING_RUNTIME=Path('/opt/teyza-approved-listings/approved-listings-runtime.cjs')
WORKSPACE_FILES=(
 ("ws-old-sql",P+"031_final_registration_workflow.sql","77b4eb7269f3bba6c819a2f1420a599dc2436f30"),
 ("ws-036",P+"036_approved_owner_profile.sql","c080860f447b4a76aa864a05b0f19b9f30a68a6c"),
 ("ws-037",P+"037_public_approved_business_search.sql","b26c93eb1143048e2f47e97c52d6f34c0fb987df"),
 ("ws-038",P+"038_owner_operation_preferences.sql","2c18686d40a864f54ad56b375749d7bd7b13d1bd"),
 ("ws-gateway",P+"public-evidence-gateway.cjs","97b720cac5d889a4d9bebf192687845da7d3d027"),
 ("ws-listings",P+"approved-listings-runtime.cjs","8e6f0c5ca6dc78a5c9833553bd1ded61b51dcb7d"),
 ("ws-web-evidence","web/app-first/public/js/registration-real-evidence.mjs","650661e292dd9928982d18eb1e2a557a603c1685"),
)
WORKSPACE_PROFILE="final_owner_projection(uuid)"
WORKSPACE_SEARCH="public_approved_business_search(text)"
WORKSPACE_OPS="public_owner_operations(text,text,text,text,integer,jsonb)"
WORKSPACE_TABLE="teyza_registration.owner_operation_preferences"
WORKSPACE_SERVICES=(
 ("teyza-public-evidence.service",WORKSPACE_ROOT/"public-evidence-runtime.cjs"),
 ("teyza-approved-listings.service",WORKSPACE_LISTING_RUNTIME),
)
IDENTITY_OLD=b"onHandoff:(parent,automatic)=>{el('page-title').textContent='Registration complete!';presentHandoff(parent,automatic);}"
IDENTITY_NEW=b"onHandoff:(parent,automatic)=>{presentHandoff(parent,automatic);}"

def workspace_sources(fetch=False):
    data={}
    for key,path,sha in WORKSPACE_FILES:
        if fetch:
            url="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+WORKSPACE_RELEASE+"/"+path
            b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000",url],timeout=45)
        else:b=secure_read(STATE/key)
        need(0<len(b)<500000 and blob(b)==sha,"Workspace pinned source differs: "+key)
        data[key]=b
    return data

def workspace_function(sig):
    need(sig in (WORKSPACE_PROFILE,WORKSPACE_SEARCH,WORKSPACE_OPS),"Unexpected workspace function")
    h=psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")
    return norm(bytes.fromhex(h)).decode().strip() if h else None

def workspace_contract(sig):
    need(sig in (WORKSPACE_PROFILE,WORKSPACE_SEARCH,WORKSPACE_OPS),"Unexpected workspace function")
    return psql("SELECT jsonb_build_object('owner',proowner,'securityDefiner',prosecdef,'acl',proacl,'config',proconfig)::text FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")

def workspace_sql_state(data):
    profile=workspace_function(WORKSPACE_PROFILE)
    search=workspace_function(WORKSPACE_SEARCH)
    ops=workspace_function(WORKSPACE_OPS)
    table=psql("SELECT (to_regclass('"+WORKSPACE_TABLE+"') IS NOT NULL)::text")=="true"
    if profile==named_body(data["ws-old-sql"],WORKSPACE_PROFILE) and search is None and ops is None and not table:return False
    need(profile==named_body(data["ws-036"],WORKSPACE_PROFILE) and search==named_body(data["ws-037"],WORKSPACE_SEARCH) and ops==named_body(data["ws-038"],WORKSPACE_OPS) and table,"Unknown or partial 036–038 migration state")
    return True

def workspace_security():
    for sig,role,definer in ((WORKSPACE_PROFILE,None,False),(WORKSPACE_SEARCH,"teyza_approved_listing_reader",True),(WORKSPACE_OPS,"teyza_public_evidence",True)):
        full="teyza_registration."+sig
        allowed="p.proowner"+(",(SELECT oid FROM pg_roles WHERE rolname='"+role+"')" if role else "")
        query="SELECT (p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND p.prosecdef="+str(definer).lower()+" AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN ("+allowed+")))::text FROM pg_proc p WHERE oid='"+full+"'::regprocedure"
        need(psql(query)=="true","Workspace function security differs: "+sig)
        for candidate in ("teyza_public_evidence","teyza_real_review","teyza_staff_app","teyza_registration_payment","teyza_finance_sync","teyza_approved_listing_reader"):
            need(psql("SELECT has_function_privilege('"+candidate+"','"+full+"','EXECUTE')::text")==str(candidate==role).lower(),"Workspace function access differs: "+sig)
    need(psql("SELECT (relkind='r' AND relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+WORKSPACE_TABLE+"'::regclass")=="true","Owner preference table security differs")
    need(psql("SELECT (teyza_registration.public_owner_operations('release-unregistered','google.com','release-unregistered','release@example.invalid',NULL,NULL)->>'status'='403')::text")=="true","Unregistered owner was not denied")
    print("WORKSPACE DATABASE ISOLATION: VERIFIED",flush=True)

def workspace_old_file(path,old,new):
    live=secure_read(path)
    need(blob(norm(live)) in (old,blob(new)),"Unexpected workspace file baseline: "+path.name)
    return live,new

def workspace_identity(path):
    live=secure_read(path)
    normalized=norm(live)
    if blob(normalized)=="02315a10a88902694591e5c353d123c853edbb08":
        need(live.count(IDENTITY_OLD)==1,"Website handoff anchor missing")
        return live,live.replace(IDENTITY_OLD,IDENTITY_NEW,1)
    need(live.count(IDENTITY_NEW)==1 and blob(norm(live.replace(IDENTITY_NEW,IDENTITY_OLD,1)))=="02315a10a88902694591e5c353d123c853edbb08","Unknown website handoff baseline")
    return live,live

def workspace_service_contract():
    for service,path in WORKSPACE_SERVICES:
        need(run(["systemctl","is-active",service]).strip()==b"active","Required service inactive: "+service)
        command=run(["systemctl","show",service,"-p","ExecStart","--value"]).decode()
        need(str(path) in command,"Unexpected service executable: "+service)

def workspace_listing_probe(query):
    status,body=health_response(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
       "-sS","--max-time","10","https://teyza.co.za/api/registration/v1/approved-listings?"+query],"approved-listings")
    return status,body

def workspace_listing_check(search=False):
    status,body=workspace_listing_probe("q=TeyzaTest4" if search else "lat=-29.85&lon=31.02&radius=3000&category=spaza")
    need(status==200,"Approved listing route HTTP "+str(status))
    x=json.loads(body)
    need(x.get("schema")==1 and x.get("provider")==("teyza_verified_search" if search else "teyza_verified") and isinstance(x.get("entries"),list),"Approved listing response differs")
    if search:
        need(all(item.get("teyzaVerified") is True and "latitude" not in item and "ownerEmail" not in item for item in x["entries"]),"Verified search privacy contract failed")
    print("APPROVED LISTING "+("SEARCH" if search else "NEARBY")+" ROUTE: VERIFIED",flush=True)

OWNER_OPERATIONS_ROUTE=PREFIX+"public-evidence/owner-operations"
OWNER_STATUS_ROUTE=PREFIX+"public-evidence/final-status"

def workspace_proxy_candidate(raw):
    # Clone ONLY the existing authenticated exact-match final-status route.
    # No global proxy, security directive, card route or logging changes.
    text=raw.decode("utf-8")
    def matches(route):
        return list(re.finditer(r"location\s+=\s+"+re.escape(route)+r"\s*\{[^{}]*\}",text))
    source=matches(OWNER_STATUS_ROUTE)
    need(len(source)==1 and text.count(OWNER_STATUS_ROUTE)==1,"Unexpected final-status proxy baseline")
    m=source[0];block=m.group()
    required=("proxy_set_header Authorization $http_authorization;",
      "proxy_set_header Origin $http_origin;",'proxy_set_header X-Forwarded-For "";',
      "access_log off;","limit_req_status 429;","client_max_body_size 4k;",
      "limit_req zone=teyza_combined_evidence burst=12 nodelay;",
      "limit_conn teyza_combined_evidence_connections 3;","limit_conn_status 429;",
      "proxy_pass http://unix:/run/teyza-public-evidence/evidence.sock:;",OPEN)
    need(all(block.count(x)==1 for x in required),"Owner proxy authentication or rate limit baseline differs")
    need(len(re.findall(r"\b(?:allow|deny)\s+",block))==1,"Unexpected source access rule")
    new=block.replace(OWNER_STATUS_ROUTE,OWNER_OPERATIONS_ROUTE,1)
    present=matches(OWNER_OPERATIONS_ROUTE)
    if present:
        need(len(present)==1 and text.count(OWNER_OPERATIONS_ROUTE)==1 and present[0].group()==new,"Unexpected existing owner-operations route")
        return raw
    need(OWNER_OPERATIONS_ROUTE not in text,"Unexpected owner-operations route reference")
    line=text.rfind("\n",0,m.start())+1
    indent=text[line:m.start()]
    need(not indent.strip(),"Unexpected route indentation")
    sep="\r\n" if "\r\n" in text else "\n"
    return (text[:m.end()]+sep+indent+new+text[m.end():]).encode("utf-8")

def workspace_proxy_plan(nginx):
    path=CONFIG.resolve(strict=True)
    raw=secure_read(path);candidate=workspace_proxy_candidate(raw)
    dump=run(["nginx","-T"])
    need(hashlib.sha256(dump).hexdigest()==nginx,"Concurrent Nginx configuration change")
    need(dump.count(raw)==1,"Cannot verify exact Nginx site baseline")
    need(dump.count(OWNER_OPERATIONS_ROUTE.encode())==raw.count(OWNER_OPERATIONS_ROUTE.encode()),"Unexpected owner route in another Nginx file")
    expected=hashlib.sha256(dump.replace(raw,candidate,1)).hexdigest()
    print("OWNER OPERATIONS EXACT PROXY ROUTE:", "ALREADY CONFIGURED" if raw==candidate else "ADDITION VERIFIED",flush=True)
    return path,raw,candidate,expected

def workspace_owner_route_check(private=False):
    # No token and no mutation: GET/POST must be denied, foreign origin forbidden.
    for method,foreign,expected in (("GET",False,"401"),("POST",False,"401"),("GET",True,"403")):
        if private:
            args=["curl","--disable","--noproxy","*","--unix-socket","/run/teyza-public-evidence/evidence.sock",
                  "-sS","--max-time","10","-o","/dev/null","-w","%{http_code}","--request",method]
            if method=="POST":args+=["-H","Content-Type: application/json","-d","{}"]
            if foreign:args+=["-H","Origin: https://example.invalid"]
            actual=run(args+["http://localhost"+OWNER_OPERATIONS_ROUTE]).decode().strip()
        else:
            actual=route_probe(OWNER_OPERATIONS_ROUTE,method,foreign)
        print("OWNER OPERATIONS",("PRIVATE" if private else "PUBLIC"),method,("FOREIGN ORIGIN" if foreign else "NO AUTH"),"HTTP",actual,flush=True)
        need(actual==expected,"Owner operations authentication contract failed: "+method+" HTTP "+actual)

def workspace_plan(data):
    nginx=readiness();db_permissions();verify_public_routes()
    need(history_ready(),"Historical inventory stale; authorized root staging required")
    old= migration_sources();raw=read_bindings(MIGRATION_BINDINGS)
    verify_binding_source(raw);verify_migration_security(old,raw);verify_pending_security();verify_history_triggers()
    need(catalog_body(HISTORY_NAMES[0])==named_body(old["migration-sql"],HISTORY_NAMES[0]) and norm(secure_read(BRIDGE))==norm(old["migration-bridge"]),"Prior Admin migration not installed")
    workspace_service_contract()
    migrated=workspace_sql_state(data)
    if migrated:workspace_security()
    profile_contract=workspace_contract(WORKSPACE_PROFILE)
    need(bool(profile_contract),"Missing owner profile contract")
    a,b=workspace_old_file(WORKSPACE_ROOT/"public-evidence-gateway.cjs","edadc1c97e5edee3ba40ac79655f581d2e2be100",data["ws-gateway"])
    c,d=workspace_old_file(WORKSPACE_LISTING_RUNTIME,"946417ee22f0438f49059b59aad619b56991878e",data["ws-listings"])
    e,f=workspace_old_file(SITE/"registration-real-evidence.mjs","21b3b9e9be7c907c8ba2a72cf722d6a7e7df10ce",data["ws-web-evidence"])
    g,h=workspace_identity(SITE/"registration-public-identity.mjs")
    backend=[(WORKSPACE_ROOT/"public-evidence-gateway.cjs",a,b,WORKSPACE_SERVICES[0][0]),(WORKSPACE_LISTING_RUNTIME,c,d,WORKSPACE_SERVICES[1][0])]
    website=[(SITE/"registration-real-evidence.mjs","teyza.co.za","/registration-release/js/registration-real-evidence.mjs",e,f),
      (SITE/"registration-public-identity.mjs","teyza.co.za","/registration-release/js/registration-public-identity.mjs",g,h)]
    for path,host,route,live,new in website:
        need(curl(host,route)==live,"Website HTTP baseline differs: "+path.name)
    if not migrated:
        need(norm(a)!=b and norm(c)!=d,"Application installed before workspace migrations")
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-workspace-check-") as folder:
        for name,content in (("gateway.cjs",b),("listings.cjs",d),("website.mjs",f),("identity.mjs",h)):
            path=Path(folder)/name;path.write_bytes(content);run([NODE,"--check",path])
    workspace_listing_check()
    proxy=workspace_proxy_plan(nginx)
    print("WORKSPACE RELEASE PREFLIGHT: PASSED",flush=True)
    return backend,website,migrated,nginx,profile_contract,migration_contracts(),proxy

def workspace_restart(service):
    need(service in tuple(x[0] for x in WORKSPACE_SERVICES),"Unexpected restart service")
    run(["systemctl","restart",service],timeout=60)
    deadline=time.monotonic()+45
    while time.monotonic()<deadline:
        try:
            if service=="teyza-public-evidence.service":
                health=socket_health("/run/teyza-public-evidence/evidence.sock")
                ready=health.get("evidenceRuntimeReady") is True and health.get("paymentsEnabled") is True
            else:
                status,body=health_response(["curl","--disable","--noproxy","*","-sS","--max-time","8","http://127.0.0.1:8794/health"],"approved-listings-health")
                ready=status==200 and json.loads(body).get("approvedListingsReady") is True
            if ready and run(["systemctl","is-active",service]).strip()==b"active":return
        except (RuntimeError,subprocess.TimeoutExpired,ValueError):
            pass
        time.sleep(1)
    raise RuntimeError("Workspace service readiness failed: "+service)

def deploy_workspace(data):
    backend,website,migrated,nginx,profile_contract,contracts,proxy=workspace_plan(data)
    conf,old_conf,new_conf,expected_nginx=proxy
    backup=Path(tempfile.mkdtemp(prefix="teyza-workspace-036-038-",dir="/root"))
    for path,live,new,service in backend:
        exclusive(backup/path.name,live,0o600)
    for path,host,route,live,new in website:
        exclusive(backup/path.name,live,0o600)
    exclusive(backup/"owner-projection.sql",(psql("SELECT pg_get_functiondef('teyza_registration."+WORKSPACE_PROFILE+"'::regprocedure)")+"\n;\n").encode(),0o600)
    print("WORKSPACE RECOVERY BACKUP:",backup,flush=True)
    exclusive(backup/"nginx-site-original.conf",old_conf,0o600)
    changed_backend=[];changed_website=[];changed_proxy=False
    try:
        if not migrated:
            apply_sql(b"SET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='30s';\n"+b"\n".join(data[x] for x in ("ws-036","ws-037","ws-038")))
            print("MIGRATIONS 036–038: TRANSACTION COMMITTED",flush=True)
        else:print("MIGRATIONS 036–038: ALREADY COMMITTED",flush=True)
        need(workspace_sql_state(data),"Workspace schema not installed");workspace_security()
        need(workspace_contract(WORKSPACE_PROFILE)==profile_contract and migration_contracts()==contracts,"Existing function permissions changed")
        for path,live,new,service in backend:
            need(secure_read(path)==live,"Concurrent workspace backend change")
            if live!=new:
                atomic(path,new);changed_backend.append((path,live,new,service));workspace_restart(service)
        workspace_owner_route_check(private=True)
        need(CONFIG.resolve(strict=True)==conf and secure_read(conf)==old_conf and hashlib.sha256(run(["nginx","-T"])).hexdigest()==nginx,"Concurrent proxy configuration change")
        if old_conf!=new_conf:
            atomic(conf,new_conf);changed_proxy=True
            run(["nginx","-t"])
            need(hashlib.sha256(run(["nginx","-T"])).hexdigest()==expected_nginx,"Unexpected Nginx configuration diff")
            run(["systemctl","reload","nginx"],timeout=60);time.sleep(3)
        workspace_owner_route_check()
        for path,host,route,live,new in website:
            need(secure_read(path)==live,"Concurrent workspace website change")
            if live!=new:atomic(path,new);changed_website.append((path,host,route,live,new))
        verify_published(website)
        workspace_listing_check(True);workspace_listing_check()
        need(readiness()==expected_nginx,"Unexpected routing or billing readiness change")
        need(secure_read(conf)==new_conf,"Owner operations proxy changed unexpectedly")
        verify_public_routes();workspace_security()
        need(migration_contracts()==contracts and workspace_contract(WORKSPACE_PROFILE)==profile_contract,"Existing database grants changed")
    except BaseException:
        try:
            if changed_proxy:
                need(CONFIG.resolve(strict=True)==conf and secure_read(conf)==new_conf,"Concurrent proxy change during recovery")
                atomic(conf,old_conf);run(["nginx","-t"]);run(["systemctl","reload","nginx"],timeout=60);time.sleep(3)
                need(hashlib.sha256(run(["nginx","-T"])).hexdigest()==nginx,"Original proxy configuration restore failed")
            for path,host,route,live,new in reversed(changed_website):
                need(secure_read(path)==new,"Concurrent website change during recovery");atomic(path,live)
            for path,live,new,service in reversed(changed_backend):
                need(secure_read(path)==new,"Concurrent backend change during recovery");atomic(path,live);workspace_restart(service)
            if changed_website:verify_published(changed_website,restoring=True)
            print("ORIGINAL CODE AND ROUTES RESTORED; COMMITTED WORKSPACE SCHEMA RETAINED",flush=True)
        except BaseException:
            print("WORKSPACE RECOVERY BACKUP REQUIRES AUTHORIZED ADMINISTRATOR",flush=True);raise
        raise
    print("VERIFIED BUSINESS WORKSPACE AND PUBLIC SEARCH: DEPLOYED",flush=True)
    print("WEBSITE HANDOFF AND OWNER OPERATION PREFERENCES: DEPLOYED",flush=True)
    print("PAYMENT LOCK AND HISTORICAL ACCOUNTS RETAINED; NO ORDER OR MESSAGE DISPATCH",flush=True)

def stage_workspace():
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,"Authorized administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);restricted_gateway()
        current=secure_read(CONTROL);candidate=migration_controller_bytes(Path(__file__).read_bytes())
        need(current==candidate or blob(norm(current)) in (WORKSPACE_PREVIOUS_CONTROLLER,WORKSPACE_MIGRATION035_CONTROLLER),"Unexpected previous controller")
        data=workspace_sources(True);refresh_history();workspace_plan(data)
        for name,v in data.items():
            if os.path.lexists(STATE/name):need(secure_read(STATE/name)==v,"Unexpected staged workspace payload: "+name)
        backup=Path(tempfile.mkdtemp(prefix="teyza-workspace-controller-",dir="/root"))
        exclusive(backup/"controller-original",current,0o600)
        created=[]
        try:
            for name,v in data.items():
                if not os.path.lexists(STATE/name):exclusive(STATE/name,v,0o600);created.append(STATE/name)
            need(workspace_sources()==data and secure_read(CONTROL)==current,"Concurrent staging change")
            if current!=candidate:atomic(CONTROL,candidate)
            restricted_gateway();need(secure_read(CONTROL)==candidate,"Controller install mismatch")
        except BaseException:
            if current!=candidate and secure_read(CONTROL)==candidate:atomic(CONTROL,current)
            for file in reversed(created):file.unlink()
            raise
        print("GITHUB WORKSPACE RELEASE STAGED:",WORKSPACE_RELEASE,flush=True)
        print("NO APPLICATION, DATABASE OR PAYMENT CHANGES DURING STAGING",flush=True)

# 039–040. Exact-source growth release; no provider or billing activation.
GROWTH_RELEASE="a13ff1671d8b7cc00285653d8645ea82f37fd2a6"
GROWTH_PREVIOUS=("078b09e672fb58361da5d0b51831b127450fe724","2b2eac411e5dd4819940c5a95e54d62c2b72a80f")
GROWTH_ROOT=Path("/opt/teyza-business-growth-site")
GROWTH_FILES=(
 ("growth-nearby-old",P+"022_approved_nearby.sql","6319d2d850369fa12ee67580cb8893b409873fdd"),
 ("growth-039",P+"039_public_listing_cards.sql","38e3c1e4e567bb4fc1e5156f1b7a925b036798f4"),
 ("growth-040",P+"040_owner_growth_drafts.sql","b386d0a7b55b579150910d9e2679269790a1bea9"),
 ("growth-listings",P+"approved-listings-runtime.cjs","bc20f17977ef7be6622cae4a1dfba2da550fbad6"),
 ("growth-gateway",P+"public-evidence-gateway.cjs","bad68466985bbdec0317d0e68e468b909c771fe0"),
 ("growth-page","web/app-first/public/business-growth.html","ec5bb1d44e071fc3a4b754377cc8c427bdc99435"),
 ("growth-js","web/app-first/public/js/business-growth.mjs","12c430e2bda2de052773221d7002a6281bfa81c7"),
 ("growth-auth","web/app-first/public/js/business-growth-auth.mjs","433db9cadb4b6e08294152a7e1ccd1d95be93cd8"),
 ("growth-css","web/app-first/public/assets/business-growth.css","8cb312c46493f6f9595e1cef1c3d2cc45f5fb65a"),
)
GROWTH_ROUTES=(
 ("growth-page","/business-growth.html","text/html; charset=utf-8"),
 ("growth-js","/js/business-growth.mjs","application/javascript; charset=utf-8"),
 ("growth-auth","/js/business-growth-auth.mjs","application/javascript; charset=utf-8"),
 ("growth-css","/assets/business-growth.css","text/css; charset=utf-8"),
)
GROWTH_NEARBY="public_approved_nearby(double precision,double precision,integer,text)"
GROWTH_OPS="public_owner_operations_v2(text,text,text,text,integer,jsonb)"
GROWTH_PUBLIC_FIELDS="listing_card_public_fields(text)"
GROWTH_DRAFTS="public_owner_growth(text,text,text,text,integer,jsonb)"
GROWTH_TABLE="teyza_registration.owner_growth_drafts"
GROWTH_SIGS=(GROWTH_NEARBY,WORKSPACE_SEARCH,GROWTH_OPS,GROWTH_PUBLIC_FIELDS,GROWTH_DRAFTS)
GROWTH_CSP="default-src 'none'; script-src 'self' https://www.gstatic.com https://apis.google.com; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://business-lift-3c19c.firebaseapp.com https://apis.google.com; frame-src https://business-lift-3c19c.firebaseapp.com; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
def growth_sources(fetch=False):
    data={}
    for key,path,sha in GROWTH_FILES:
        if fetch:
            url="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+GROWTH_RELEASE+"/"+path
            v=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000",url],timeout=45)
        else:v=secure_read(STATE/key)
        need(0<len(v)<500000 and blob(v)==sha,"Growth pinned source differs: "+key)
        data[key]=v
    return data
def growth_body(sig):
    need(sig in GROWTH_SIGS,"Unexpected growth function")
    value=psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')")
    return norm(bytes.fromhex(value)).decode().strip() if value else None
def growth_sql_state(data,prior):
    near,search,ops,fields,drafts=[growth_body(sig) for sig in GROWTH_SIGS]
    table=psql("SELECT (to_regclass('"+GROWTH_TABLE+"') IS NOT NULL)::text")=="true"
    columns=psql("SELECT count(*) FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name='owner_operation_preferences' AND column_name IN ('publish_call','publish_whatsapp')")
    if near==named_body(data["growth-nearby-old"],GROWTH_NEARBY) and search==named_body(prior["ws-037"],WORKSPACE_SEARCH) and (ops,fields,drafts)==(None,None,None) and not table and columns=="0":return False
    for actual,sig,key in ((near,GROWTH_NEARBY,"growth-039"),(search,WORKSPACE_SEARCH,"growth-039"),(ops,GROWTH_OPS,"growth-039"),(fields,GROWTH_PUBLIC_FIELDS,"growth-039"),(drafts,GROWTH_DRAFTS,"growth-040")):
        need(actual==named_body(data[key],sig),"Unknown or partial growth migration: "+sig)
    need(table and columns=="2","Incomplete growth storage")
    return True
def growth_grants():
    for sig,role,definer in ((GROWTH_NEARBY,"teyza_approved_listing_reader",True),(WORKSPACE_SEARCH,"teyza_approved_listing_reader",True),(GROWTH_OPS,"teyza_public_evidence",True),(GROWTH_PUBLIC_FIELDS,None,False),(GROWTH_DRAFTS,"teyza_public_evidence",True)):
        full="teyza_registration."+sig
        allowed="p.proowner"+(",(SELECT oid FROM pg_roles WHERE rolname='"+role+"')" if role else "")
        query="SELECT (p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND p.prosecdef="+str(definer).lower()+" AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'] AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN ("+allowed+")))::text FROM pg_proc p WHERE oid='"+full+"'::regprocedure"
        need(psql(query)=="true","Growth grant or search path differs: "+sig)
        for candidate in ("teyza_public_evidence","teyza_real_review","teyza_staff_app","teyza_registration_payment","teyza_finance_sync","teyza_approved_listing_reader"):
            need(psql("SELECT has_function_privilege('"+candidate+"','"+full+"','EXECUTE')::text")==str(candidate==role).lower(),"Growth function access differs: "+sig)
    for table in (GROWTH_TABLE,WORKSPACE_TABLE):
        need(psql("SELECT (relkind='r' AND relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+table+"'::regclass")=="true","Growth table isolation differs")
    for sig in (GROWTH_OPS,GROWTH_DRAFTS):
        need(psql("SELECT (teyza_registration."+sig.split("(")[0]+"('release-unregistered','google.com','release-unregistered','release@example.invalid',NULL,NULL)->>'status'='403')::text")=="true","Unregistered owner was not denied")
    print("GROWTH DATABASE ISOLATION: VERIFIED",flush=True)
def growth_routes_block():
    routes=[]
    for key,route,mime in GROWTH_ROUTES:
        path=GROWTH_ROOT/key
        routes.append('location = '+route+' { limit_except GET { deny all; } types { } default_type "'+mime+'"; alias '+str(path)+'; expires off; add_header Cache-Control "no-store, max-age=0" always; add_header X-Content-Type-Options "nosniff" always; add_header Strict-Transport-Security "max-age=31536000" always; add_header Referrer-Policy "no-referrer" always; add_header X-Frame-Options "DENY" always; add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always; add_header Content-Security-Policy "'+GROWTH_CSP+'" always; }')
    return "\n    ".join(routes).encode()
def growth_proxy_candidate(raw):
    # The owner-operations exact-match block identifies the existing HTTPS
    # registration vhost. No generic locations or proxy permissions change.
    need(workspace_proxy_candidate(raw)==raw,"Owner operations proxy not deployed")
    marker=("location = "+OWNER_OPERATIONS_ROUTE+" ").encode()
    need(raw.count(marker)==1,"Unexpected owner route anchor")
    block=growth_routes_block()
    present=[raw.count(("location = "+route+" ").encode()) for _,route,_ in GROWTH_ROUTES]
    if any(present):
        need(all(x==1 for x in present) and raw.count(block)==1,"Unknown existing growth routes")
        return raw
    for _,route,_ in GROWTH_ROUTES:need(route.encode() not in raw,"Unexpected growth path in existing site")
    return raw.replace(marker,block+b"\n    "+marker,1)
def growth_proxy_plan(nginx):
    path=CONFIG.resolve(strict=True);raw=secure_read(path);candidate=growth_proxy_candidate(raw)
    dump=run(["nginx","-T"])
    need(hashlib.sha256(dump).hexdigest()==nginx and dump.count(raw)==1,"Concurrent Nginx configuration change")
    for _,route,_ in GROWTH_ROUTES:need(dump.count(("location = "+route+" ").encode())==raw.count(("location = "+route+" ").encode()),"Growth route outside target site")
    return path,raw,candidate,hashlib.sha256(dump.replace(raw,candidate,1)).hexdigest()
def growth_directory():
    if os.path.lexists(GROWTH_ROOT):
        m=GROWTH_ROOT.lstat()
        need(stat.S_ISDIR(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022 and GROWTH_ROOT.resolve()==GROWTH_ROOT,"Unexpected growth directory")
        need(all(x.name in {key for key,_,_ in GROWTH_ROUTES} for x in GROWTH_ROOT.iterdir()),"Unexpected growth asset")
        return True
    return False
def growth_site_plan(data,configured):
    growth_directory()
    for key,route,_ in GROWTH_ROUTES:
        path=GROWTH_ROOT/key
        if os.path.lexists(path):need(secure_read(path)==data[key],"Growth asset differs: "+key)
        elif configured:raise RuntimeError("Configured growth asset missing: "+key)
        status=curl("teyza.co.za",route,status=True)
        if configured:need(status==b"200" and curl("teyza.co.za",route)==data[key],"Growth live asset differs: "+key)
        else:need(status==b"404","Unexpected existing growth HTTP route: "+route)
def growth_publish_assets(data):
    if not growth_directory():
        GROWTH_ROOT.mkdir(mode=0o755)
        GROWTH_ROOT.chmod(0o755) # root process has a restrictive umask
    for key,_,_ in GROWTH_ROUTES:
        path=GROWTH_ROOT/key
        if not os.path.lexists(path):exclusive(path,data[key],0o644)
        need(secure_read(path)==data[key],"Growth asset verification failed")
def growth_route_auth():
    for version in ("X-Teyza-Operations-Version: 2","X-Teyza-Growth-Version: 1"):
        for method,expected,origin in (("GET","401",None),("POST","401","https://teyza.co.za"),("GET","403","https://example.invalid")):
            args=["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","-sS","--max-time","10","-o","/dev/null","-w","%{http_code}","--request",method,"-H",version]
            if origin:args+=["-H","Origin: "+origin]
            if method=="POST":args+=["-H","Content-Type: application/json","-d","{}"]
            code=auth_probe_with_backoff(args+["https://teyza.co.za"+OWNER_OPERATIONS_ROUTE])
            need(code==expected,"Growth route authentication failed: "+method+" HTTP "+code)
    print("GROWTH AND CONTACT APIs: AUTHENTICATION VERIFIED",flush=True)
def growth_actual_listing(require_fields):
    status,body=workspace_listing_probe("q=TeyzaTest4")
    need(status==200,"Actual approved test business search unavailable")
    x=json.loads(body)
    rows=[e for e in x.get("entries",[]) if e.get("id")=="b7eb6928-cb3c-4c60-9927-e8aa646ead6c"]
    need(x.get("schema")==1 and x.get("provider")=="teyza_verified_search" and len(rows)==1 and rows[0].get("teyzaVerified") is True,"Approved test business missing")
    row=rows[0]
    if require_fields:
        expected=json.loads(psql("SELECT teyza_registration.listing_card_public_fields('b7eb6928-cb3c-4c60-9927-e8aa646ead6c')::text"))
        need(type(row.get("cashAccepted")) is bool and row.get("onlinePaymentsAccepted") is False and row.get("sellingEnabled") is False and all(k in row and row[k]==v for k,v in expected.items()),"Public payment/contact projection differs")
        for k in ("publicPhone","publicWhatsApp"):need(row[k] is None or re.fullmatch(r"\+27[0-9]{9}",row[k]),"Invalid public number")
    print("ACTUAL APPROVED BUSINESS RETURNED; PUBLIC CARD FIELDS "+("VERIFIED" if require_fields else "BASELINE VERIFIED"),flush=True)
def growth_plan(data):
    prior=workspace_sources()
    nginx=readiness();db_permissions();verify_public_routes();workspace_service_contract()
    need(history_ready(),"Historical inventory stale; authorized root staging required")
    legacy=migration_sources();bindings=read_bindings(MIGRATION_BINDINGS)
    verify_binding_source(bindings);verify_migration_security(legacy,bindings);verify_pending_security();verify_history_triggers()
    need(catalog_body(HISTORY_NAMES[0])==named_body(legacy["migration-sql"],HISTORY_NAMES[0]) and norm(secure_read(BRIDGE))==norm(legacy["migration-bridge"]),"Prior Admin migration differs")
    need(workspace_function(WORKSPACE_PROFILE)==named_body(prior["ws-036"],WORKSPACE_PROFILE) and workspace_function(WORKSPACE_OPS)==named_body(prior["ws-038"],WORKSPACE_OPS),"Workspace schema differs")
    workspace_security()
    migrated=growth_sql_state(data,prior)
    if migrated:growth_grants()
    backend=[]
    for path,key,oldsha,service in ((WORKSPACE_LISTING_RUNTIME,"growth-listings","8e6f0c5ca6dc78a5c9833553bd1ded61b51dcb7d",WORKSPACE_SERVICES[1][0]),(WORKSPACE_ROOT/"public-evidence-gateway.cjs","growth-gateway","97b720cac5d889a4d9bebf192687845da7d3d027",WORKSPACE_SERVICES[0][0])):
        live,new=workspace_old_file(path,oldsha,data[key]);backend.append((path,live,new,service))
    # A migrated database cannot be read by the old strict-shape reader.
    if migrated:need(backend[0][1]==backend[0][2],"Growth database requires the new compatible listing reader")
    proxy=growth_proxy_plan(nginx)
    growth_site_plan(data,proxy[1]==proxy[2])
    with tempfile.TemporaryDirectory(dir="/root",prefix="teyza-growth-check-") as d:
        for key,suffix in (("growth-gateway",".cjs"),("growth-listings",".cjs"),("growth-js",".mjs"),("growth-auth",".mjs")):
            path=Path(d)/(key+suffix);path.write_bytes(data[key]);run([NODE,"--check",path])
    growth_actual_listing(migrated);workspace_listing_check();workspace_owner_route_check()
    print("GROWTH RELEASE PREFLIGHT: PASSED",flush=True)
    return backend,proxy,migrated,prior,nginx,migration_contracts(),workspace_contract(WORKSPACE_PROFILE)
def deploy_growth(data):
    backend,proxy,migrated,prior,nginx,contracts,profile= growth_plan(data)
    conf,old_conf,new_conf,expected=proxy
    backup=Path(tempfile.mkdtemp(prefix="teyza-growth-039-040-",dir="/root"))
    exclusive(backup/"nginx-original.conf",old_conf,0o600)
    for path,live,new,service in backend:exclusive(backup/path.name,live,0o600)
    changed=[];changed_proxy=False
    try:
        # Upgrade the backward-compatible listing reader BEFORE schema changes.
        for path,live,new,service in backend:
            need(secure_read(path)==live,"Concurrent backend change")
            if live!=new:atomic(path,new);changed.append((path,live,new,service));workspace_restart(service)
        if not migrated:
            apply_sql(b"SET LOCAL lock_timeout='8s';\nSET LOCAL statement_timeout='30s';\n"+data["growth-039"]+b"\n"+data["growth-040"])
            migrated=True
            print("MIGRATIONS 039–040: TRANSACTION COMMITTED",flush=True)
        need(growth_sql_state(data,prior),"Growth schema not installed")
        growth_grants();growth_actual_listing(True);workspace_listing_check()
        workspace_owner_route_check();growth_route_auth()
        growth_publish_assets(data)
        need(CONFIG.resolve(strict=True)==conf and secure_read(conf)==old_conf and hashlib.sha256(run(["nginx","-T"])).hexdigest()==nginx,"Concurrent proxy change")
        if old_conf!=new_conf:
            atomic(conf,new_conf);changed_proxy=True
            run(["nginx","-t"])
            need(hashlib.sha256(run(["nginx","-T"])).hexdigest()==expected,"Unexpected Nginx diff")
            run(["systemctl","reload","nginx"],timeout=60);time.sleep(3)
        growth_site_plan(data,True)
        headers=run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","-sS","--max-time","10","-D","-","-o","/dev/null","https://teyza.co.za/business-growth.html"]).decode().lower()
        need(headers.count("content-security-policy:")==1 and GROWTH_CSP.lower() in headers and "cross-origin-opener-policy: same-origin-allow-popups" in headers and "cache-control: no-store, max-age=0" in headers,"Growth website security headers differ")
        need(readiness()==expected,"Unexpected routing or payment change")
        verify_public_routes();growth_grants()
        need(migration_contracts()==contracts and workspace_contract(WORKSPACE_PROFILE)==profile,"Existing database contract changed")
    except BaseException:
        if changed_proxy:
            need(secure_read(conf)==new_conf,"Concurrent proxy change during recovery")
            atomic(conf,old_conf);run(["nginx","-t"]);run(["systemctl","reload","nginx"],timeout=60);time.sleep(3)
        for path,live,new,service in reversed(changed):
            # Never restore the incompatible old listing reader after the
            # committed projection migration. Preserve the compatible reader.
            if path==WORKSPACE_LISTING_RUNTIME:continue # safe with either schema, including ambiguous transaction outcome
            need(secure_read(path)==new,"Concurrent backend change during recovery")
            atomic(path,live);workspace_restart(service)
        print("GROWTH WEBSITE ROUTES RESTORED; COMMITTED MIGRATIONS AND COMPATIBLE READER RETAINED IF APPLIED",flush=True)
        print("PRIVATE RECOVERY BACKUP:",backup,flush=True);raise
    print("PUBLIC BUSINESS PAYMENT AND CONTACT PROJECTION: LIVE",flush=True)
    print("BUSINESS GROWTH WEBSITE AND DRAFT SAVING: LIVE",flush=True)
    print("PAYMENT LOCKS RETAINED; NO CAMPAIGN OR SUBSCRIPTION ACTIVATION",flush=True)
def stage_growth():
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,"Authorized administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);restricted_gateway()
        current=secure_read(CONTROL);candidate=migration_controller_bytes(Path(__file__).read_bytes())
        need(current==candidate or blob(norm(current)) in GROWTH_PREVIOUS,"Unexpected previous controller")
        data=growth_sources(True);refresh_history();growth_plan(data)
        for key,v in data.items():
            if os.path.lexists(STATE/key):need(secure_read(STATE/key)==v,"Staged source differs: "+key)
        backup=Path(tempfile.mkdtemp(prefix="teyza-growth-controller-",dir="/root"))
        exclusive(backup/"controller-original",current,0o600)
        created=[]
        try:
            for key,v in data.items():
                if not os.path.lexists(STATE/key):exclusive(STATE/key,v,0o600);created.append(STATE/key)
            need(growth_sources()==data and secure_read(CONTROL)==current,"Concurrent growth staging change")
            if current!=candidate:atomic(CONTROL,candidate)
            restricted_gateway();need(secure_read(CONTROL)==candidate,"Controller install mismatch")
        except BaseException:
            if current!=candidate and secure_read(CONTROL)==candidate:atomic(CONTROL,current)
            for path in reversed(created):path.unlink()
            raise
        print("GITHUB GROWTH RELEASE STAGED:",GROWTH_RELEASE,flush=True)
        print("NO APPLICATION, DATABASE OR PAYMENT CHANGES DURING STAGING",flush=True)
def main():
    need(os.geteuid()==0,"Root required")
    args=sys.argv[1:]
    if args==["stage-growth"]:stage_growth();return
    need(len(args)==1 and args[0] in ("check","deploy-guided"),"Unsupported operation")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);restricted_gateway()
        data=growth_sources()
        if args[0]=="check":growth_plan(data)
        else:deploy_growth(data)
if __name__=="__main__":
    try:main()
    except RuntimeError as e:print("STOPPED:",str(e),file=sys.stderr,flush=True);sys.exit(1)
    except Exception as e:print("STOPPED:",type(e).__name__,file=sys.stderr,flush=True);sys.exit(1)
