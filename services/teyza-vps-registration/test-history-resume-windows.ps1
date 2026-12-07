# Execute the actual recovery wrapper against synthetic private files.
# All Google, Git and Node operations are stubbed; no real credentials or records.
$ErrorActionPreference = "Stop"
$Wrapper = Join-Path $PSScriptRoot "export-legacy-business-history.ps1"
$OriginalLocal = $env:LOCALAPPDATA
$OriginalTemp = $env:TEMP
$Root = Join-Path $OriginalTemp ("TeyzaAclTest-" + [Guid]::NewGuid().ToString("N"))
$Folder = Join-Path $Root ("TeyzaHistory-" + [Guid]::NewGuid().ToString("N"))
$UserSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$Marker = Join-Path $Root "node-invocations.log"

function gcloud {
    $global:LASTEXITCODE = 0
    if ($args[0] -eq "billing") {
        '{"projectId":"business-lift-3c19c","name":"projects/business-lift-3c19c/billingInfo","billingEnabled":false}'
    } elseif ($args[0] -eq "auth") {
        "synthetic-fixture-token-not-real"
    } else { throw "Unexpected cloud operation" }
}
function git {
    $global:LASTEXITCODE = 0
    if ($args[0] -ne "show") { throw "Unexpected Git operation" }
    "// synthetic fixture only"
}
function node {
    $global:LASTEXITCODE = 0
    if ($args.Count -ne 3 -or $args[1] -ne $Folder -or $args[2] -ne "--resume" -or
        $env:TEYZA_HISTORY_BILLING_DISABLED -ne "verified" -or
        $env:TEYZA_HISTORY_OAUTH -ne "synthetic-fixture-token-not-real") {
        throw "Invalid resume invocation"
    }
    # A file marker outside the checkpoint survives nested PowerShell script
    # scopes, unlike a script-scoped variable in this mocked command.
    $InvocationLog = Join-Path $env:LOCALAPPDATA "node-invocations.log"
    [IO.File]::AppendAllText($InvocationLog, "invoked" + [Environment]::NewLine)
}
function Set-Acl { throw "Recovery must never write an existing ACL." }

try {
    $null = New-Item -ItemType Directory -Path $Folder -Force
    $env:LOCALAPPDATA = $Root
    & icacls.exe $Folder /inheritance:r /grant:r "*$($UserSid):(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Fixture ACL setup failed" }
    $Files = @("legacy-firestore-checkpoint.json", "firestore-checkpoint-manifest.json")
    foreach ($Name in $Files) {
        [IO.File]::WriteAllText((Join-Path $Folder $Name), "{}")
    }
    $Paths = @($Folder) + @($Files | ForEach-Object { Join-Path $Folder $_ })
    $Before = @($Paths | ForEach-Object { (Get-Acl -LiteralPath $_).Sddl })
    & $Wrapper -Commit ("a" * 40) -ResumeFolder $Folder
    if (-not (Test-Path -LiteralPath $Marker -PathType Leaf) -or
        @(Get-Content -LiteralPath $Marker).Count -ne 1) { throw "Resume did not reach Auth export exactly once" }
    $After = @($Paths | ForEach-Object { (Get-Acl -LiteralPath $_).Sddl })
    if (($Before -join "|") -cne ($After -join "|")) { throw "Resume changed a checkpoint ACL" }
    if (Test-Path Env:TEYZA_HISTORY_OAUTH) { throw "Token environment not cleared" }

    # Confirm that privacy verification is not just a skipped security check.
    $Target = Join-Path $Folder $Files[0]
    & icacls.exe $Target /grant:r "*S-1-1-0:R" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Unsafe fixture setup failed" }
    $Rejected = $false
    try { & $Wrapper -Commit ("a" * 40) -ResumeFolder $Folder }
    catch {
        if ($_.Exception.Message -notlike "*unexpected principal*") { throw }
        $Rejected = $true
    }
    if (-not $Rejected -or @(Get-Content -LiteralPath $Marker).Count -ne 1) { throw "Unsafe file was accepted" }
    Write-Host "WINDOWS CHECKPOINT RESUME: PASSED; ACL UNCHANGED; UNSAFE ACCESS REJECTED"
} finally {
    $env:LOCALAPPDATA = $OriginalLocal
    $env:TEMP = $OriginalTemp
    Remove-Item -LiteralPath $Root -Recurse -Force -ErrorAction SilentlyContinue
}
