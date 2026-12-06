param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-twilio-ack-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$PreviousCommit = "de8fd04a869a41de81d6de803f8a44cd7d6ba737"
$PreviousRemote = $Remote.Replace(".zip", "-previous.zip")
$PreviousArchive = Join-Path $env:TEMP $PreviousRemote
$PreviousPaths = @(
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/business-registration-pilot.html"
)
$Paths = @(
    "services/teyza-vps-registration/deploy-twilio-ack-recovery.py"
    "services/teyza-vps-registration/deploy-twilio-pilot.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/business-registration-pilot.html"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    git archive --format=zip "--output=$PreviousArchive" $PreviousCommit @PreviousPaths
    if ($LASTEXITCODE -ne 0) { throw "Pinned previous release packaging failed" }
    $PreviousHash = (Get-FileHash $PreviousArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/deploy-twilio-ack-recovery.py"
    if ($LASTEXITCODE -ne 0) { throw "Repair unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    scp $PreviousArchive "${Server}:$PreviousRemote"
    if ($LASTEXITCODE -ne 0) { throw "Previous archive upload failed" }
    $Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - '$Remote' --expected-sha256 '$Hash' --previous-bundle '$PreviousRemote' --previous-sha256 '$PreviousHash' --apply")
    $Exit = $LASTEXITCODE
    $Code = $null
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0) { throw "Repair stopped; see diagnostic above." }
    if ($Code) {
        $Ready = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{"X-Teyza-Pilot-Key"=$Code} -MaximumRedirection 0 -TimeoutSec 20
        if ($Ready.phoneProvider -ne "twilio" -or $Ready.phonePilotEnabled -ne $true -or $Ready.publicRegistrationEnabled -ne $false) { throw "Public Twilio readiness failed" }
        Start-Process "https://teyza.co.za/business-registration-pilot.html?sms=5"
        Set-Clipboard -Value $Code
        Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
    }
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
    Remove-Item $Archive,$PreviousArchive -ErrorAction SilentlyContinue
}
