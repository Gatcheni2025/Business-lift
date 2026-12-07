param([Parameter(Mandatory=$true)][string]$Commit, [string]$Account = "", [string]$ResumeFolder = "")
$AccountArgs = @()
if ($Account) { $AccountArgs = @("--account=$Account") }
$ErrorActionPreference = "Stop"
$Project = "business-lift-3c19c"
# Use the typed project billing response, not CLI scalar formatting.
$RawBilling = (& gcloud billing projects describe $Project "--format=json" --quiet @AccountArgs | Out-String).Trim()
$BillingExit = $LASTEXITCODE
if ($BillingExit -ne 0 -or -not $RawBilling) {
    throw "BILLING STATUS UNAVAILABLE (gcloud exit $BillingExit). No source export attempted."
}
try { $Billing = ConvertFrom-Json -InputObject $RawBilling -ErrorAction Stop }
catch { throw "BILLING STATUS INVALID JSON. No source export attempted." }
if ($Billing.projectId -cne $Project -or $Billing.name -cne "projects/$Project/billingInfo") {
    throw "BILLING STATUS PROJECT MISMATCH. No source export attempted."
}
if ($Billing.billingEnabled -isnot [bool]) {
    throw "BILLING STATUS MISSING OR NOT BOOLEAN. No source export attempted."
}
Write-Host "Project: $Project"
Write-Host "Google Cloud billing enabled: $($Billing.billingEnabled)"
if ($Billing.billingEnabled) {
    throw "GOOGLE BILLING IS ENABLED. No source export attempted; no billing settings changed."
}
Write-Host "Google Cloud billing disabled: VERIFIED" -ForegroundColor Green
$Token = (& gcloud auth print-access-token --quiet @AccountArgs | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $Token) { throw "Google read-only credentials unavailable." }
$ResumeArgs = @()
if ($ResumeFolder) {
    $Folder = [IO.Path]::GetFullPath($ResumeFolder)
    $Item = Get-Item -LiteralPath $Folder -ErrorAction Stop
    if (-not $Item.PSIsContainer -or $Item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint) -or
        $Item.Parent.FullName -ine [IO.Path]::GetFullPath($env:LOCALAPPDATA) -or
        $Item.Name -notmatch '^TeyzaHistory-[a-f0-9]{32}$') {
        throw "Resume requires the original protected local checkpoint directory."
    }
    $ResumeArgs = @("--resume")
} else {
    $Folder = Join-Path $env:LOCALAPPDATA ("TeyzaHistory-" + [Guid]::NewGuid().ToString("N"))
}
$TempScript = Join-Path $env:TEMP ("teyza-legacy-export-" + [Guid]::NewGuid().ToString("N") + ".cjs")
try {
    if (-not $ResumeFolder) { $null = New-Item -ItemType Directory -Path $Folder }
    $Acl = Get-Acl -LiteralPath $Folder
    $Acl.SetAccessRuleProtection($true, $false)
    $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $Rule = New-Object Security.AccessControl.FileSystemAccessRule($UserSid, "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")
    $Acl.SetAccessRule($Rule)
    Set-Acl -LiteralPath $Folder -AclObject $Acl
    $Script = git show "${Commit}:services/teyza-vps-registration/export-legacy-business-history.cjs"
    if ($LASTEXITCODE -ne 0) { throw "Legacy export source unavailable." }
    [IO.File]::WriteAllText($TempScript, ($Script -join "`n"), (New-Object Text.UTF8Encoding($false)))
    $env:TEYZA_HISTORY_OAUTH = $Token
    $env:TEYZA_HISTORY_BILLING_DISABLED = "verified"
    & node $TempScript $Folder @ResumeArgs
    if ($LASTEXITCODE -ne 0) { throw "Full identity export not completed. Any saved Firestore checkpoint remains private. Source remains untouched." }
} finally {
    $Token = $null
    Remove-Item Env:TEYZA_HISTORY_OAUTH,Env:TEYZA_HISTORY_BILLING_DISABLED -ErrorAction SilentlyContinue
    Remove-Item $TempScript -ErrorAction SilentlyContinue
}
