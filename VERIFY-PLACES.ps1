$ErrorActionPreference = 'Stop'
$directoryGate = Join-Path $PSScriptRoot 'scripts/teyza_directory_gate.py'
if (Get-Command py -ErrorAction SilentlyContinue) {
  & py -3 $directoryGate
} else {
  & python $directoryGate
}
if ($LASTEXITCODE -ne 0) { throw 'The national directory health or Durban sample failed verification.' }
Write-Host 'Verified the national Teyza directory and a current Durban listing.' -ForegroundColor Green
