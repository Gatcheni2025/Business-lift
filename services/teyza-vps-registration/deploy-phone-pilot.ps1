param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-phone-pilot-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Paths = @(
    "services/teyza-vps-registration/deploy-phone-pilot.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/007_pilot_phone_verification.sql"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "services/teyza-vps-registration/pilot-phone-service.cjs"
    "web/app-first/public/business-registration-pilot.html"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-pilot-firebase.mjs"
)
git archive --format=zip "--output=$Archive" $Commit @Paths
if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
$Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
$Source = git show "${Commit}:services/teyza-vps-registration/deploy-phone-pilot.py"
if ($LASTEXITCODE -ne 0) { throw "Installer unavailable" }
$Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
scp $Archive "${Server}:$Remote"
if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
$Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - '$Remote' --expected-sha256 '$Hash' --apply")
$Exit = $LASTEXITCODE
$Code = $null
try {
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0 -or -not $Code) { throw "VPS SMS pilot deployment failed. See the diagnostic above." }
    $Ready = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{"X-Teyza-Pilot-Key"=$Code} -MaximumRedirection 0 -TimeoutSec 20
    if ($Ready.phonePilotEnabled -ne $true -or $Ready.publicRegistrationEnabled -ne $false) { throw "Public SMS readiness failed" }
    Write-Host "PUBLIC SMS PILOT READINESS: VERIFIED" -ForegroundColor Green
    Start-Process "https://teyza.co.za/business-registration-pilot.html?sms=3"
    Set-Clipboard -Value $Code
    Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
