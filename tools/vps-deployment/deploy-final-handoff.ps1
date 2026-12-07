param([Parameter(Mandatory=$true)][string]$OpsCommit)
$ErrorActionPreference = "Stop"
$Repo = "Gatcheni2025/Business-lift"
$Server = "ydguvhdz@102.202.44.226"
$Branch = "feature/teyza-guided-registration-review-20261207"
$Release = "0eaa23edb7338ed69058ef9093dbcabbebd5aab1"
$Baseline = "de77d66edd45a856a6cd6c874f0f88807bf8ffcd"
$Earlier = "57f71ef7d9b7e4847820cef4f37f8f6c3187ccd0"
$RunId = 47891041510
if ($OpsCommit -notmatch '^[a-f0-9]{40}$') { throw "Expected pinned operations commit." }
$Raw = gh api "repos/$Repo/actions/runs/$RunId"
if ($LASTEXITCODE -ne 0) { throw "Validation lookup failed." }
$Run = ($Raw -join " ") | ConvertFrom-Json
if ($Run.head_sha -ne $Release -or $Run.status -ne "completed" -or $Run.conclusion -ne "success") { throw "Final registration and app handoff validation has not passed." }
Write-Host "GITHUB VALIDATION: PASSED" -ForegroundColor Green
$Raw = gcloud billing projects describe business-lift-3c19c --format=json
if ($LASTEXITCODE -ne 0) { throw "Google billing verification failed." }
$Billing = ($Raw -join " ") | ConvertFrom-Json
if ($Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled -ne $false) { throw "Google billing must remain disabled." }
Write-Host "GOOGLE BILLING: DISABLED" -ForegroundColor Green
git fetch origin $Branch
if ($LASTEXITCODE -ne 0) { throw "GitHub source fetch failed." }
$Name = "teyza-final-handoff-" + [guid]::NewGuid().ToString("N")
$EarlierName = $Name + "-earlier.zip"
$EarlierZip = Join-Path $env:TEMP $EarlierName
$OldName = $Name + "-old.zip"
$NewName = $Name + "-new.zip"
$OldZip = Join-Path $env:TEMP $OldName
$NewZip = Join-Path $env:TEMP $NewName
$EarlierPaths = @(
    "services/teyza-vps-registration/registration-policy.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js",
    "web/app-first/public/business-registration-real.css",
    "web/app-first/public/js/registration-real-evidence.mjs",
    "web/app-first/public/js/registration-public-identity.mjs"
)
$OldPaths = @(
    "services/teyza-vps-registration/014_real_evidence_review.sql",
    "services/teyza-vps-registration/018_public_evidence_integration.sql",
    "services/teyza-vps-registration/019_public_membership_selection.sql",
    "services/teyza-vps-registration/021_public_final_approval.sql",
    "services/teyza-vps-registration/028_saved_address_review.sql",
    "services/teyza-vps-registration/029_welcome_listing_voucher.sql",
    "services/teyza-vps-registration/030_teyza_service_selection.sql",
    "services/teyza-vps-registration/registration-policy.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js",
    "services/teyza-vps-registration/public-evidence-gateway.cjs",
    "web/app-first/public/business-registration-public.html",
    "web/app-first/public/business-registration-real.css",
    "web/app-first/public/js/registration-form-model.mjs",
    "web/app-first/public/js/registration-public-evidence.mjs",
    "web/app-first/public/js/registration-public-identity.mjs",
    "web/app-first/public/js/registration-real-entry.mjs",
    "web/app-first/public/js/registration-real-evidence.mjs"
)
$NewPaths = @(
    "services/teyza-vps-registration/registration-policy.cjs",
    "services/teyza-vps-registration/admin-public-review-ui.js",
    "services/teyza-vps-registration/public-evidence-gateway.cjs",
    "web/app-first/public/business-registration-public.html",
    "web/app-first/public/business-registration-real.css",
    "web/app-first/public/js/registration-form-model.mjs",
    "web/app-first/public/js/registration-public-evidence.mjs",
    "web/app-first/public/js/registration-public-identity.mjs",
    "web/app-first/public/js/registration-real-entry.mjs",
    "web/app-first/public/js/registration-real-evidence.mjs",
    "services/teyza-vps-registration/030_teyza_service_selection.sql",
    "services/teyza-vps-registration/031_final_registration_workflow.sql",
    "services/teyza-vps-registration/032_registration_decision_delivery.sql",
    "services/teyza-vps-registration/registration-decision-worker.cjs",
    "services/teyza-vps-registration/teyza-registration-notifier.service",
    "services/teyza-vps-registration/teyza-registration-notifier.timer",
    "services/teyza-vps-registration/REGISTRATION-DECISION-DELIVERY.md"
)
try {
    git archive --format=zip --output="$EarlierZip" $Earlier @EarlierPaths
    if ($LASTEXITCODE -ne 0) { throw "Earlier baseline archive failed." }
    git archive --format=zip --output="$OldZip" $Baseline @OldPaths
    if ($LASTEXITCODE -ne 0) { throw "Baseline archive failed." }
    git archive --format=zip --output="$NewZip" $Release @NewPaths
    if ($LASTEXITCODE -ne 0) { throw "Release archive failed." }
    $Python = git show ("{0}:tools/vps-deployment/deploy-final-handoff.py" -f $OpsCommit)
    if ($LASTEXITCODE -ne 0 -or -not $Python) { throw "Pinned deployment script unavailable." }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Python -join "`n")))
    scp -o StrictHostKeyChecking=yes $EarlierZip $OldZip $NewZip "$($Server):"
    if ($LASTEXITCODE -ne 0) { throw "VPS package transfer failed." }
    ssh -tt -o StrictHostKeyChecking=yes $Server "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$EarlierName' '$OldName' '$NewName' && rm -- '$EarlierName' '$OldName' '$NewName'"
    if ($LASTEXITCODE -ne 0) { throw "Deployment stopped. Inspect the VPS result before retrying." }
    Write-Host "TEYZA FINAL REGISTRATION AND APP HANDOFF DEPLOYMENT COMPLETED" -ForegroundColor Green
} finally {
    Remove-Item $EarlierZip,$OldZip,$NewZip -Force -ErrorAction SilentlyContinue
}
