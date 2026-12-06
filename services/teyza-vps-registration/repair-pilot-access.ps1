param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Dir = "services/teyza-vps-registration"
$Web = "web/app-first/public"
$Remote = "teyza-pilot-repair-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Paths = @(
    "$Dir/repair-pilot-access.py"
    "$Web/business-registration-pilot.html"
    "$Web/js/registration-identity-pilot.mjs"
    "$Web/js/registration-identity-pilot-model.mjs"
)
git archive --format=zip "--output=$Archive" $Commit @Paths
if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
$Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
$Source = git show "${Commit}:$Dir/repair-pilot-access.py"
if ($LASTEXITCODE -ne 0) { throw "Repair script unavailable" }
$Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
scp $Archive "${Server}:$Remote"
if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
# Capture stdout; never print the invitation line.
$Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - '$Remote' --expected-sha256 '$Hash'")
$ExitCode = $LASTEXITCODE
$Code = $null
foreach ($Line in $Result) {
    $Clean = ([string]$Line).Trim()
    if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
    elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
}
if ($ExitCode -ne 0 -or -not $Code) { throw "VPS repair or verification failed" }
$global:TeyzaPilotCode = $Code
try {
    $R = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{ "X-Teyza-Pilot-Key" = $Code } -MaximumRedirection 0 -TimeoutSec 20 -ErrorAction Stop
    if ($R.schema -ne 1 -or $R.enabled -ne $true -or $R.mode -ne "identity_only" -or $R.publicRegistrationEnabled -ne $false) { throw "Unexpected public readiness response" }
    if ([long]$R.expiresAt -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) { throw "Windows clock or invitation expiry mismatch" }
    Write-Host "PUBLIC WEBSITE INVITATION: PASSED" -ForegroundColor Green
    Set-Clipboard -Value $Code
    Write-Host "VALID PRIVATE CODE COPIED TO CLIPBOARD" -ForegroundColor Green
    Start-Process "https://teyza.co.za/business-registration-pilot.html?pilot=2"
}
catch {
    Write-Host "PUBLIC WEBSITE INVITATION: FAILED" -ForegroundColor Red
    Write-Host $_.Exception.Message
    throw "Public access check failed; do not retry the website yet"
}
finally {
    Remove-Variable Code,Result -ErrorAction SilentlyContinue
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
