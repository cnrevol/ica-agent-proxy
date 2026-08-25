function Wait-ForProxyHealth {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory)]
    [string]$HealthUrl,
    [ValidateRange(1, [int]::MaxValue)]
    [int]$TimeoutMilliseconds = 10000,
    [ValidateRange(1, [int]::MaxValue)]
    [int]$RetryMilliseconds = 200,
    [scriptblock]$GetUtcNow = { [DateTime]::UtcNow },
    [scriptblock]$IsProcessExited = { $false },
    [scriptblock]$GetExitCode = { 0 },
    [scriptblock]$RequestHealth = {
      param([int]$TimeoutSeconds)
      Invoke-RestMethod -Uri $HealthUrl -TimeoutSec $TimeoutSeconds
    },
    [scriptblock]$Sleep = {
      param([int]$Milliseconds)
      Start-Sleep -Milliseconds $Milliseconds
    }
  )

  $now = & $GetUtcNow
  $deadline = $now.AddMilliseconds($TimeoutMilliseconds)
  while ($true) {
    if (& $IsProcessExited) {
      throw "Proxy exited before passing its health check (exit code $(& $GetExitCode))."
    }

    $remainingMilliseconds = [int][Math]::Floor(($deadline - (& $GetUtcNow)).TotalMilliseconds)
    if ($remainingMilliseconds -le 0) {
      throw [System.TimeoutException]::new("Proxy health check timed out after $([int]($TimeoutMilliseconds / 1000)) seconds.")
    }

    if ($remainingMilliseconds -ge 1000) {
      try {
        # Invoke-RestMethod accepts whole-second timeouts, so only start an
        # attempt when its one-second timeout fits inside the remaining budget.
        $health = & $RequestHealth 1
        if ($health.status -eq 'ok') { return $health }
      } catch {
        # A failed health request is retried while time remains.
      }
    }

    $remainingMilliseconds = [int][Math]::Floor(($deadline - (& $GetUtcNow)).TotalMilliseconds)
    if ($remainingMilliseconds -le 0) {
      throw [System.TimeoutException]::new("Proxy health check timed out after $([int]($TimeoutMilliseconds / 1000)) seconds.")
    }
    & $Sleep ([Math]::Min($RetryMilliseconds, $remainingMilliseconds))
  }
}

Export-ModuleMember -Function Wait-ForProxyHealth
