param([Parameter(Mandatory=$true)][string]$Commit,[Parameter(Mandatory=$true)][string]$HistoryFolder,[switch]$Apply)
$ErrorActionPreference = "Stop"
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

$Project = "business-lift-3c19c"
$RawBilling = (& gcloud billing projects describe $Project --format=json --quiet | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or -not $RawBilling) { throw "Billing status unavailable." }
$Billing = ConvertFrom-Json -InputObject $RawBilling
if ($Billing.projectId -cne $Project -or $Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled) {
    throw "Google Cloud billing must remain disabled."
}
Write-Host "GOOGLE CLOUD BILLING DISABLED: VERIFIED"
$HistoryFolder = [IO.Path]::GetFullPath($HistoryFolder)
$Item = Get-Item -LiteralPath $HistoryFolder
if (-not $Item.PSIsContainer -or $Item.Parent.FullName -ine [IO.Path]::GetFullPath($env:LOCALAPPDATA) -or $Item.Name -notmatch '^TeyzaHistory-[a-f0-9]{32}"ydguvhdz@102.202.44.226"
$Remote = "teyza-recurring-billing-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
$Paths = @(
    "services/teyza-vps-registration/023_listing_billing.sql"
    "services/teyza-vps-registration/listing-billing-worker.cjs"
    "services/teyza-vps-registration/paystack-reconciliation-worker.cjs"
    "services/teyza-vps-registration/install-recurring-billing.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Website packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-publication-and-refunds.py"
    if ($LASTEXITCODE -ne 0) { throw "Website staging installer unavailable" }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Website upload failed" }
    scp $Installer "${Server}:$Remote.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer upload failed" }
    $Mode = if ($Apply) { "apply" } else { "preflight" }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(100001); assert len(b)<100000 and hashlib.sha256(b).hexdigest()==sys.argv[2] and sys.argv[5] in ('preflight','apply'); sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4]]+(['--apply'] if sys.argv[5]=='apply' else []); exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote.py' '$ScriptHash' '$Remote' '$Hash' '$Mode'"
    if ($LASTEXITCODE -ne 0) { throw "Recurring billing installation stopped; review the diagnostic." }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
) {
    throw "Use the original protected history folder."
}
Assert-PrivateHistoryPath -Path $HistoryFolder -Directory $true
foreach ($Name in @("legacy-firestore-checkpoint.json","firestore-checkpoint-manifest.json","legacy-business-history.json","manifest.json")) {
    Assert-PrivateHistoryPath -Path (Join-Path $HistoryFolder $Name) -Directory $false
}
$ReportFolder = Join-Path $env:TEMP ("Teyza-Reconcile-" + [Guid]::NewGuid().ToString("N"))
try {
    $null = New-Item -ItemType Directory -Path $ReportFolder
    foreach ($Name in @("export-legacy-business-history.cjs","reconcile-legacy-history.cjs")) {
        $Source = git show "${Commit}:services/teyza-vps-registration/$Name"
        if ($LASTEXITCODE -ne 0) { throw "Reconciliation code unavailable." }
        [IO.File]::WriteAllText((Join-Path $ReportFolder $Name), ($Source -join "`n"), (New-Object Text.UTF8Encoding($false)))
    }
    & node (Join-Path $ReportFolder "reconcile-legacy-history.cjs") $HistoryFolder
    if ($LASTEXITCODE -ne 0) { throw "Historical reconciliation stopped." }
} finally { Remove-Item -LiteralPath $ReportFolder -Recurse -Force -ErrorAction SilentlyContinue }

$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-recurring-billing-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Installer = Join-Path $env:TEMP ($Remote + ".py")
$Paths = @(
    "services/teyza-vps-registration/023_listing_billing.sql"
    "services/teyza-vps-registration/listing-billing-worker.cjs"
    "services/teyza-vps-registration/paystack-reconciliation-worker.cjs"
    "services/teyza-vps-registration/install-recurring-billing.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
)
try {
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Website packaging failed" }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $Source = git show "${Commit}:services/teyza-vps-registration/install-publication-and-refunds.py"
    if ($LASTEXITCODE -ne 0) { throw "Website staging installer unavailable" }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Website upload failed" }
    scp $Installer "${Server}:$Remote.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer upload failed" }
    $Mode = if ($Apply) { "apply" } else { "preflight" }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(100001); assert len(b)<100000 and hashlib.sha256(b).hexdigest()==sys.argv[2] and sys.argv[5] in ('preflight','apply'); sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4]]+(['--apply'] if sys.argv[5]=='apply' else []); exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote.py' '$ScriptHash' '$Remote' '$Hash' '$Mode'"
    if ($LASTEXITCODE -ne 0) { throw "Recurring billing installation stopped; review the diagnostic." }
} finally { Remove-Item $Archive,$Installer -ErrorAction SilentlyContinue }
