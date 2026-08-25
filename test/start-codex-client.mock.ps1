$ErrorActionPreference = 'Stop'

$launcher = Join-Path $PSScriptRoot '..\scripts\start-codex-client.ps1'
$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) "codex-client-test-$([Guid]::NewGuid().ToString('N'))"
$originalPath = $env:PATH

try {
  New-Item -ItemType Directory -Path $tempDir | Out-Null
  $mockCodex = Join-Path $tempDir 'codex.cmd'
  Set-Content -LiteralPath $mockCodex -Encoding ASCII -Value @(
    '@echo off',
    'echo NO_PROXY=%NO_PROXY%',
    'echo no_proxy=%no_proxy%',
    'echo ARGS=%*',
    'exit /b 7'
  )

  $env:PATH = "$tempDir;$originalPath"
  $output = @(& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $launcher --version 2>&1)
  $exitCode = $LASTEXITCODE
  $text = $output -join "`n"
} finally {
  $env:PATH = $originalPath
  if (Test-Path -LiteralPath $tempDir) {
    Remove-Item -LiteralPath $tempDir -Recurse -Force
  }
}

if ($exitCode -ne 7) {
  throw "Codex client launcher should return the codex exit code 7, got $exitCode."
}

if ($text -notmatch 'NO_PROXY=localhost,127\.0\.0\.1,::1') {
  throw 'Codex client launcher did not set NO_PROXY.'
}

if ($text -notmatch 'no_proxy=localhost,127\.0\.0\.1,::1') {
  throw 'Codex client launcher did not set no_proxy.'
}

if ($text -notmatch 'ARGS=--version') {
  throw 'Codex client launcher did not pass arguments through.'
}
