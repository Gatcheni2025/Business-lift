# Deploy the Teyza VPS platform from Windows using the built-in OpenSSH client.
# This script does not print secrets. Use -DryRun to see the remote commands.
param(
  [string]$HostName = '102.202.44.226',
  [string]$User = 'ydguvhdz',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$remote = "$User@$HostName"
$commands = @(
  'sudo mkdir -p /opt/teyza-commerce/current /var/lib/teyza/files /etc/teyza-mobile',
  'sudo systemctl daemon-reload',
  'sudo systemctl enable --now teyza-mobile.service teyza-mobile-jobs.timer',
  'curl -fsS https://admin.teyza.co.za/api/mobile/v1/health'
)
Write-Host "Target $remote"
foreach ($command in $commands) {
  Write-Host "ssh $remote $command"
  if (-not $DryRun) {
    ssh -o BatchMode=yes $remote $command
    if ($LASTEXITCODE -ne 0) { throw "Remote command failed: $command" }
  }
}
if ($DryRun) { Write-Host 'Dry run only. No SSH command was executed.' }
