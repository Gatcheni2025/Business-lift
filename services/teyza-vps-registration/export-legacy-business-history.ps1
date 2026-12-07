param([Parameter(Mandatory=$true)][string]$Commit, [string]$Account = "", [string]$ResumeFolder = "")
$AccountArgs = @()
if ($Account) { $AccountArgs = @("--account=$Account") }
$ErrorActionPreference = "Stop"
$Project = "business-lift-3c19c"

function Assert-PrivateHistoryPath {
    param([string]$Path, [bool]$Directory)
    $Item = Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ($Item.PSIsContainer -ne $Directory -or
        $Item.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        throw "Checkpoint contains an unexpected file type or reparse point."
    }
    # Inspect the existing discretionary ACL, never reapply it on resume.
    # Windows may require SeSecurityPrivilege when Set-Acl re-applies a
    # descriptor read from an existing directory. No such privilege is needed.
    $Acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
    $Sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $Trusted = @($Sid, "S-1-5-18", "S-1-5-32-544")
    if ($Directory -and -not $Acl.AreAccessRulesProtected) {
        throw "Checkpoint directory is not protected from inherited permissions."
    }
    if ($Trusted -notcontains $Acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) {
        throw "Checkpoint owner is not trusted."
    }
    $Rules = @($Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
    $Full = [Security.AccessControl.FileSystemRights]::FullControl
    $Allow = [Security.AccessControl.AccessControlType]::Allow
    $UserFull = $false
    foreach ($Rule in $Rules) {
        if ($Rule.AccessControlType -eq $Allow) {
            if ($Trusted -notcontains $Rule.IdentityReference.Value) {
                throw "Checkpoint has an access grant to an unexpected principal."
            }
            if ($Rule.IdentityReference.Value -eq $Sid -and
                ($Rule.FileSystemRights -band $Full) -eq $Full -and
                -not $Rule.PropagationFlags.HasFlag([Security.AccessControl.PropagationFlags]::InheritOnly)) {
                $UserFull = $true
            }
        }
    }
    if (-not $UserFull) {
        throw "Checkpoint does not grant the current Windows user full control."
    }
}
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
    if ($ResumeFolder) {
        Assert-PrivateHistoryPath -Path $Folder -Directory $true
        foreach ($Name in @("legacy-firestore-checkpoint.json", "firestore-checkpoint-manifest.json")) {
            Assert-PrivateHistoryPath -Path (Join-Path $Folder $Name) -Directory $false
        }
        Write-Host "PRIVATE CHECKPOINT PERMISSIONS: VERIFIED; UNCHANGED" -ForegroundColor Green
    } else {
        $null = New-Item -ItemType Directory -Path $Folder
        $Acl = Get-Acl -LiteralPath $Folder
        $Acl.SetAccessRuleProtection($true, $false)
        $UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $Rule = New-Object Security.AccessControl.FileSystemAccessRule($UserSid, "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow")
        $Acl.SetAccessRule($Rule)
        Set-Acl -LiteralPath $Folder -AclObject $Acl
        Assert-PrivateHistoryPath -Path $Folder -Directory $true
    }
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
