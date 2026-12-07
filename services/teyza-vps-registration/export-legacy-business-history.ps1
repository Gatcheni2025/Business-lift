param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Project = "business-lift-3c19c"
$Billing = (& gcloud billing projects describe $Project "--format=value(billingEnabled)" --quiet | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $Billing -notmatch '^(?i:false)$') {
    throw "Google billing-disabled status could not be confirmed. No source export attempted."
}
$Token = (& gcloud auth print-access-token --quiet | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $Token) { throw "Google read-only credentials unavailable." }
$Folder = Join-Path $env:LOCALAPPDATA ("TeyzaHistory-" + [Guid]::NewGuid().ToString("N"))
$TempScript = Join-Path $env:TEMP ("teyza-legacy-export-" + [Guid]::NewGuid().ToString("N") + ".cjs")
try {
    $null = New-Item -ItemType Directory -Path $Folder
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
    & node $TempScript $Folder
    if ($LASTEXITCODE -ne 0) { throw "Legacy extraction not completed. Source remains untouched." }
} finally {
    $Token = $null
    Remove-Item Env:TEYZA_HISTORY_OAUTH,Env:TEYZA_HISTORY_BILLING_DISABLED -ErrorAction SilentlyContinue
    Remove-Item $TempScript -ErrorAction SilentlyContinue
}
