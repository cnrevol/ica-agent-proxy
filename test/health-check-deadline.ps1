$ErrorActionPreference = 'Stop'

$module = Join-Path $PSScriptRoot '..\scripts\health-check.psm1'
Import-Module $module -Force

$epoch = [DateTime]::SpecifyKind([DateTime]::new(1970, 1, 1), [DateTimeKind]::Utc)
$global:healthDeadlineClock = $epoch
$global:healthDeadlineAttempts = [System.Collections.Generic.List[object]]::new()
$global:healthDeadlineSleeps = [System.Collections.Generic.List[int]]::new()

try {
  Wait-ForProxyHealth -HealthUrl 'http://127.0.0.1:8787/health' -TimeoutMilliseconds 10000 -RetryMilliseconds 200 `
    -GetUtcNow { $global:healthDeadlineClock } `
    -IsProcessExited { $false } `
    -GetExitCode { 0 } `
    -RequestHealth {
      param([int] $timeoutSeconds)
      $global:healthDeadlineAttempts.Add([pscustomobject]@{ TimeoutMilliseconds = $timeoutSeconds * 1000 })
      $global:healthDeadlineClock = $global:healthDeadlineClock.AddMilliseconds($timeoutSeconds * 1000)
      throw 'not ready'
    } `
    -Sleep {
      param([int] $milliseconds)
      $global:healthDeadlineSleeps.Add($milliseconds)
      $global:healthDeadlineClock = $global:healthDeadlineClock.AddMilliseconds($milliseconds)
    }
  throw 'Expected health check timeout.'
} catch [System.TimeoutException] {
  # Expected after the supplied 10-second budget is exhausted.
}

if ($global:healthDeadlineClock -ne $epoch.AddMilliseconds(10000)) {
  throw "Health wait exceeded its 10-second deadline: elapsed $([int](($global:healthDeadlineClock - $epoch).TotalMilliseconds))ms."
}

foreach ($sleep in $global:healthDeadlineSleeps) {
  if ($sleep -gt 200) { throw "Retry sleep exceeded configured interval: ${sleep}ms." }
}

if ($global:healthDeadlineAttempts.Count -lt 1) {
  throw 'Expected at least one bounded health request.'
}

foreach ($attempt in $global:healthDeadlineAttempts) {
  if ($attempt.TimeoutMilliseconds -gt 1000) {
    throw "Health request exceeded the remaining deadline: $($attempt.TimeoutMilliseconds)ms."
  }
}
