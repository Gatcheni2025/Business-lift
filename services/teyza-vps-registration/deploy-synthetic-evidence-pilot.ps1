param([Parameter(Mandatory=$true)][string]$Commit,[switch]$Recover)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$PreviousCommit = "738f8372c10535ff2edf2f2eb4c478ef394335ff"
$Remote = "teyza-evidence-browser-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$PreviousRemote = $Remote.Replace(".zip", "-previous.zip")
$Archive = Join-Path $env:TEMP $Remote
$PreviousArchive = Join-Path $env:TEMP $PreviousRemote
$Paths = @(
    "services/teyza-vps-registration/deploy-synthetic-evidence-pilot.py"
    "services/teyza-vps-registration/011_pilot_evidence_location.sql"
    "services/teyza-vps-registration/012_synthetic_evidence_pilot_role.sql"
    "web/app-first/public/business-registration-pilot.html"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-evidence-location-pilot.mjs"
    "services/teyza-vps-registration/synthetic-evidence-pilot-gateway.cjs"
    "services/teyza-vps-registration/pilot-evidence-location.cjs"
    "services/teyza-vps-registration/pilot-evidence-crypto.cjs"
    "services/teyza-vps-registration/directory-claim.cjs"
    "services/teyza-vps-registration/registration-policy.cjs"
    "services/teyza-vps-registration/owner-auth-compat.cjs"
    "services/teyza-vps-registration/pilot-evidence-image.py"
    "services/teyza-mobile-v39/business-types.js"
    "services/teyza-vps-registration/deploy-twilio-pilot.py"
    "services/teyza-vps-registration/deploy-twilio-ack-recovery.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/deploy-business-pilot.py"
    "services/teyza-vps-registration/run-evidence-location-vps-acceptance.py"
)
$PreviousPaths = @(
    "web/app-first/public/business-registration-pilot.html"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    git archive --format=zip "--output=$PreviousArchive" $PreviousCommit @PreviousPaths
    if ($LASTEXITCODE -ne 0) { throw "Previous archive unavailable" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $PreviousHash = (Get-FileHash $PreviousArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    # Send only a small pinned bootstrap, not the full growing installer.
    # The installer is already inside the SHA-256 verified uploaded ZIP.
    $Source = git show "${Commit}:services/teyza-vps-registration/run-verified-evidence-bundle.py"
    if ($LASTEXITCODE -ne 0) { throw "Verified transport bootstrap unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    scp $Archive $PreviousArchive "${Server}:"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    $Mode = if ($Recover) { '--apply --recover' } else { '--apply' }
    $RemoteCommand = "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$Remote' --expected-sha256 '$Hash' --previous-bundle '$PreviousRemote' --previous-sha256 '$PreviousHash' $Mode"
    if ($RemoteCommand.Length -gt 8000) { throw "Verified bootstrap exceeds safe Windows command length" }
    $Result = @(ssh -tt $Server $RemoteCommand)
    $Exit = $LASTEXITCODE
    $Code = $null
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0 -or -not $Code) { throw "Synthetic browser installation stopped; review diagnostic." }
    Start-Process "https://teyza.co.za/business-registration-pilot.html?evidence=8"
    Set-Clipboard -Value $Code
    Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
    Remove-Item $Archive,$PreviousArchive -ErrorAction SilentlyContinue
}
