param([Parameter(Mandatory=$true)][string]$OpsCommit)
$ErrorActionPreference = "Stop"
$Repo = "Gatcheni2025/Business-lift"
$Branch = "feature/teyza-guided-registration-review-20261207"
$Server = "ydguvhdz@102.202.44.226"
$Baseline = "0eaa23edb7338ed69058ef9093dbcabbebd5aab1"
$Release = "2c9c7ff903f2ad1d2a01f638247d2b0f495e2d59"
$RunId = 47896664914
$Path = "services/teyza-vps-registration/admin-public-review-ui.js"
if ($OpsCommit -notmatch '^[a-f0-9]{40}$') { throw "Expected pinned operations commit." }
$Raw = gh api "repos/$Repo/actions/runs/$RunId"
if ($LASTEXITCODE -ne 0) { throw "Validation lookup failed." }
$Run = ($Raw -join " ") | ConvertFrom-Json
if ($Run.head_sha -ne $Release -or $Run.status -ne "completed" -or $Run.conclusion -ne "success") { throw "Approve UI validation has not passed. No deployment attempted." }
Write-Host "GITHUB VALIDATION: PASSED" -ForegroundColor Green
$Raw = gcloud billing projects describe business-lift-3c19c --format=json
if ($LASTEXITCODE -ne 0) { throw "Google billing verification failed." }
$Billing = ($Raw -join " ") | ConvertFrom-Json
if ($Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled -ne $false) { throw "Google billing must remain disabled." }
Write-Host "GOOGLE BILLING: DISABLED" -ForegroundColor Green
git fetch origin $Branch
if ($LASTEXITCODE -ne 0) { throw "Source fetch failed." }
$Name = "teyza-approve-" + [guid]::NewGuid().ToString("N")
$OldName = $Name + "-old.zip"
$NewName = $Name + "-new.zip"
$OldZip = Join-Path $env:TEMP $OldName
$NewZip = Join-Path $env:TEMP $NewName
try {
    git archive --format=zip --output="$OldZip" $Baseline $Path
    if ($LASTEXITCODE -ne 0) { throw "Baseline archive failed." }
    git archive --format=zip --output="$NewZip" $Release $Path
    if ($LASTEXITCODE -ne 0) { throw "Release archive failed." }
    $Python = git show ("${OpsCommit}:tools/vps-deployment/deploy-approve-ui.py")
    if ($LASTEXITCODE -ne 0 -or -not $Python) { throw "Pinned deployment source unavailable." }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Python -join "`n")))
    $RemoteCommand = "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$OldName' '$NewName' && rm -- '$OldName' '$NewName'"
    if ($RemoteCommand.Length -gt 24000) { throw "SSH command exceeds safe Windows length." }
    scp -o StrictHostKeyChecking=yes $OldZip $NewZip "$($Server):"
    if ($LASTEXITCODE -ne 0) { throw "Package transfer failed." }
    ssh -tt -o StrictHostKeyChecking=yes $Server $RemoteCommand
    if ($LASTEXITCODE -ne 0) { throw "Admin UI deployment stopped. Inspect the VPS output." }
    Write-Host "TEYZA ADMIN APPROVE UI DEPLOYMENT COMPLETED" -ForegroundColor Green
} finally {
    Remove-Item $OldZip,$NewZip -Force -ErrorAction SilentlyContinue
}
