param([Parameter(Mandatory=$true)][string]$OpsCommit)
$ErrorActionPreference = "Stop"
$Repo = "Gatcheni2025/Business-lift"
$Server = "ydguvhdz@102.202.44.226"
$Branch = "feature/teyza-guided-registration-review-20261207"
$Release = "21a605c90cf7772bb65bfdff8e3fcd09d26a7e28"
$Baseline = "8e62b42874b782e5f6a03cc28686d018e18f3cbb"
$RunId = 47870614808
if ($OpsCommit -notmatch '^[a-f0-9]{40}$') { throw "Expected pinned operations commit." }
$Raw = gh api "repos/$Repo/actions/runs/$RunId"
if ($LASTEXITCODE -ne 0) { throw "Validation lookup failed." }
$Run = ($Raw -join " ") | ConvertFrom-Json
if ($Run.head_sha -ne $Release -or $Run.status -ne "completed" -or $Run.conclusion -ne "success") { throw "Admin location validation has not passed." }
Write-Host "GITHUB VALIDATION: PASSED" -ForegroundColor Green
$Raw = gcloud billing projects describe business-lift-3c19c --format=json
if ($LASTEXITCODE -ne 0) { throw "Google billing verification failed." }
$Billing = ($Raw -join " ") | ConvertFrom-Json
if ($Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled -ne $false) { throw "Google billing must remain disabled." }
Write-Host "GOOGLE BILLING: DISABLED" -ForegroundColor Green
git fetch origin $Branch
if ($LASTEXITCODE -ne 0) { throw "GitHub source fetch failed." }
$Name = "teyza-admin-location-" + [guid]::NewGuid().ToString("N")
$OldName = $Name + "-old.zip"
$NewName = $Name + "-new.zip"
$OldZip = Join-Path $env:TEMP $OldName
$NewZip = Join-Path $env:TEMP $NewName
$Paths = @(
    "services/teyza-vps-registration/real-evidence-admin.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js"
)
$Migrations = @(
    "services/teyza-vps-registration/026_manual_location_review.sql",
    "services/teyza-vps-registration/027_admin_location_assistance.sql"
)
try {
    git archive --format=zip --output="$OldZip" $Baseline @Paths
    if ($LASTEXITCODE -ne 0) { throw "Baseline archive failed." }
    git archive --format=zip --output="$NewZip" $Release @Paths @Migrations
    if ($LASTEXITCODE -ne 0) { throw "Release archive failed." }
    $Python = git show ("{0}:tools/vps-deployment/deploy-admin-location.py" -f $OpsCommit)
    if ($LASTEXITCODE -ne 0 -or -not $Python) { throw "Pinned deployment script unavailable." }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Python -join "`n")))
    scp -o StrictHostKeyChecking=yes $OldZip $NewZip "$($Server):"
    if ($LASTEXITCODE -ne 0) { throw "VPS package transfer failed." }
    ssh -tt -o StrictHostKeyChecking=yes $Server "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$OldName' '$NewName' && rm -- '$OldName' '$NewName'"
    if ($LASTEXITCODE -ne 0) { throw "Deployment stopped. Inspect the VPS result before retrying." }
    Write-Host "ADMIN LOCATION DEPLOYMENT COMPLETED" -ForegroundColor Green
} finally {
    Remove-Item $OldZip,$NewZip -Force -ErrorAction SilentlyContinue
}
