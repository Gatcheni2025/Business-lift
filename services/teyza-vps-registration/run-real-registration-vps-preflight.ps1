param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-real-preflight-" + (Get-Date -Format "yyyyMMddHHmmss") + ".zip"
$Archive = Join-Path $env:TEMP $Remote
try {
    git archive --format=zip "--output=$Archive" $Commit "services/teyza-vps-registration/014_real_evidence_review.sql" "services/teyza-vps-registration/pilot-evidence-image.py"
    if ($LASTEXITCODE -ne 0) { throw "Packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/real-registration-vps-preflight.py"
    if ($LASTEXITCODE -ne 0) { throw "Preflight unavailable" }
    $Encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($Source -join "`n") + "`n"))
    $Command = "printf '%s' '$Encoded' | base64 -d | sudo /usr/bin/python3 -I - '$Remote' --sha256 '$Hash'"
    if ($Command.Length -gt 8000) { throw "SSH preflight command too long" }
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
    ssh -tt $Server $Command
    if ($LASTEXITCODE -ne 0) { throw "Preflight stopped; see diagnostic above." }
} finally { Remove-Item $Archive -ErrorAction SilentlyContinue }
