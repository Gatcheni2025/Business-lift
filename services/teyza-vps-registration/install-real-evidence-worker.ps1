param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-real-worker-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
try {
    git archive --format=zip "--output=$Archive" $Commit "services/teyza-vps-registration/pilot-evidence-image.py" "services/teyza-vps-registration/real-evidence-worker.py"
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-real-evidence-worker.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer unavailable" }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Archive upload failed" }
    scp $Installer "${Server}:$Remote.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer upload failed" }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(100001); assert len(b)<100000 and hashlib.sha256(b).hexdigest()==sys.argv[2]; sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4]]; exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote.py' '$ScriptHash' '$Remote' '$Hash'"
    if ($LASTEXITCODE -ne 0) { throw "Worker installation stopped; see diagnostic above." }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
