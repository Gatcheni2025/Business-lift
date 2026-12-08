#!/usr/bin/python3 -I
"""Root-staged Admin approval release. GitHub can only check or deploy the pinned asset."""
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
    return run(args+["https://"+host+path])

def socket_health(socket):
    return json.loads(run(["curl","--disable","--noproxy","*","--unix-socket",socket,
                           "-fsS","--max-time","8","http://localhost/health"]))

def readiness():
    nginx=run(["nginx","-T"])
    card="/api/registration/v1/public-evidence/card-start"
    intake="/api/registration/v1/public-intake/readiness"
    get=curl("teyza.co.za",card,status=True).decode()
    # Never probe POST unless unauthenticated GET confirms the closed route.
    post=curl("teyza.co.za",card,"POST",True).decode() if get=="503" else "not-tested"
    admission=curl("teyza.co.za",intake,status=True).decode()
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
    need(get==post=="503" and admission=="403","Pilot route restrictions not confirmed from loopback")
    timer=run(["systemctl","show","teyza-listing-billing.timer","-p","ActiveState","--value"]).strip()
    need(timer==b"inactive","Automatic listing billing is not inactive")
    print("EVIDENCE, REVIEW AND PRIVATE PAYMENT HEALTH: PASSED",flush=True)
    print("PILOT LOOPBACK RESTRICTIONS: PASSED",flush=True)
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

def stage_approve():
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER,
         "Authorized hosting console administrator required")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        restricted_gateway()
        current=secure_read(CONTROL)
        candidate=Path(__file__).read_bytes()
        need(current==candidate or blob(norm(current)) in APPROVED_OLD_CONTROLLERS,
             "Unknown installed controller; do not replace it")
        compile(candidate,str(CONTROL),"exec")
        sources=(fetch_pinned(PREVIOUS_RELEASE,OLD_UI),fetch_pinned(RELEASE,NEW_UI))
        readiness()
        plan_payloads(*sources)
        # Check both payloads before writing anything. A retry may resume
        # staging only identical approved content from a prior interruption.
        for (path,sha),data in zip(PAYLOADS,sources):
            if os.path.lexists(path):
                need(secure_read(path)==data,"Existing staged payload differs")
        if current==candidate:
            need(load_payloads()==sources,"Installed controller payloads incomplete")
            print("GITHUB ADMIN RELEASE ALREADY STAGED",flush=True)
            return
        backup=Path(tempfile.mkdtemp(prefix="teyza-github-controller-",dir="/root"))
        shutil.copy2(CONTROL,backup/"controller-original")
        need((backup/"controller-original").read_bytes()==current,"Controller backup mismatch")
        created=[]
        try:
            for (path,sha),data in zip(PAYLOADS,sources):
                if not os.path.lexists(path):
                    exclusive(path,data,0o600);created.append(path)
            need(load_payloads()==sources,"Staged payload verification failed")
            need(secure_read(CONTROL)==current,"Concurrent controller change")
            atomic(CONTROL,candidate)
            need(secure_read(CONTROL)==candidate,"Controller installation mismatch")
            restricted_gateway()
        except BaseException:
            if CONTROL.read_bytes()==candidate:
                atomic(CONTROL,current)
            need(secure_read(CONTROL)==current,"Controller recovery requires administrator")
            for path in reversed(created):
                path.unlink()
            raise
        print("CONTROLLER BACKUP:",backup,flush=True)
        print("GITHUB ADMIN RELEASE STAGED: "+RELEASE,flush=True)
        print("EXISTING KEY AND ALLOWED OPERATIONS UNCHANGED",flush=True)
        print("NO APPLICATION, DATABASE, PAYMENT OR NGINX SETTINGS CHANGED",flush=True)

def main():
    need(os.geteuid()==0,"Root required")
    args=sys.argv[1:]
    if args==["stage-approve"]:
        stage_approve()
        return
    need(len(args)==1 and args[0] in ("check","deploy-guided"),"Unsupported operation")
    with operation_lock() as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print("RESTRICTED VPS CONNECTION: VERIFIED",flush=True)
        baseline=readiness()
        changes=plan()
        if args[0]=="deploy-guided":
            deploy(changes,baseline)
        else:
            print("ADMIN APPROVE RELEASE PREFLIGHT: PASSED",flush=True)
            print("NO PRODUCTION APPLICATION FILES OR PAYMENT SETTINGS CHANGED",flush=True)

if __name__=="__main__":
    try:
        main()
    except RuntimeError as e:
        print("STOPPED:",str(e),file=sys.stderr,flush=True)
        sys.exit(1)
    except Exception as e:
        # No traceback or subprocess stderr in the public repository's Actions logs.
        print("STOPPED:",type(e).__name__,file=sys.stderr,flush=True)
        sys.exit(1)
