param(
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{40}$')][string]$Commit,
    [Parameter(Mandatory=$true)][long]$RunId,
    [switch]$ValidatePackageOnly
)
$ErrorActionPreference = "Stop"
$Project = "business-lift-3c19c"
$Repo = "Gatcheni2025/Business-lift"
$Server = "ydguvhdz@102.202.44.226"
$Remote = "teyza-combined-" + ([Guid]::NewGuid().ToString("N")) + ".zip"
$Archive = Join-Path $env:TEMP $Remote
$Manifest = "services/teyza-vps-registration/combined-production-files.json"
try {
    if (-not $ValidatePackageOnly) {
    $Run = Invoke-RestMethod "https://api.github.com/repos/$Repo/actions/runs/$RunId"
    if ($Run.head_sha -ne $Commit -or $Run.status -ne "completed" -or $Run.conclusion -ne "success") {
        throw "Exact combined release validation has not passed."
    }
    $Raw = gcloud billing projects describe $Project --format=json
    if ($LASTEXITCODE -ne 0) { throw "Google billing verification failed." }
    $Billing = ($Raw -join "`n") | ConvertFrom-Json
    if ($Billing.billingEnabled -isnot [bool] -or $Billing.billingEnabled -ne $false) {
        throw "Google Cloud billing must remain disabled."
    }
    Write-Host "GOOGLE CLOUD BILLING DISABLED: VERIFIED"
    }
    $Raw = git show "${Commit}:$Manifest"
    if ($LASTEXITCODE -ne 0) { throw "Combined source manifest unavailable." }
    # Windows PowerShell 5.1 emits a JSON array as a single pipeline
    # object. Assign first, then explicitly enumerate it as path strings.
    $Parsed = ConvertFrom-Json -InputObject ($Raw -join "`n")
    $ManifestPaths = New-Object 'System.Collections.Generic.List[string]'
    foreach ($Entry in $Parsed) {
        if ($Entry -isnot [string] -or
            $Entry -cnotmatch '^(services/teyza-vps-registration/|services/teyza-mobile-v39/|web/app-first/public/)[A-Za-z0-9_./-]+
    if ($LASTEXITCODE -ne 0) { throw "Combined release archive failed." }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $Zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        [string[]]$Actual = @($Zip.Entries | Where-Object { -not $_.FullName.EndsWith('/') } | ForEach-Object { $_.FullName })
        if ($Actual.Count -ne $Paths.Count -or
            @(Compare-Object -ReferenceObject $Paths -DifferenceObject $Actual -CaseSensitive).Count -ne 0) {
            throw "Windows archive contents do not match the manifest."
        }
    } finally { $Zip.Dispose() }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "COMBINED RELEASE ARCHIVE SHA256: $Hash"
    if ($ValidatePackageOnly) {
        Write-Host "WINDOWS RELEASE ARCHIVE VERIFIED; NO NETWORK OR PRODUCTION OPERATIONS"
        return
    }
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Combined release upload failed." }
    $Bootstrap = "import hashlib,io,sys,zipfile; p=sys.argv[1]; b=open(p,'rb').read(4000001); assert len(b)<=4000000 and hashlib.sha256(b).hexdigest()==sys.argv[2]; z=zipfile.ZipFile(io.BytesIO(b)); name='services/teyza-vps-registration/stage-combined-production.py'; assert z.getinfo(name).file_size<100000; s=z.read(name); sys.argv=[name,p,'--sha256',sys.argv[2],'--commit',sys.argv[3]]; exec(compile(s,name,'exec'),{'__name__':'__main__','__file__':name})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote' '$Hash' '$Commit'"
    if ($LASTEXITCODE -ne 0) { throw "Combined production staging stopped. Review the diagnostic." }
} finally {
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
 -or
            $Entry -match '(^|/)\.\.?(/|$)' -or
            $ManifestPaths.Contains($Entry)) {
            throw "Invalid or duplicate combined release path."
        }
        $ManifestPaths.Add($Entry)
    }
    [string[]]$Paths = $ManifestPaths.ToArray()
    if ($Paths.Count -lt 50 -or $Paths.Count -gt 100) { throw "Unexpected combined release manifest count: $($Paths.Count)." }
    Write-Host "COMBINED RELEASE MANIFEST: $($Paths.Count) FILES"
    git archive --format=zip "--output=$Archive" $Commit -- @Paths
    if ($LASTEXITCODE -ne 0) { throw "Combined release archive failed." }
    $Hash = (Get-FileHash $Archive -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Host "COMBINED RELEASE ARCHIVE SHA256: $Hash"
    scp $Archive "${Server}:$Remote"
    if ($LASTEXITCODE -ne 0) { throw "Combined release upload failed." }
    $Bootstrap = "import hashlib,io,sys,zipfile; p=sys.argv[1]; b=open(p,'rb').read(4000001); assert len(b)<=4000000 and hashlib.sha256(b).hexdigest()==sys.argv[2]; z=zipfile.ZipFile(io.BytesIO(b)); name='services/teyza-vps-registration/stage-combined-production.py'; assert z.getinfo(name).file_size<100000; s=z.read(name); sys.argv=[name,p,'--sha256',sys.argv[2],'--commit',sys.argv[3]]; exec(compile(s,name,'exec'),{'__name__':'__main__','__file__':name})"
    $Bootstrap64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Bootstrap + "`n"))
    ssh -tt $Server "printf '%s' '$Bootstrap64' | base64 -d | sudo /usr/bin/python3 -I - '$Remote' '$Hash' '$Commit'"
    if ($LASTEXITCODE -ne 0) { throw "Combined production staging stopped. Review the diagnostic." }
} finally {
    Remove-Item $Archive -ErrorAction SilentlyContinue
}
