# Windows syntax and mocked end-to-end transport of code only.
$ErrorActionPreference = "Stop"
$Wrapper = Join-Path $PSScriptRoot "install-recurring-billing.ps1"
$Tokens = $null
$Errors = $null
$null = [System.Management.Automation.Language.Parser]::ParseFile($Wrapper, [ref]$Tokens, [ref]$Errors)
if ($Errors.Count -ne 0) { throw "Combined wrapper contains syntax errors" }
$OriginalLocal = $env:LOCALAPPDATA
$OriginalTemp = $env:TEMP
$Root = Join-Path $OriginalTemp ("TeyzaBillingTest-" + [Guid]::NewGuid().ToString("N"))
$Folder = Join-Path $Root ("TeyzaHistory-" + [Guid]::NewGuid().ToString("N"))
$UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
function gcloud {
    $global:LASTEXITCODE = 0
    if ($args[0] -ne "billing" -or $args[1] -ne "projects" -or $args[2] -ne "describe") { throw "Unexpected cloud operation" }
    '{"projectId":"business-lift-3c19c","billingEnabled":false}'
}
function git {
    $global:LASTEXITCODE = 0
    $Base = "services/teyza-vps-registration/"
    if ($args[0] -eq "archive") {
        $Expected = @("023_listing_billing.sql","listing-billing-worker.cjs","paystack-reconciliation-worker.cjs","install-publication-and-refunds.py","fix-pilot-csp.py") | ForEach-Object { $Base + $_ }
        $Actual = @($args | Where-Object { $_ -like "$Base*" })
        if (($Actual -join "|") -cne ($Expected -join "|")) { throw "Unexpected archive contents" }
        $Output = @($args | Where-Object { $_ -like "--output=*" })[0].Substring(9)
        [IO.File]::WriteAllText($Output, "code-only archive fixture")
    } elseif ($args[0] -eq "show") {
        $Name = ($args[1] -split ":",2)[1]
        if ($Name -notin @(($Base+"export-legacy-business-history.cjs"),($Base+"reconcile-legacy-history.cjs"),($Base+"install-recurring-billing.py"))) { throw "Unexpected installer source" }
        if ($Name -eq $Base+"install-recurring-billing.py") {
            [IO.File]::WriteAllText((Join-Path $env:LOCALAPPDATA "installer-marker"),"correct")
        }
        "# synthetic source"
    } else { throw "Unexpected Git operation" }
}
function node {
    $global:LASTEXITCODE = 0
    if ($args.Count -ne 2) { throw "Unexpected history argument count: $($args.Count)" }
    $Expected = @(Get-ChildItem -LiteralPath $env:LOCALAPPDATA -Directory -Filter "TeyzaHistory-*")
    if ($Expected.Count -ne 1 -or
        (Resolve-Path -LiteralPath $args[1]).ProviderPath -ine (Resolve-Path -LiteralPath $Expected[0].FullName).ProviderPath -or
        [IO.Path]::GetFileName($args[0]) -cne "reconcile-legacy-history.cjs") {
        throw "Unexpected history input path"
    }
    [IO.File]::WriteAllText((Join-Path $env:LOCALAPPDATA "report-marker"),"correct")
}
function scp {
    $global:LASTEXITCODE = 0
    if ($args.Count -ne 2 -or [IO.Path]::GetFileName($args[0]) -notlike "teyza-recurring-billing-*" -or (Resolve-Path -LiteralPath ([IO.Path]::GetDirectoryName($args[0]))).ProviderPath -ine (Resolve-Path -LiteralPath $env:TEMP).ProviderPath) { throw "Unexpected file upload" }
    [IO.File]::AppendAllText((Join-Path $env:LOCALAPPDATA "uploads"),"code"+[Environment]::NewLine)
}
function ssh {
    $global:LASTEXITCODE = 0
    if ($args.Count -ne 3 -or $args[2] -notlike "*'apply'*") { throw "Unexpected SSH invocation" }
    [IO.File]::WriteAllText((Join-Path $env:LOCALAPPDATA "ssh-marker"),"correct")
}
function Set-Acl { throw "Must not change historical ACL" }
try {
    $null=New-Item -ItemType Directory -Path $Folder -Force
    $env:LOCALAPPDATA=$Root
    & icacls.exe $Folder /inheritance:r /grant:r "*$($UserSid):(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Fixture ACL setup failed" }
    foreach ($Name in @("legacy-firestore-checkpoint.json","firestore-checkpoint-manifest.json","legacy-business-history.json","manifest.json")) {
        [IO.File]::WriteAllText((Join-Path $Folder $Name),"{}")
    }
    & $Wrapper -Commit ("a"*40) -HistoryFolder $Folder -Apply
    foreach ($Marker in @("report-marker","installer-marker","ssh-marker")) {
        if (-not (Test-Path -LiteralPath (Join-Path $Root $Marker))) { throw "Missing expected operation marker" }
    }
    if (@(Get-Content -LiteralPath (Join-Path $Root "uploads")).Count -ne 2) { throw "Unexpected upload count" }
    Write-Host "COMBINED WINDOWS WRAPPER: PASSED; PRIVATE HISTORY STAYS LOCAL; EXACT RELEASE PACKAGE"
} finally {
    $env:LOCALAPPDATA=$OriginalLocal
    $env:TEMP=$OriginalTemp
    Remove-Item -LiteralPath $Root -Recurse -Force -ErrorAction SilentlyContinue
}
