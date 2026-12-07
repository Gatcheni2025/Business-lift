param([Parameter(Mandatory=$true)][string]$Commit,[Parameter(Mandatory=$true)][string]$HistoryFolder)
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
if (-not $Item.PSIsContainer -or $Item.Parent.FullName -ine [IO.Path]::GetFullPath($env:LOCALAPPDATA) -or $Item.Name -notmatch '^TeyzaHistory-[a-f0-9]{32}$') {
    throw "Use the original protected history folder."
}
Assert-PrivateHistoryPath -Path $HistoryFolder -Directory $true
foreach ($Name in @("legacy-firestore-checkpoint.json","firestore-checkpoint-manifest.json","legacy-business-history.json","manifest.json")) {
    Assert-PrivateHistoryPath -Path (Join-Path $HistoryFolder $Name) -Directory $false
}

$Server = "ydguvhdz@102.202.44.226"
$Id = [Guid]::NewGuid().ToString("N")
$Remote = "teyza-finance-" + $Id
$Temp = Join-Path $env:TEMP $Remote
$Registry = Join-Path $HistoryFolder ($Remote + ".json")
$Archive = Join-Path $Temp "release.zip"
$Installer = Join-Path $Temp "installer.py"
$Paths = @(
    "services/teyza-vps-registration/024_history_finance.sql"
    "services/teyza-vps-registration/finance-provider-sync.cjs"
    "services/teyza-vps-registration/public-review-runtime.cjs"
    "services/teyza-vps-registration/public-review-transport.cjs"
    "services/teyza-vps-registration/public-payment-runtime.cjs"
    "services/teyza-vps-registration/patch-admin-finance.py"
    "services/teyza-vps-registration/admin-finance-ui.js"
    "services/teyza-vps-registration/admin-finance-panel.html"
    "services/teyza-vps-registration/install-registration-live-services.py"
    "services/teyza-vps-registration/install-publication-and-refunds.py"
    "services/teyza-vps-registration/deploy-admin-verification.py"
    "services/teyza-vps-registration/fix-pilot-csp.py"
)
$RemoteCreated = $false
try {
    $null = New-Item -ItemType Directory -Path $Temp
    foreach ($Name in @("export-legacy-business-history.cjs","reconcile-legacy-history.cjs","prepare-history-registry.cjs")) {
        $Source = git show "${Commit}:services/teyza-vps-registration/$Name"
        if ($LASTEXITCODE -ne 0) { throw "Registry code unavailable." }
        [IO.File]::WriteAllText((Join-Path $Temp $Name), ($Source -join "`n"), (New-Object Text.UTF8Encoding($false)))
    }
    & node (Join-Path $Temp "prepare-history-registry.cjs") $HistoryFolder $Registry
    if ($LASTEXITCODE -ne 0) { throw "Registry preparation failed." }
    Assert-PrivateHistoryPath -Path $Registry -Directory $false
    git archive --format=zip "--output=$Archive" $Commit @Paths
    if ($LASTEXITCODE -ne 0) { throw "Release packaging failed." }
    $Source = git show "${Commit}:services/teyza-vps-registration/install-history-finance.py"
    if ($LASTEXITCODE -ne 0) { throw "Installer unavailable." }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    $RegistryHash = (Get-FileHash $Registry -Algorithm SHA256).Hash.ToLowerInvariant()
    # Only the minimized review projection is transferred, inside a private
    # SSH directory. Do not upload the source snapshot or merchant secret.
    ssh $Server "umask 077; mkdir -m 700 -- '$Remote'"
    if ($LASTEXITCODE -ne 0) { throw "Protected VPS staging directory unavailable." }
    $RemoteCreated = $true
    scp $Archive $Installer "${Server}:$Remote/"
    if ($LASTEXITCODE -ne 0) { throw "Code upload failed." }
    scp $Registry "${Server}:$Remote/registry.json"
    if ($LASTEXITCODE -ne 0) { throw "Private registry upload failed." }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(250001); assert len(b)<250000 and hashlib.sha256(b).hexdigest()==sys.argv[2]; sys.argv=[p,sys.argv[3],'--sha256',sys.argv[4],'--registry',sys.argv[5],'--registry-sha256',sys.argv[6]]; exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$B64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote/installer.py' '$ScriptHash' '$Remote/release.zip' '$Hash' '$Remote/registry.json' '$RegistryHash'"
    if ($LASTEXITCODE -ne 0) { throw "History and finance installation stopped; review VPS diagnostic." }
} finally {
    if ($RemoteCreated) {
        ssh $Server "rm -f -- '$Remote/registry.json' '$Remote/release.zip' '$Remote/installer.py'; rmdir -- '$Remote'"
        if ($LASTEXITCODE -ne 0) { Write-Warning "Private staging cleanup did not complete; remove directory $Remote on the VPS." }
    }
    Remove-Item -LiteralPath $Registry -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $Temp -Recurse -Force -ErrorAction SilentlyContinue
}
