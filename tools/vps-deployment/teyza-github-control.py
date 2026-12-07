#!/usr/bin/python3 -I
"""Root-installed, fixed-operation deployment gateway. No remote file or command input."""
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
RELEASE = "a1ed0ba95d6ed15e691271c466aa69706565a049"
P = "services/teyza-vps-registration/"
W = "web/app-first/public/js/"
FILES = (
    (P+"admin-public-review-ui.js", STAFF/"app-real-review.js", "admin.teyza.co.za", "/admin/staff-v72-real-review.js", "618ca4901f0b7fc7f738619af25efaee613f34e4", "5211f075f02109babc9edc8c9af0b773e51a5c83"),
    (W+"registration-real-evidence.mjs", SITE/"registration-real-evidence.mjs", "teyza.co.za", "/registration-release/js/registration-real-evidence.mjs", "62537a4308a05d8bcf0a09e1cd865a1d33ca278c", "095f5bec49b5156ea31f8a617125034993f6e0a5"),
    (W+"registration-public-identity.mjs", SITE/"registration-public-identity.mjs", "teyza.co.za", "/registration-release/js/registration-public-identity.mjs", "7f1d4e14a059ab335bbc9579d967475491e22f90", "a36a7551a08ea2bfa299e4051d55d236ae796b2b"),
)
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

def archive(path, column):
    with zipfile.ZipFile(path) as z:
        entries=[i.filename for i in z.infolist() if not i.is_dir()]
        need(sorted(entries)==sorted(f[0] for f in FILES),"Unexpected archive contents")
        out=[]
        for f in FILES:
            info=z.getinfo(f[0])
            need(info.file_size<2_000_000,"Unexpected release asset size")
            out.append(verify(z.read(info),f[column]))
        return out

def install(pub, old, new):
    need(os.geteuid()==0 and os.environ.get("SUDO_USER")!=USER, "Existing administrator required")
    for path in (HOME,STATE,CONTROL,GATEWAY,SUDOERS):
        need(not os.path.lexists(path),"Deployment setup already exists; inspect before retrying")
    try:
        pwd.getpwnam(USER)
    except KeyError:
        pass
    else:
        raise RuntimeError("Deployment user already exists")
    try:
        grp.getgrnam(USER)
    except KeyError:
        pass
    else:
        raise RuntimeError("Deployment group already exists")
    pub,old,new=(Path(p).resolve(strict=True) for p in (pub,old,new))
    raw=pub.read_text().strip()
    fields=raw.split()
    need(len(fields) in (2,3) and fields[0]=="ssh-ed25519" and
         re.fullmatch(r"[A-Za-z0-9+/=]+",fields[1]) is not None,"Expected a single ED25519 public key")
    run(["ssh-keygen","-l","-f",pub])
    sources=[archive(old,4),archive(new,5)]
    sshd=run(["sshd","-T","-C","user="+USER+",host=localhost,addr=127.0.0.1"]).decode()
    key_paths=next((line.split()[1:] for line in sshd.splitlines() if line.startswith("authorizedkeysfile ")),[])
    need("pubkeyauthentication yes" in sshd and any(x in (".ssh/authorized_keys","%h/.ssh/authorized_keys",str(HOME/".ssh/authorized_keys")) for x in key_paths),
         "Server SSH public-key configuration requires manual review")
    # User cannot write the home, SSH key configuration, gateway, sudoers, or approved payload.
    created=[]
    account=False
    try:
        run(["useradd","--system","--user-group","--no-create-home","--home-dir",HOME,"--shell","/bin/sh",USER])
        account=True
        run(["passwd","-l",USER])
        HOME.mkdir(mode=0o755)
        created.append(HOME)
        HOME.chmod(0o755)
        (HOME/".ssh").mkdir(mode=0o755)
        (HOME/".ssh").chmod(0o755)
        exclusive(HOME/".ssh/authorized_keys",
                  ('restrict,command="'+str(GATEWAY)+'" '+fields[0]+' '+fields[1]+"\n").encode(),0o644)
        STATE.mkdir(mode=0o700)
        created.append(STATE)
        for side,values in zip(("old","new"),sources):
            for i,b in enumerate(values):
                exclusive(STATE/(side+"-"+str(i)),b,0o600)
        # This script was supplied by the existing administrator from a pinned Git commit.
        exclusive(CONTROL,norm(Path(__file__).read_bytes()),0o755)
        created.append(CONTROL)
        gateway='#!/bin/sh\ncase "$SSH_ORIGINAL_COMMAND" in\n  check|deploy-guided) exec /usr/bin/sudo -n '+str(CONTROL)+' "$SSH_ORIGINAL_COMMAND" ;;\n  *) echo "Operation denied" >&2; exit 126 ;;\nesac\n'
        exclusive(GATEWAY,gateway.encode(),0o755)
        created.append(GATEWAY)
        policy=USER+" ALL=(root) NOPASSWD: NOSETENV: "+str(CONTROL)+" check, "+str(CONTROL)+" deploy-guided\n"
        with tempfile.TemporaryDirectory(dir="/root") as d:
            tmp=Path(d)/"sudoers"
            exclusive(tmp,policy.encode(),0o440)
            run(["visudo","-cf",tmp])
        exclusive(SUDOERS,policy.encode(),0o440)
        created.append(SUDOERS)
        run(["visudo","-c"])
    except BaseException:
        for path in reversed(created):
            if path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink(missing_ok=True)
        if account:
            run(["userdel",USER])
        raise
    print("RESTRICTED GITHUB SSH ACCOUNT: CREATED")
    print("ALLOWED OPERATIONS: check, deploy-guided")
    print("APPROVED INTERFACE RELEASE:",RELEASE)
    print("NO PRODUCTION APPLICATION, NGINX, DATABASE OR PAYMENT SETTINGS CHANGED")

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
    return hashlib.sha256(nginx).hexdigest()

