$ErrorActionPreference = "Stop"
$Repo = "Gatcheni2025/Business-lift"
$Server = "ydguvhdz@102.202.44.226"
$Package = "b577f24fa4012c75e6e0da1e7d52f0f48b6c3b54"
$RunId = 47867635982
$ExpectedRelease = "8e62b42874b782e5f6a03cc28686d018e18f3cbb"
$Raw = gh api "repos/$Repo/actions/runs/$RunId"
if ($LASTEXITCODE -ne 0) { throw "Validation lookup failed" }
$Run = ($Raw -join " ") | ConvertFrom-Json
if ($Run.head_sha -ne $ExpectedRelease -or $Run.status -ne "completed" -or $Run.conclusion -ne "success") { throw "GPS release validation has not passed" }
Write-Host "GPS GITHUB VALIDATION: PASSED" -ForegroundColor Green
$Raw = gcloud billing projects describe business-lift-3c19c --format=json
if ($LASTEXITCODE -ne 0) { throw "Google billing verification failed" }
$Billing = ($Raw -join " ") | ConvertFrom-Json
if ($Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled -ne $false) { throw "Google billing must remain disabled" }
Write-Host "GOOGLE BILLING: DISABLED" -ForegroundColor Green
$Name = "teyza-gps-release-" + [guid]::NewGuid().ToString("N") + ".zip"
$Local = Join-Path $env:TEMP $Name
$Control = "tools/vps-deployment/teyza-github-control.py"
$Asset = "tools/vps-deployment/approved/registration-real-evidence.mjs"
try {
    git fetch origin main
    if ($LASTEXITCODE -ne 0) { throw "GitHub fetch failed" }
    git archive --format=zip --output="$Local" $Package $Control $Asset
    if ($LASTEXITCODE -ne 0) { throw "GPS package preparation failed" }
    scp -o StrictHostKeyChecking=yes $Local "$($Server):$Name"
    if ($LASTEXITCODE -ne 0) { throw "GPS package transfer failed" }
    $Python = @'
import os, sys, stat, hashlib, tempfile, shutil, zipfile, fcntl, subprocess
from pathlib import Path
os.umask(0o077)
state=Path("/etc/teyza-github-deploy")
control=Path("/usr/local/sbin/teyza-github-control")
asset=state/"gps-1"
old="8986b21461c7233aef39233f6e5316851f5770e7"
new="195f7e0c7098c32b4f568a21f7705e360ce8d2af"
gps="22775a1fe13a014557df0622da6cb34202824de2"
names=["tools/vps-deployment/teyza-github-control.py","tools/vps-deployment/approved/registration-real-evidence.mjs"]
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def safe(p,directory=False):
    m=p.lstat()
    need((stat.S_ISDIR(m.st_mode) if directory else stat.S_ISREG(m.st_mode)) and m.st_uid==0 and not m.st_mode & 0o022,"Unsafe deployment path")
    return m
def atomic(p,data,mode,uid=0,gid=0):
    fd,tmp=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            f.write(data);f.flush();os.fsync(f.fileno())
            os.fchown(f.fileno(),uid,gid);os.fchmod(f.fileno(),mode)
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
need(os.geteuid()==0,"Existing administrator required")
with zipfile.ZipFile(sys.argv[1]) as z:
    entries=[i.filename for i in z.infolist() if not i.is_dir()]
    need(sorted(entries)==sorted(names),"Unexpected package contents")
    need(all(z.getinfo(n).file_size<2000000 for n in names),"Unexpected package size")
    code,js=[z.read(n).replace(b"\r\n",b"\n") for n in names]
need(blob(code)==new and blob(js)==gps,"Pinned GitHub source mismatch")
compile(code,str(control),"exec")
safe(state,True)
lockfd=os.open(state/"operation.lock",os.O_RDWR|os.O_NOFOLLOW)
with os.fdopen(lockfd,"rb+") as lock:
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    safe(state/"operation.lock")
    m=safe(control)
    before=control.read_bytes()
    need(blob(before) in (old,new),"Unexpected installed controller")
    existed=os.path.lexists(asset)
    if existed:
        safe(asset);need(blob(asset.read_bytes())==gps,"Unexpected GPS payload")
    backup=Path(tempfile.mkdtemp(prefix="teyza-gps-release-backup-",dir="/root"))
    shutil.copy2(control,backup/control.name)
    need((backup/control.name).read_bytes()==before,"Backup failed")
    with tempfile.TemporaryDirectory(dir=backup) as d:
        staged=Path(d)/"registration-real-evidence.mjs";staged.write_bytes(js)
        subprocess.run(["/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node","--check",str(staged)],check=True)
    try:
        if not existed:atomic(asset,js,0o600)
        atomic(control,code,stat.S_IMODE(m.st_mode),m.st_uid,m.st_gid)
        need(blob(control.read_bytes())==new and blob(asset.read_bytes())==gps,"Staged source mismatch")
    except BaseException:
        atomic(control,before,stat.S_IMODE(m.st_mode),m.st_uid,m.st_gid)
        if not existed:asset.unlink(missing_ok=True)
        raise
print("GPS RELEASE AND CONTROLLER: STAGED")
print("ROLLBACK BACKUP:",backup)
print("NO DATABASE, PAYMENT OR NGINX SETTINGS CHANGED")
'@
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Python))
    ssh -tt -o StrictHostKeyChecking=yes $Server "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$Name' && rm -- '$Name'"
    if ($LASTEXITCODE -ne 0) { throw "GPS release staging stopped" }
    gh workflow run teyza-restricted-vps.yml --repo $Repo --ref main -f operation=deploy-guided
    if ($LASTEXITCODE -ne 0) { throw "GPS deployment request failed" }
    Write-Host "GPS DEPLOYMENT REQUESTED" -ForegroundColor Green
} finally {
    Remove-Item $Local -Force -ErrorAction SilentlyContinue
}
