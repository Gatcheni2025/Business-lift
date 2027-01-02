# Runs one cutover step on the VPS. Secrets stay in the server env file.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('backup', 'migrate', 'import-firestore', 'verify', 'copy-files', 'rewrite-urls', 'health', 'rollback')]
  [string]$Step,
  [string]$HostName = '102.202.44.226',
  [string]$User = 'ydguvhdz',
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$remote = "$User@$HostName"
$map = @{
  backup = 'sudo -u postgres pg_dump -Fc teyza > /var/backups/teyza/teyza-$(date +%Y%m%d%H%M).dump'
  migrate = 'sudo -u postgres psql -d teyza -f /opt/teyza-commerce/current/services/teyza-vps-platform/schema.sql'
  'import-firestore' = 'sudo -u teyza node /opt/teyza-commerce/current/services/teyza-vps-platform/scripts/import-postgres.js /var/backups/teyza/firestore.ndjson'
  verify = 'sudo -u teyza node /opt/teyza-commerce/current/services/teyza-vps-platform/scripts/verify-counts.js /var/backups/teyza/firestore.ndjson.counts.json'
  'copy-files' = 'sudo -u teyza node /opt/teyza-commerce/current/services/teyza-vps-platform/scripts/copy-storage.js'
  'rewrite-urls' = 'sudo -u teyza node /opt/teyza-commerce/current/services/teyza-vps-platform/scripts/rewrite-urls.js'
  health = 'curl -fsS https://admin.teyza.co.za/api/mobile/v1/health'
  rollback = 'sudo systemctl disable --now teyza-mobile.service teyza-mobile-jobs.timer'
}
$command = $map[$Step]
Write-Host "ssh $remote $command"
if ($DryRun) { Write-Host 'Dry run only. No SSH command was executed.'; return }
ssh -o BatchMode=yes $remote $command
if ($LASTEXITCODE -ne 0) { throw "Cutover step failed: $Step" }
