# Runs the worker and restarts it 5 seconds after it exits, like systemd's
# Restart=always. Started at boot by the "TaskFlow Agent Worker" scheduled task.
$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$log = Join-Path $PSScriptRoot 'logs\worker.log'

while ($true) {
  # Keep one old log; start a fresh one past 10 MB.
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 10MB) { Move-Item -Force $log "$log.1" }
  Add-Content $log "$(Get-Date -Format s) starting worker"
  & node --env-file=.env src/worker.mjs *>&1 | ForEach-Object { Add-Content $log "$(Get-Date -Format s) $_" }
  Add-Content $log "$(Get-Date -Format s) worker exited with code $LASTEXITCODE; restarting in 5s"
  Start-Sleep -Seconds 5
}
