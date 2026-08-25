[CmdletBinding()]
param(
  [ValidateRange(1, 65535)]
  [int]$Port = 8787,
  [string]$Model = 'gpt-5.6-terra-dzus'
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($env:IBMICA_API_KEY)) {
  Write-Output 'IBMICA_API_KEY is not set.'
  exit 1
}

Import-Module (Join-Path $PSScriptRoot 'health-check.psm1') -Force

$projectRoot = Split-Path -Parent $PSScriptRoot
$nodeProcess = Start-Process -FilePath 'node' -ArgumentList @('src/index.mjs', '--port', $Port) -WorkingDirectory $projectRoot -NoNewWindow -PassThru

try {
  $healthUrl = "http://127.0.0.1:$Port/health"
  Wait-ForProxyHealth -HealthUrl $healthUrl -TimeoutMilliseconds 10000 -RetryMilliseconds 200 `
    -IsProcessExited { $nodeProcess.HasExited } `
    -GetExitCode { $nodeProcess.ExitCode } | Out-Null

  $env:NO_PROXY = @($env:NO_PROXY, 'localhost', '127.0.0.1', '::1') -join ','

  & codex `
    -c "model_provider=`"ibmica2`"" `
    -c "model_providers.ibmica2.base_url=`"http://127.0.0.1:$Port/v1`"" `
    -m $Model
  exit $LASTEXITCODE
} finally {
  if (-not $nodeProcess.HasExited) {
    Stop-Process -Id $nodeProcess.Id -Force
  }
}
