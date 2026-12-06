param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$PreviousCommit = "346bad4be489436c5b59cb9fee0ca8c2d1af28cb"
$Remote = "teyza-business-pilot-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$PreviousRemote = $Remote.Replace(".zip", "-previous.zip")
$Archive = Join-Path $env:TEMP $Remote
$PreviousArchive = Join-Path $env:TEMP $PreviousRemote
$Paths = @(
    "services/teyza-vps-registration/deploy-business-pilot.py"
    "services/teyza-vps-registration/010_pilot_business_details.sql"
    "services/teyza-vps-registration/deploy-twilio-ack-recovery.py"
    "services/teyza-vps-registration/deploy-twilio-pilot.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/business-registration-pilot.html"
)
$PreviousPaths = @(
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/business-registration-pilot.html"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    git archive --format=zip "--output=$PreviousArchive" $PreviousCommit @PreviousPaths
    if ($LASTEXITCODE -ne 0) { throw "Previous archive unavailable" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $PreviousHash = (Get-FileHash $PreviousArchive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/deploy-business-pilot.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    scp $Archive $PreviousArchive "${Server}:"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    $Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - '$Remote' --expected-sha256 '$Hash' --previous-bundle '$PreviousRemote' --previous-sha256 '$PreviousHash' --apply")
    $Exit = $LASTEXITCODE
    $Code = $null
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0 -or -not $Code) { throw "Business pilot installation stopped; review diagnostic." }
    $Ready = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{"X-Teyza-Pilot-Key"=$Code} -MaximumRedirection 0 -TimeoutSec 20
    if ($Ready.businessPilotEnabled -ne $true -or $Ready.whatsappPilotEnabled -ne $true -or $Ready.phoneProvider -ne "twilio" -or $Ready.publicRegistrationEnabled -ne $false) { throw "Public business readiness failed" }
    Start-Process "https://teyza.co.za/business-registration-pilot.html?business=7"
    Set-Clipboard -Value $Code
    Write-Host "PUBLIC BUSINESS DETAILS READINESS: VERIFIED" -ForegroundColor Green
    Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
    Remove-Item $Archive,$PreviousArchive -ErrorAction SilentlyContinue
}
