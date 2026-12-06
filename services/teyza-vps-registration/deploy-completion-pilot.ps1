param([Parameter(Mandatory=$true)][string]$Commit,[switch]$Preflight)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-completion-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Paths = @(
    "services/teyza-vps-registration/deploy-completion-pilot.py"
    "services/teyza-vps-registration/synthetic-evidence-pilot-gateway.cjs"
    "web/app-first/public/js/registration-evidence-location-pilot.mjs"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/business-registration-pilot.html"
    "services/teyza-vps-registration/synthetic-completion-service.cjs"
    "web/app-first/public/js/registration-completion-pilot.mjs"
    "services/teyza-vps-registration/admin-completion-pilot-panel.html"
    "services/teyza-vps-registration/admin-completion-pilot-ui.js"
    "services/teyza-vps-registration/013_synthetic_membership_review.sql"
    "services/teyza-vps-registration/patch-completion-pilot.py"
    "services/teyza-vps-registration/deploy-admin-verification.py"
    "services/teyza-vps-registration/deploy-admin-owner-review.py"
    "services/teyza-vps-registration/deploy-twilio-pilot.py"
    "services/teyza-vps-registration/deploy-twilio-ack-recovery.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/deploy-synthetic-evidence-pilot.py"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Completion packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/run-verified-completion-bundle.py"
    if ($LASTEXITCODE -ne 0) { throw "Verified transport unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    $Mode = if ($Preflight) { '--preflight' } else { '--apply' }
    $Command = "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$Remote' --expected-sha256 '$Hash' $Mode"
    if ($Command.Length -gt 8000) { throw "SSH bootstrap too long" }
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    $Result = @(ssh -tt $Server $Command)
    $Exit = $LASTEXITCODE
    $Code = $null
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0) { throw "Combined installation stopped; review diagnostic." }
    if (-not $Preflight) {
        if (-not $Code) { throw "Private invitation was not returned" }
        Start-Process "https://teyza.co.za/business-registration-pilot.html?completion=9"
        Set-Clipboard -Value $Code
        Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
    }
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
