# Teyza 181. PowerShell 5.1 or later with Windows OpenSSH.
# Install runs preflight, backup, deployment and health checks. No payment worker.
[CmdletBinding()]
param(
 [ValidateSet('Install','Check','Status','Enroll','Rollback')][string]$Mode='Install',
 [string]$Server='',
 [ValidateRange(1,65535)][int]$Port=22
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
if (!$Server) { $Server=Read-Host 'Teyza VPS SSH destination (user@hostname or your SSH alias)' }
if ($Server -notmatch '^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9.-]*$') { throw 'Enter only the SSH destination, without ssh, spaces or a colon.' }
$ssh=(Get-Command ssh.exe -CommandType Application -ErrorAction Stop).Source
$scp=(Get-Command scp.exe -CommandType Application -ErrorAction Stop).Source
$local=Join-Path ([IO.Path]::GetTempPath()) ('teyza181-'+[guid]::NewGuid().ToString('N')+'.py')
$remote=$null
try {
 $encoded=@'
ENCODED_PYTHON
'@
 [IO.File]::WriteAllBytes($local,[Convert]::FromBase64String($encoded))
 $hash=(Get-FileHash -Path $local -Algorithm SHA256).Hash.ToLowerInvariant()
 if ($hash -ne 'PYTHON_SHA') {throw 'Installer integrity check failed.'}
 Write-Host "Build 181 - $Mode - no agent commerce, store submission or live charge"
 $out=& $ssh -p $Port $Server 'umask 077; mktemp -d /tmp/teyza181.XXXXXXXXXX'
 if ($LASTEXITCODE -ne 0 -or !$out) {throw 'SSH connection failed.'}
 $folder=([string]($out | Select-Object -Last 1)).Trim()
 if ($folder -notmatch '^/tmp/teyza181\.[a-zA-Z0-9]{10}$') { throw 'Unexpected remote temporary path.' }
 $remote=$folder
 & $scp -P $Port $local ($Server+':'+$remote+'/pilot.py')
 if ($LASTEXITCODE -ne 0) {throw 'Upload failed.'}
 $command="cd $remote && echo '$hash  pilot.py' | sha256sum -c - && sudo python3 -I -B pilot.py $Mode"
 & $ssh -tt -p $Port $Server $command
 if ($LASTEXITCODE -ne 0) {throw "VPS $Mode stopped. Review the message above. Do not send any credentials."}
} finally {
 Remove-Item -LiteralPath $local -Force -ErrorAction SilentlyContinue
 if ($remote) { & $ssh -p $Port $Server "rm -f -- $remote/pilot.py && rmdir -- $remote" }
}
