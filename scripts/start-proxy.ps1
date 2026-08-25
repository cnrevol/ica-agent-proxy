[CmdletBinding()]
param(
  [ValidateRange(1, 65535)]
  [int]$Port = 8787,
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

if ([string]::IsNullOrWhiteSpace($env:IBMICA_API_KEY)) {
  Write-Output 'IBMICA_API_KEY is not set.'
  exit 1
}

$projectRoot = Split-Path -Parent $PSScriptRoot

$env:IBMICA_BASE_URL = $UpstreamBaseUrl
if (-not $KeepExactChatCompletionsUrl) {
  Remove-Item Env:IBMICA_CHAT_COMPLETIONS_URL -ErrorAction SilentlyContinue
}

$env:NO_PROXY = Add-NoProxyHosts $env:NO_PROXY @('localhost', '127.0.0.1', '::1')
$env:no_proxy = Add-NoProxyHosts $env:no_proxy @('localhost', '127.0.0.1', '::1')

Write-Output "Starting ICA agent proxy on http://127.0.0.1:$Port"
Write-Output "Upstream base URL: $env:IBMICA_BASE_URL"
Write-Output "Codex base_url: http://127.0.0.1:$Port/v1"
Write-Output "Claude Code ANTHROPIC_BASE_URL: http://127.0.0.1:$Port"

& node (Join-Path $projectRoot 'src/index.mjs') --port $Port
exit $LASTEXITCODE
