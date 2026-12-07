param([Parameter(Mandatory=$true)][string]$Commit,[switch]$Apply)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-live-services-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
$Paths = @(
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/deploy-admin-verification.py"
    "services/teyza-vps-registration/patch-public-review-admin.py"
    "services/teyza-vps-registration/admin-public-review-panel.html"
    "services/teyza-vps-registration/admin-public-review-ui.js"
    "services/teyza-vps-registration/public-review-runtime.cjs"
    "services/teyza-vps-registration/public-review-transport.cjs"
    "services/teyza-vps-registration/public-evidence-runtime.cjs"
    "services/teyza-vps-registration/public-evidence-gateway.cjs"
    "services/teyza-vps-registration/real-evidence-gateway.cjs"
    "services/teyza-vps-registration/real-business-attestation.cjs"
    "services/teyza-vps-registration/real-evidence-admin.cjs"
    "services/teyza-vps-registration/real-evidence-location.cjs"
    "services/teyza-vps-registration/real-evidence-worker-client.cjs"
    "services/teyza-vps-registration/real-evidence-crypto.cjs"
    "services/teyza-vps-registration/owner-auth-compat.cjs"
    "services/teyza-vps-registration/directory-claim.cjs"
    "services/teyza-vps-registration/registration-policy.cjs"
    "services/teyza-vps-registration/public-contact-runtime.cjs"
    "services/teyza-vps-registration/public-contact-gateway.cjs"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "services/teyza-vps-registration/owner-intake-service.cjs"
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "services/teyza-vps-registration/paystack-vps-verification.cjs"
    "services/teyza-vps-registration/paystack-reconciliation-worker.cjs"
    "services/teyza-vps-registration/teyza-payment-reconciliation.service"
    "services/teyza-vps-registration/teyza-payment-reconciliation.timer"
    "services/teyza-mobile-v39/business-types.js"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Website packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-registration-live-services.py"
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
    if ($LASTEXITCODE -ne 0) { throw "Registration service installation stopped; review the diagnostic." }
    if ($Apply) { Start-Process "https://admin.teyza.co.za/admin/" }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
