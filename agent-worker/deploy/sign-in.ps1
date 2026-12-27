# Run as Administrator (double-click "Sign in TaskFlow agent" on the desktop).
# Opens agent-sign-in.ps1 in a window running as taskflow-agent, using the
# password the installer stored, so you never type it. Afterwards it sets
# ALLOWED_REPO_OWNERS from the repos that passed and restarts the worker.
$ErrorActionPreference = 'Stop'
$AppDir = 'C:\taskflow-agent-worker'
$user = "$env:COMPUTERNAME\taskflow-agent"
$pw = ConvertTo-SecureString ((Get-Content "$AppDir\agent-user-password.txt" -Raw).Trim()) -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential($user, $pw)
Remove-Item "$AppDir\logs\verified-repos.txt" -ErrorAction SilentlyContinue

Start-Process powershell.exe -Credential $cred -LoadUserProfile -WorkingDirectory $AppDir -Wait `
  -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$AppDir\agent-sign-in.ps1"

$verified = @(Get-Content "$AppDir\logs\verified-repos.txt" -ErrorAction SilentlyContinue | Where-Object { $_ })
if ($verified) {
  $owners = ($verified | ForEach-Object { ($_ -split '/')[0].ToLower() } | Sort-Object -Unique) -join ','
  $envFile = "$AppDir\.env"
  (Get-Content $envFile) -replace '^ALLOWED_REPO_OWNERS=.*', "ALLOWED_REPO_OWNERS=$owners" | Set-Content $envFile -Encoding ascii
  Write-Host "ALLOWED_REPO_OWNERS set to: $owners"
  Stop-ScheduledTask 'TaskFlow Agent Worker'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -match 'worker.mjs' |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-ScheduledTask 'TaskFlow Agent Worker'
  Write-Host 'Worker restarted.'
} else {
  Write-Host 'No repo passed, so ALLOWED_REPO_OWNERS was left as it was.'
}
Read-Host 'Press Enter to close'
