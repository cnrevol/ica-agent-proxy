[CmdletBinding()]
param(
  [ValidateRange(1, 65535)]
  [int]$Port = 8787,
  [string]$Model = 'gpt-5.6-terra-dzus',
  [string]$UpstreamBaseUrl = 'https://api.servicesessentials.ibm.com/v1',
  [switch]$KeepExactChatCompletionsUrl
)

$ErrorActionPreference = 'Stop'

function Add-NoProxyHosts {
  param(
    [AllowNull()]
    [string]$Existing,
    [string[]]$Hosts
  )

  $items = @()
  if (-not [string]::IsNullOrWhiteSpace($Existing)) {
    $items += $Existing -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  }
  foreach ($hostName in $Hosts) {
    if ($items -notcontains $hostName) {
      $items += $hostName
    }
  }
  return ($items -join ',')
}

function Restore-EnvVar {
  param(
    [string]$Name,
    [AllowNull()]
    [string]$Value
  )

  if ($null -eq $Value) {
    Remove-Item "Env:$Name" -ErrorAction SilentlyContinue
  } else {
    Set-Item "Env:$Name" $Value
  }
}

if ([string]::IsNullOrWhiteSpace($env:IBMICA_API_KEY)) {
  Write-Output 'IBMICA_API_KEY is not set.'
  exit 1
}

Import-Module (Join-Path $PSScriptRoot 'health-check.psm1') -Force

$projectRoot = Split-Path -Parent $PSScriptRoot
$originalBaseUrl = $env:IBMICA_BASE_URL
$originalExactUrl = $env:IBMICA_CHAT_COMPLETIONS_URL
$originalNoProxy = $env:NO_PROXY
$originalNoProxyLower = $env:no_proxy

$env:IBMICA_BASE_URL = $UpstreamBaseUrl
if (-not $KeepExactChatCompletionsUrl) {
  Remove-Item Env:IBMICA_CHAT_COMPLETIONS_URL -ErrorAction SilentlyContinue
}

$nodeProcess = Start-Process -FilePath 'node' -ArgumentList @('src/index.mjs', '--port', $Port) -WorkingDirectory $projectRoot -NoNewWindow -PassThru

try {
  $healthUrl = "http://127.0.0.1:$Port/health"
  Wait-ForProxyHealth -HealthUrl $healthUrl -TimeoutMilliseconds 10000 -RetryMilliseconds 200 `
    -IsProcessExited { $nodeProcess.HasExited } `
    -GetExitCode { $nodeProcess.ExitCode } | Out-Null

  $env:NO_PROXY = Add-NoProxyHosts $env:NO_PROXY @('localhost', '127.0.0.1', '::1')
  $env:no_proxy = Add-NoProxyHosts $env:no_proxy @('localhost', '127.0.0.1', '::1')

  & codex `
    -c "model_provider=`"ibmica2`"" `
    -c "model_providers.ibmica2.base_url=`"http://127.0.0.1:$Port/v1`"" `
    -m $Model
  exit $LASTEXITCODE
} finally {
  if (-not $nodeProcess.HasExited) {
    Stop-Process -Id $nodeProcess.Id -Force
  }
  Restore-EnvVar 'IBMICA_BASE_URL' $originalBaseUrl
  Restore-EnvVar 'IBMICA_CHAT_COMPLETIONS_URL' $originalExactUrl
  Restore-EnvVar 'NO_PROXY' $originalNoProxy
  Restore-EnvVar 'no_proxy' $originalNoProxyLower
}
