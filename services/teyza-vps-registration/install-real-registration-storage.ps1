param([Parameter(Mandatory=$true)][string]$Commit, [switch]$Recover)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-real-storage-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
try {
    git archive --format=zip "--output=$Archive" $Commit "services/teyza-vps-registration/014_real_evidence_review.sql" "services/teyza-vps-registration/015_real_evidence_roles.sql" "services/teyza-vps-registration/real-evidence-runtime.cjs" "services/teyza-vps-registration/real-evidence-location.cjs" "services/teyza-vps-registration/real-evidence-crypto.cjs" "services/teyza-vps-registration/real-evidence-gateway.cjs" "services/teyza-vps-registration/real-evidence-worker-client.cjs" "services/teyza-vps-registration/real-evidence-admin.cjs" "services/teyza-vps-registration/owner-auth-compat.cjs" "services/teyza-vps-registration/directory-claim.cjs" "services/teyza-vps-registration/registration-policy.cjs" "services/teyza-mobile-v39/business-types.js"
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-real-registration-storage.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer unavailable" }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Archive upload failed" }
    scp $Installer "${Server}:$Remote.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer upload failed" }
    $Mode = if ($Recover) { "recover" } else { "fresh" }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(100001); assert len(b)<100000 and hashlib.sha256(b).hexdigest()==sys.argv[2] and sys.argv[5] in ('fresh','recover'); sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4]]+(['--recover'] if sys.argv[5]=='recover' else []); exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote.py' '$ScriptHash' '$Remote' '$Hash' '$Mode'"
    if ($LASTEXITCODE -ne 0) { throw "Storage installation stopped; see diagnostic above." }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
