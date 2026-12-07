param([Parameter(Mandatory=$true)][string]$Commit,[switch]$Apply)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-real-site-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
$Paths = @(
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/016_real_business_attestation.sql"
    "web/app-first/public/business-registration-real.html"
    "web/app-first/public/business-registration-real.css"
    "web/app-first/public/js/registration-real-identity.mjs"
    "web/app-first/public/js/registration-real-entry.mjs"
    "web/app-first/public/js/registration-real-evidence.mjs"
    "web/app-first/public/js/registration-form-model.mjs"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Website packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/stage-real-registration-site.py"
    if ($LASTEXITCODE -ne 0) { throw "Website staging installer unavailable" }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Website upload failed" }
    scp $Installer "${Server}:$Remote.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer upload failed" }
    $Mode = if ($Apply) { "apply" } else { "preflight" }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(100001); assert len(b)<100000 and hashlib.sha256(b).hexdigest()==sys.argv[2] and sys.argv[5] in ('preflight','apply'); sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4]]+(['--apply'] if sys.argv[5]=='apply' else []); exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote.py' '$ScriptHash' '$Remote' '$Hash' '$Mode'"
    if ($LASTEXITCODE -ne 0) { throw "Real website stage stopped; review the diagnostic." }
    if ($Apply) { Start-Process "https://teyza.co.za/business-registration-real.html" }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
