param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Source = git show "${Commit}:services/teyza-vps-registration/fix-pilot-csp.py"
if ($LASTEXITCODE -ne 0) { throw "CSP repair script unavailable" }
$Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
$Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 - --apply")
$Exit = $LASTEXITCODE
$Code = $null
try {
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0) { throw "VPS CSP repair stopped. Review the diagnostic." }
    $Url = "https://teyza.co.za/business-registration-pilot.html"
    $Reply = Invoke-WebRequest -Uri ($Url + "?csp=1") -UseBasicParsing -TimeoutSec 20 -ErrorAction Stop
    $Policy = [string]$Reply.Headers["Content-Security-Policy"]
    if ($Policy -match "connect-src\s+'none'" -or $Policy -notmatch "connect-src\s+'self'") {
        throw "Public website is still serving the original security policy"
    }
    Write-Host "PUBLIC BROWSER CSP: VERIFIED" -ForegroundColor Green
    if ($Code) {
        $Ready = Invoke-RestMethod -Uri "https://teyza.co.za/api/registration/v1/identity-pilot/readiness" -Headers @{"X-Teyza-Pilot-Key"=$Code} -MaximumRedirection 0 -TimeoutSec 20 -ErrorAction Stop
        if ($Ready.enabled -ne $true -or $Ready.mode -ne "identity_only" -or $Ready.publicRegistrationEnabled -ne $false) { throw "Public invitation could not be verified" }
        Set-Clipboard -Value $Code
        Write-Host "EXISTING VALID CODE COPIED TO CLIPBOARD" -ForegroundColor Green
        Start-Process ($Url + "?csp=1")
    } else {
        Write-Host "CSP fixed. Existing invitation is unavailable; use the verified invitation script only if a fresh invitation is needed."
    }
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
}
