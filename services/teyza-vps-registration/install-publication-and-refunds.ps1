param([Parameter(Mandatory=$true)][string]$Commit,[switch]$Apply)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-publication-refunds-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
$Paths = @(
    "services/teyza-vps-registration/022_approved_nearby.sql"
    "services/teyza-vps-registration/approved-listings-runtime.cjs"
    "services/teyza-vps-registration/real-evidence-gateway.cjs"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/paystack-vps-verification.cjs"
    "services/teyza-vps-registration/paystack-reconciliation-worker.cjs"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Website packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-publication-and-refunds.py"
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
    if ($LASTEXITCODE -ne 0) { throw "Publication/refund installation stopped; review the diagnostic." }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
