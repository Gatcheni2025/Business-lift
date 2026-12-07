param([Parameter(Mandatory=$true)][string]$Commit)
$ErrorActionPreference = "Stop"
$Project = "business-lift-3c19c"
$BillingRaw = gcloud billing projects describe $Project --format=json --quiet
if ($LASTEXITCODE -ne 0) { throw "Billing status unavailable." }
$Billing = $BillingRaw | ConvertFrom-Json
if ($Billing.projectId -ne $Project -or $Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled) { throw "Google billing must remain disabled." }
Write-Host "GOOGLE CLOUD BILLING DISABLED: VERIFIED"
$Baseline = "efd05206fd2014358e0a462ef34d5ef1b3935e9a"
$Path = "services/teyza-vps-registration/finance-provider-sync.cjs"
$Server = "ydguvhdz@102.202.44.226"
$Id = "teyza-finance-fix-" + [Guid]::NewGuid().ToString("N")
$Temp = Join-Path $env:TEMP $Id
$Old = Join-Path $Temp "old.zip"
$New = Join-Path $Temp "new.zip"
$Installer = Join-Path $Temp "installer.py"
$Created = $false
try {
    $null = New-Item -ItemType Directory -Path $Temp
    git archive --format=zip "--output=$Old" $Baseline $Path
    if ($LASTEXITCODE -ne 0) { throw "Baseline archive unavailable." }
    git archive --format=zip "--output=$New" $Commit $Path
    if ($LASTEXITCODE -ne 0) { throw "Updated archive unavailable." }
    $Source = git show "${Commit}:services/teyza-vps-registration/patch-finance-reader.py"
    if ($LASTEXITCODE -ne 0) { throw "Finance patch unavailable." }
    [IO.File]::WriteAllText($Installer, ($Source -join "`n") + "`n", (New-Object Text.UTF8Encoding($false)))
    $OldHash = (Get-FileHash $Old -Algorithm SHA256).Hash.ToLowerInvariant()
    $NewHash = (Get-FileHash $New -Algorithm SHA256).Hash.ToLowerInvariant()
    $ScriptHash = (Get-FileHash $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
    ssh $Server "umask 077; mkdir -m 700 -- '$Id'"
    if ($LASTEXITCODE -ne 0) { throw "VPS staging unavailable." }
    $Created = $true
    scp $Old $New $Installer "${Server}:$Id/"
    if ($LASTEXITCODE -ne 0) { throw "Finance patch upload failed." }
    $Bootstrap = "import hashlib,sys; p=sys.argv[1]; b=open(p,'rb').read(250001); assert len(b)<250000 and hashlib.sha256(b).hexdigest()==sys.argv[2]; sys.argv=[p]+sys.argv[3:]; exec(compile(b,p,'exec'),{'__name__':'__main__','__file__':p})"
    $B64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$B64' | base64 -d | sudo /usr/bin/python3 -I - '$Id/installer.py' '$ScriptHash' '$Id/old.zip' '$OldHash' '$Id/new.zip' '$NewHash'"
    if ($LASTEXITCODE -ne 0) { throw "Finance refresh not verified; review the safe diagnostic above." }
} finally {
    if ($Created) {
        ssh $Server "rm -f -- '$Id/old.zip' '$Id/new.zip' '$Id/installer.py'; rmdir -- '$Id'"
        if ($LASTEXITCODE -ne 0) { Write-Warning "Code staging cleanup not completed." }
    }
    Remove-Item -LiteralPath $Temp -Recurse -Force -ErrorAction SilentlyContinue
}
