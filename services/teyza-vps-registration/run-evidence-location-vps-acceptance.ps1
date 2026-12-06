param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-evidence-accept-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Paths = @(
    "services/teyza-vps-registration/run-evidence-location-vps-acceptance.py"
    "services/teyza-vps-registration/011_pilot_evidence_location.sql"
    "services/teyza-vps-registration/evidence-location-vps-acceptance.cjs"
    "services/teyza-vps-registration/pilot-evidence-image.py"
    "services/teyza-vps-registration/pilot-evidence-location.cjs"
    "services/teyza-vps-registration/pilot-evidence-crypto.cjs"
    "services/teyza-vps-registration/directory-claim.cjs"
    "services/teyza-vps-registration/registration-policy.cjs"
    "services/teyza-mobile-v39/business-types.js"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Acceptance packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/run-evidence-location-vps-acceptance.py"
    if ($LASTEXITCODE -ne 0) { throw "Acceptance script unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    ssh -tt $Server "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 - '$Remote' --expected-sha256 '$Hash'"
    if ($LASTEXITCODE -ne 0) { throw "Acceptance stopped; see diagnostic above." }
}
finally {
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
