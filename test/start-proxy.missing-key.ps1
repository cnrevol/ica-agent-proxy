$ErrorActionPreference = 'Stop'

$launcher = Join-Path $PSScriptRoot '..\scripts\start-proxy.ps1'
$originalKey = $env:IBMICA_API_KEY

try {
  Remove-Item Env:IBMICA_API_KEY -ErrorAction SilentlyContinue
  $output = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $launcher 2>&1)
  $exitCode = $LASTEXITCODE
} finally {
  if ($null -eq $originalKey) {
    Remove-Item Env:IBMICA_API_KEY -ErrorAction SilentlyContinue
  } else {
    $env:IBMICA_API_KEY = $originalKey
  }
}

if ($exitCode -eq 0) {
  throw 'Proxy launcher must exit nonzero when IBMICA_API_KEY is absent.'
}

if (($output -join "`n").Trim() -cne 'IBMICA_API_KEY is not set.') {
  throw 'Proxy launcher missing-key output must be exactly IBMICA_API_KEY is not set.'
}