def identity_pilot_variants(old,new):
    # The observed VPS identity file is the exact earlier owner-final-status
    # revision, before the later billing interface. Keep that pilot surface
    # unchanged apart from the guided progress labels in the approved release.
    start=b"   if(f.state==='approved'){\n"
    end=b"   return;\n  }\n }catch"
    def split(data):
        need(data.count(start)==1 and data.count(end)==1,
             "Unexpected identity billing block")
        a=data.index(start)
        z=data.index(end,a)
        return data[:a]+data[z:],data[a:z]
    prior,prior_block=split(old)
    updated,updated_block=split(new)
    need(prior_block==updated_block and
         blob(prior+b"\n")=="52a7c80582a32285f19544b7d400bd68f770b355",
         "Earlier pilot identity baseline not verified")
    return prior,updated

def plan():
    staff=Path(run(["systemctl","show","teyza-staff.service","-p","WorkingDirectory","--value"]).decode().strip())
    need(staff==STAFF,"Admin installation differs from approved target")
    need(Path(NODE).is_file(),"Approved Node runtime unavailable")
    changes=[]
    bad=[]
    for i,(source,dest,host,route,oldsha,newsha) in enumerate(FILES):
        old=norm(verify((STATE/("old-"+str(i))).read_bytes(),oldsha)).rstrip(b"\n")
        new=norm(verify((STATE/("new-"+str(i))).read_bytes(),newsha)).rstrip(b"\n")
        need(dest.is_file() and not dest.is_symlink() and dest.resolve()==dest,"Unexpected live target")
        live=dest.read_bytes()
        need(curl(host,route)==live,"HTTP asset differs from installed file: "+dest.name)
        if i==0:
            anchor=b"function resetRealReview(){"
            finance=anchor+b"\n clearTeyzaFinance();"
            pairs=[(old,new)]
            if old.count(anchor)==new.count(anchor)==1:
                pairs.append((old.replace(anchor,finance,1),new.replace(anchor,finance,1)))
            variants=[(a,b) for a,b in pairs]+[(a.replace(b"\n",b"\r\n"),b.replace(b"\n",b"\r\n")) for a,b in pairs]
            matched=[(a,b) for a,b in variants if live.count(a)==1]
            installed=[b for a,b in variants if live.count(b)==1]
            if len(matched)==1 and not installed:
                a,b=matched[0]
                updated=live.replace(a,b,1)
            elif not matched and len(installed)==1:
                updated=live
            else:
                updated=None
        else:
            current=norm(live).rstrip(b"\n")
            updated=live if current==new else new+b"\n" if current==old else None
            if i==1:
                gps_path=STATE/"gps-1"
                m=gps_path.lstat()
                need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode & 0o022,
                     "GPS release payload permissions invalid")
                gps=norm(verify(gps_path.read_bytes(),"22775a1fe13a014557df0622da6cb34202824de2")).rstrip(b"\n")
                if current in (old,new,gps):
                    updated=live if current==gps else gps+b"\n"
                    print("GPS REGISTRATION RELEASE: VERIFIED",flush=True)
            if i==2 and updated is None:
                prior,pilot_updated=identity_pilot_variants(old,new)
                if current==prior and blob(norm(live))=="52a7c80582a32285f19544b7d400bd68f770b355":
                    updated=pilot_updated+b"\n"
                    print("EARLIER PILOT IDENTITY SOURCE: VERIFIED; BILLING UI UNCHANGED",flush=True)
                elif current==pilot_updated:
                    updated=live
        if updated is None:
            print("UNKNOWN BASELINE:",dest.name,"NORMALIZED GIT BLOB:",blob(norm(live)),flush=True)
            bad.append(dest.name)
        else:
            print("BASELINE VERIFIED:",dest.name,flush=True)
            changes.append((dest,host,route,live,updated))
    need(not bad,"Unknown interface baseline; no changes permitted")
    return changes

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
        need(readiness()==nginx_hash,"NGINX configuration changed during deployment")
    except BaseException:
        for dest,live in reversed(changed):
            atomic(dest,live)
        if any(dest==FILES[0][1] for dest,live in changed):
            restart_admin()
        verify_published(changes, restoring=True)
        print("ORIGINAL INTERFACES RESTORED",flush=True)
        raise
    print("TEYZA GUIDED REGISTRATION: DEPLOYED")
    print("NO DATABASE, PAYMENT OR NGINX SETTINGS CHANGED")

def main():
    need(os.geteuid()==0,"Root required")
    args=sys.argv[1:]
    if len(args)==4 and args[0]=="install":
        install(*args[1:])
        return
    need(len(args)==1 and args[0] in ("check","deploy-guided"),"Unsupported operation")
    with open(STATE/"operation.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print("RESTRICTED VPS CONNECTION: VERIFIED",flush=True)
        baseline=readiness()
        changes=plan()
        if args[0]=="deploy-guided":
            deploy(changes,baseline)
        else:
            print("GUIDED RELEASE PREFLIGHT: PASSED")
            print("NO PRODUCTION APPLICATION FILES OR PAYMENT SETTINGS CHANGED")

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
