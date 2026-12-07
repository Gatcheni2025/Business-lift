#!/usr/bin/env python3
"""Pinned Admin-only UI update. No database, payment, or proxy changes."""
import fcntl, hashlib, os, shutil, stat, subprocess, sys, tempfile, time, zipfile
from pathlib import Path

SOURCE="services/teyza-vps-registration/admin-public-review-ui.js"
OLD="e032db3b7d6a76f383115a2a43ee8d91acb05b54"
NEW="6f17a773c637569aba07abc01e7093508275e3d8"
ADMIN=Path("/opt/teyza-staff-v72-email-411566186bb8da63/app-real-review.js")
LOCK=Path("/etc/teyza-github-deploy/operation.lock")
NODE="/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node"
SERVICE="teyza-staff.service"
ASSET="/admin/staff-v72-real-review.js"
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,timeout=30):
    return subprocess.run(args,check=True,capture_output=True,timeout=timeout).stdout
def curl(route,status=False):
    return run(["curl","--disable","--noproxy","*","--resolve","admin.teyza.co.za:443:127.0.0.1","-sS","--max-time","10"]+
        (["-o","/dev/null","-w","%{http_code}"] if status else ["-f"])+["https://admin.teyza.co.za"+route])
def blob(b):
    return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def load(name,expected):
    import re
    need(re.fullmatch(r"teyza-approve-[a-f0-9]{32}-(old|new)\.zip",name),"Unexpected archive name")
    with os.fdopen(os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),"rb") as f:
        st=os.fstat(f.fileno())
        need(stat.S_ISREG(st.st_mode) and 0<st.st_size<200000,"Invalid archive")
        with zipfile.ZipFile(f) as z:
            entries=[x for x in z.infolist() if not x.is_dir()]
            need(len(entries)==1 and entries[0].filename==SOURCE and entries[0].file_size<100000,"Unexpected archive contents")
            b=z.read(entries[0])
    need(blob(b)==expected,"Pinned source mismatch")
    return b
def atomic(data,meta):
    fd,name=tempfile.mkstemp(prefix=".teyza-approve-",dir=ADMIN.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode))
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,ADMIN)
    finally:
        if os.path.exists(name):os.unlink(name)
def ui_plan(live,old,new):
    anchor=b"function resetRealReview(){"
    finance=anchor+b"\n clearTeyzaFinance();"
    old,new=old.rstrip(b"\n"),new.rstrip(b"\n")
    need(old.count(anchor)==new.count(anchor)==1,"Unexpected Admin source")
    pairs=[(old,new),(old.replace(anchor,finance,1),new.replace(anchor,finance,1))]
    pairs += [(a.replace(b"\n",b"\r\n"),b.replace(b"\n",b"\r\n")) for a,b in pairs]
    matches=[(a,b) for a,b in pairs if live.count(a)==1]
    installed=[b for a,b in pairs if live.count(b)==1]
    if len(matches)==1 and not installed:return live.replace(*matches[0],1)
    if not matches and len(installed)==1:return live
    raise RuntimeError("Unknown installed Admin UI baseline; do not overwrite. Inspect the active asset.")
def recovered(expected):
    deadline=time.monotonic()+60
    while time.monotonic()<deadline:
        try:
            if run(["systemctl","is-active",SERVICE]).strip()==b"active" and curl("/admin/",True)==b"200" and curl(ASSET)==expected:return
        except (OSError,subprocess.SubprocessError):pass
        time.sleep(2)
    raise RuntimeError("Admin service or served JavaScript did not recover")
def main():
    need(os.geteuid()==0 and len(sys.argv)==3,"Existing VPS administrator required")
    old,new=load(sys.argv[1],OLD),load(sys.argv[2],NEW)
    with os.fdopen(os.open(LOCK,os.O_RDWR|os.O_NOFOLLOW),"rb+") as lock:
        need(stat.S_ISREG(os.fstat(lock.fileno()).st_mode),"Invalid lock")
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(ADMIN.is_file() and not ADMIN.is_symlink(),"Unexpected Admin path")
        meta=ADMIN.stat()
        before=ADMIN.read_bytes()
        recovered(before)
        after=ui_plan(before,old,new)
        print("PINNED ADMIN SOURCE AND LIVE BASELINE: VERIFIED",flush=True)
        if before==after:
            print("APPROVE UI ALREADY DEPLOYED AND VERIFIED",flush=True);return
        backup=Path(tempfile.mkdtemp(prefix="teyza-approve-ui-",dir="/root"))
        shutil.copy2(ADMIN,backup/"app-real-review.js")
        need((backup/"app-real-review.js").read_bytes()==before,"Backup verification failed")
        candidate=backup/"candidate.js";candidate.write_bytes(after)
        run([NODE,"--check",str(candidate)])
        print("PRIVATE BACKUP:",backup,flush=True)
        need(ADMIN.read_bytes()==before,"Concurrent Admin change")
        try:
            atomic(after,meta)
            run(["systemctl","restart",SERVICE],timeout=60)
            recovered(after)
            print("ADMIN APPROVE BUTTON AND POPUP: DEPLOYED",flush=True)
            print("PUBLISHED ADMIN JAVASCRIPT: VERIFIED",flush=True)
        except BaseException:
            if ADMIN.read_bytes()==after:
                atomic(before,meta)
                run(["systemctl","restart",SERVICE],timeout=60)
                recovered(before)
                print("ORIGINAL ADMIN UI RESTORED",flush=True)
            else:print("INSPECT PRIVATE BACKUP BEFORE RETRYING",flush=True)
            raise
    print("NO DATABASE, PROXY OR PAYMENT CHANGES MADE",flush=True)
if __name__=="__main__":
    main()
