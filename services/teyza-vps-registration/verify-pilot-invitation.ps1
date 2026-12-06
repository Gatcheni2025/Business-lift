param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Source = git show "${Commit}:services/teyza-vps-registration/verify-pilot-invitation.py"
if ($LASTEXITCODE -ne 0) { throw "Invitation verifier unavailable" }
$Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
$Result = @(ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo python3 -")
$Exit = $LASTEXITCODE
$Code = $null
try {
    foreach ($Line in $Result) {
        $Clean = ([string]$Line).Trim()
        if ($Clean -match '^PRIVATE_CODE=([a-f0-9]{64})$') { $Code = $Matches[1] }
        elseif ($Clean -notmatch 'PRIVATE_CODE=') { Write-Host $Clean }
    }
    if ($Exit -ne 0 -or -not $Code) { throw "Server invitation verification failed; see FAILED STEP above." }
    $Now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    Write-Host "WINDOWS CLOCK (UTC milliseconds): $Now"
    $Uri = "https://teyza.co.za/api/registration/v1/identity-pilot/readiness"
    try {
        $Reply = Invoke-WebRequest -UseBasicParsing -Uri $Uri -Headers @{
            "X-Teyza-Pilot-Key" = $Code
            "Accept" = "application/json"
            "Cache-Control" = "no-cache"
        } -MaximumRedirection 0 -TimeoutSec 20 -ErrorAction Stop
        Write-Host "PUBLIC WEBSITE: HTTP $($Reply.StatusCode)"
        $R = $Reply.Content | ConvertFrom-Json
        if ($R.schema -ne 1 -or $R.enabled -ne $true -or $R.mode -ne "identity_only" -or $R.publicRegistrationEnabled -ne $false) {
            throw "Unexpected public readiness response"
        }
        if ([long]$R.expiresAt -le [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {
            throw "Windows clock or invitation expiry mismatch"
        }
        Write-Host "PUBLIC WEBSITE INVITATION: VERIFIED" -ForegroundColor Green
        Start-Process "https://teyza.co.za/business-registration-pilot.html"
        Set-Clipboard -Value $Code
        Write-Host "VALID CODE COPIED TO CLIPBOARD" -ForegroundColor Green
    }
    catch {
        Write-Host "PUBLIC WEBSITE INVITATION: FAILED" -ForegroundColor Red
        if ($_.Exception.Response) {
            Write-Host "HTTP STATUS: $([int]$_.Exception.Response.StatusCode)"
        } else {
            Write-Host $_.Exception.Message
        }
        throw "Do not retry browser sign-in until public access is verified."
    }
}
finally {
    Remove-Variable Code,Result,Matches -ErrorAction SilentlyContinue
}
