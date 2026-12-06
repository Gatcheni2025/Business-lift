param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-twilio-pilot-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Paths = @(
    "services/teyza-vps-registration/deploy-twilio-pilot.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
    "services/teyza-vps-registration/008_twilio_phone_verification.sql"
    "services/teyza-vps-registration/identity-pilot-gateway.cjs"
    "services/teyza-vps-registration/twilio-phone-service.cjs"
    "web/app-first/public/business-registration-pilot.html"
    "web/app-first/public/js/registration-identity-pilot.mjs"
    "web/app-first/public/js/registration-identity-pilot-model.mjs"
    "web/app-first/public/js/registration-pilot-firebase.mjs"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/deploy-twilio-pilot.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    # Interactive SSH: four hidden credential prompts must remain visible.
    ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - '$Remote' --expected-sha256 '$Hash' --apply"
    if ($LASTEXITCODE -ne 0) { throw "Twilio deployment stopped; see the diagnostic above." }
    # Capture the invitation privately after the installation, never print it.
    $Output = @(ssh -tt $Server "sudo cat /opt/teyza-registration-pilot/pilot-code.once")
    if ($LASTEXITCODE -ne 0) { throw "Private invitation retrieval failed" }
    $Codes = @($Output | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ -match '^[a-f0-9]{64}$' })
    if ($Codes.Count -ne 1) { throw "Private invitation unavailable" }
    $Code = $Codes[0]
    $Ready = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{"X-Teyza-Pilot-Key"=$Code} -MaximumRedirection 0 -TimeoutSec 20
    if ($Ready.phoneProvider -ne "twilio" -or $Ready.phonePilotEnabled -ne $true -or $Ready.publicRegistrationEnabled -ne $false) { throw "Public Twilio readiness not verified" }
    Write-Host "PUBLIC TWILIO READINESS: VERIFIED" -ForegroundColor Green
    Start-Process "https://teyza.co.za/business-registration-pilot.html?sms=4"
    Set-Clipboard -Value $Code
    Write-Host "PRIVATE INVITATION COPIED TO CLIPBOARD" -ForegroundColor Green
}
finally {
    Remove-Variable Code,Codes,Output -ErrorAction SilentlyContinue
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
