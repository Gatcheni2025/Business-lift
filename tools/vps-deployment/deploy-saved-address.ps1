param([Parameter(Mandatory=$true)][string]$OpsCommit)
$ErrorActionPreference = "Stop"
$Repo = "Gatcheni2025/Business-lift"
$Server = "ydguvhdz@102.202.44.226"
$Branch = "feature/teyza-guided-registration-review-20261207"
$Release = "efcd320f30c07511c54126e2025744619b568cfb"
$Baseline = "21a605c90cf7772bb65bfdff8e3fcd09d26a7e28"
$RunId = 47873264659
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
$Name = "teyza-saved-address-" + [guid]::NewGuid().ToString("N")
$OldName = $Name + "-old.zip"
$NewName = $Name + "-new.zip"
$OldZip = Join-Path $env:TEMP $OldName
$NewZip = Join-Path $env:TEMP $NewName
$OldPaths = @(
    "services/teyza-vps-registration/real-evidence-admin.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js",
    "services/teyza-vps-registration/public-final-review.cjs",
    "services/teyza-vps-registration/registration-policy.cjs",
    "web/app-first/public/js/registration-real-evidence.mjs",
    "services/teyza-vps-registration/026_manual_location_review.sql",
    "services/teyza-vps-registration/027_admin_location_assistance.sql",
    "services/teyza-vps-registration/021_public_final_approval.sql",
    "services/teyza-vps-registration/023_listing_billing.sql"
)
$NewPaths = @(
    "services/teyza-vps-registration/real-evidence-admin.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js",
    "services/teyza-vps-registration/public-final-review.cjs",
    "services/teyza-vps-registration/registration-policy.cjs",
    "web/app-first/public/js/registration-real-evidence.mjs",
    "services/teyza-vps-registration/028_saved_address_review.sql"
)
try {
    git archive --format=zip --output="$OldZip" $Baseline @OldPaths
    if ($LASTEXITCODE -ne 0) { throw "Baseline archive failed." }
    git archive --format=zip --output="$NewZip" $Release @NewPaths
    if ($LASTEXITCODE -ne 0) { throw "Release archive failed." }
    $Python = git show ("{0}:tools/vps-deployment/deploy-saved-address.py" -f $OpsCommit)
    if ($LASTEXITCODE -ne 0 -or -not $Python) { throw "Pinned deployment script unavailable." }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Python -join "`n")))
    scp -o StrictHostKeyChecking=yes $OldZip $NewZip "$($Server):"
    if ($LASTEXITCODE -ne 0) { throw "VPS package transfer failed." }
    ssh -tt -o StrictHostKeyChecking=yes $Server "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$OldName' '$NewName' && rm -- '$OldName' '$NewName'"
    if ($LASTEXITCODE -ne 0) { throw "Deployment stopped. Inspect the VPS result before retrying." }
    Write-Host "SAVED ADDRESS DEPLOYMENT COMPLETED" -ForegroundColor Green
} finally {
    Remove-Item $OldZip,$NewZip -Force -ErrorAction SilentlyContinue
}
