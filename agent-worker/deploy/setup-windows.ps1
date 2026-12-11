<#
  Sets up the agent worker on Windows Server, the Windows counterpart of
  setup-vm.sh. Run from an elevated PowerShell:

    powershell -ExecutionPolicy Bypass -File deploy\setup-windows.ps1

  It expects Node 20+, Git for Windows, the GitHub CLI and Claude Code to be
  installed already. It creates an unprivileged local user, copies the worker
  to C:\taskflow-agent-worker, locks that folder down, and registers a
  scheduled task that runs the worker at boot as that user and restarts it if
  it exits. It does NOT touch the firewall: the worker listens on 127.0.0.1
  only, so no inbound rule is needed, and RDP stays as it is.

  It does NOT sign in to GitHub or Claude: those need you (see the end).
  Safe to re-run. Existing .env and agents.json are kept.
#>
#Requires -RunAsAdministrator
$ErrorActionPreference = 'Stop'

$AgentUser = 'taskflow-agent'
$AppDir    = 'C:\taskflow-agent-worker'
$TaskName  = 'TaskFlow Agent Worker'
$SrcDir    = Split-Path -Parent $PSScriptRoot   # the agent-worker folder

function Need($cmd) {
  $c = Get-Command $cmd -ErrorAction SilentlyContinue
  if (-not $c) { throw "$cmd is not installed or not on PATH." }
  $c.Source
}

Write-Host '==> Tools'
$node = Need node
if ([int](& $node -p 'parseInt(process.versions.node)') -lt 20) { throw 'Node 20+ is required.' }
Need git | Out-Null
Need gh | Out-Null
$claudeSrc = Need claude
$gitBash = 'C:\Program Files\Git\bin\bash.exe'
if (-not (Test-Path $gitBash)) { throw "Git Bash not found at $gitBash (Claude Code needs it on Windows)." }

Write-Host "==> Unprivileged user: $AgentUser"
$passwordFile = Join-Path $AppDir 'agent-user-password.txt'
New-Item -ItemType Directory -Force $AppDir | Out-Null
if (-not (Get-LocalUser -Name $AgentUser -ErrorAction SilentlyContinue)) {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^*-_=+'
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $plain = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
  New-LocalUser -Name $AgentUser -Password (ConvertTo-SecureString $plain -AsPlainText -Force) `
    -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires `
    -Description 'Runs the TaskFlow coding agent worker' | Out-Null
  Add-LocalGroupMember -Group 'Users' -Member $AgentUser -ErrorAction SilentlyContinue
  Set-Content -Path $passwordFile -Value $plain -Encoding ascii -NoNewline
} elseif (-not (Test-Path $passwordFile)) {
  throw "User $AgentUser exists but $passwordFile is missing. Reset the password with 'net user $AgentUser *' and write it to that file."
}
$plain = (Get-Content $passwordFile -Raw).Trim()

Write-Host "==> Worker in $AppDir"
foreach ($d in 'src', 'bin', 'logs') { New-Item -ItemType Directory -Force (Join-Path $AppDir $d) | Out-Null }
Copy-Item -Recurse -Force (Join-Path $SrcDir 'src\*') (Join-Path $AppDir 'src')
Copy-Item -Force (Join-Path $SrcDir 'package.json') $AppDir
foreach ($f in 'run-worker.ps1', 'sign-in.ps1', 'agent-sign-in.ps1') {
  Copy-Item -Force (Join-Path $SrcDir "deploy\$f") $AppDir
}
# Desktop shortcut for the sign-in (runs as the current admin).
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Desktop'))\Sign in TaskFlow agent.lnk")
$lnk.TargetPath = 'powershell.exe'
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$AppDir\sign-in.ps1`""
$lnk.WorkingDirectory = $AppDir
$lnk.Save()
# A private copy of Claude Code the agent user can run but not replace.
Copy-Item -Force $claudeSrc (Join-Path $AppDir 'bin\claude.exe')

$envFile = Join-Path $AppDir '.env'
$secretsFile = Join-Path $AppDir 'secrets-for-taskflow.txt'
if (-not (Test-Path $envFile)) {
  $hex = { $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }
  $dispatch = & $hex; $worker = & $hex; $github = & $hex
  $lines = Get-Content (Join-Path $SrcDir '.env.example') | ForEach-Object {
    switch -Regex ($_) {
      '^TASKFLOW_URL='          { 'TASKFLOW_URL=https://taskflow.coldocean.io' }
      '^AGENT_DISPATCH_SECRET=' { "AGENT_DISPATCH_SECRET=$dispatch" }
      '^AGENT_WORKER_SECRET='   { "AGENT_WORKER_SECRET=$worker" }
      # Fails closed until you name the real owner(s): every job is refused.
      '^ALLOWED_REPO_OWNERS='   { 'ALLOWED_REPO_OWNERS=SET-ME' }
      '^CLAUDE_BIN='            { "CLAUDE_BIN=$AppDir\bin\claude.exe" }
      default                   { $_ }
    }
  }
  $lines += ''
  $lines += '# Windows only'
  # A task's logon has no HOME; git would then put its config (and gh's
  # credential helper) in the working directory, which the agent cannot write.
  $lines += "HOME=C:\Users\$AgentUser"
  $lines += "CLAUDE_CODE_GIT_BASH_PATH=$gitBash"
  $lines += 'DISABLE_AUTOUPDATER=1'
  Set-Content -Path $envFile -Value $lines -Encoding ascii
  Set-Content -Path $secretsFile -Encoding ascii -Value @(
    '# Put these in TaskFlow (npx wrangler secret put <NAME>). The first two are already in .env.'
    "AGENT_DISPATCH_SECRET=$dispatch"
    "AGENT_WORKER_SECRET=$worker"
    "GITHUB_WEBHOOK_SECRET=$github"
  )
}
$agentsFile = Join-Path $AppDir 'agents.json'
if (-not (Test-Path $agentsFile)) { Copy-Item (Join-Path $SrcDir 'agents.example.json') $agentsFile }

Write-Host '==> Permissions'
# Admins and SYSTEM own everything. The agent user can read and run the
# worker, read its settings, and write only to logs. It cannot change its
# own code, settings or Claude binary.
& icacls $AppDir /inheritance:r /grant:r 'Administrators:(OI)(CI)F' 'SYSTEM:(OI)(CI)F' "${AgentUser}:(OI)(CI)RX" /Q | Out-Null
& icacls "$AppDir\*" /reset /T /Q | Out-Null   # everything below inherits the above
& icacls (Join-Path $AppDir 'logs') /grant "${AgentUser}:(OI)(CI)M" /Q | Out-Null
foreach ($f in $passwordFile, $secretsFile) {
  if (Test-Path $f) { & icacls $f /inheritance:r /grant:r 'Administrators:F' 'SYSTEM:F' /Q | Out-Null }
}

Write-Host '==> Logon right: Log on as a batch job'
# A scheduled task that runs without anyone signed in logs on as a batch job.
$sid = (Get-LocalUser -Name $AgentUser).SID.Value
$tmp = Join-Path $env:TEMP "taskflow-secpol-$PID"
New-Item -ItemType Directory -Force $tmp | Out-Null
& secedit /export /cfg "$tmp\cur.inf" /areas USER_RIGHTS /quiet | Out-Null
$line = Get-Content "$tmp\cur.inf" | Where-Object { $_ -match '^SeBatchLogonRight\s*=' }
if ($line -notmatch [regex]::Escape("*$sid")) {
  $value = if ($line) { ($line -split '=', 2)[1].Trim() + ",*$sid" } else { "*$sid" }
  Set-Content "$tmp\new.inf" -Encoding Unicode -Value @(
    '[Unicode]', 'Unicode=yes', '[Version]', 'signature="$CHICAGO$"', 'Revision=1',
    '[Privilege Rights]', "SeBatchLogonRight = $value")
  & secedit /configure /db "$tmp\new.sdb" /cfg "$tmp\new.inf" /areas USER_RIGHTS /quiet | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "secedit could not grant SeBatchLogonRight (exit $LASTEXITCODE)." }
}
Remove-Item -Recurse -Force $tmp

Write-Host "==> Scheduled task: $TaskName"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$AppDir\run-worker.ps1`"" `
  -WorkingDirectory $AppDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -User "$env:COMPUTERNAME\$AgentUser" -Password $plain -RunLevel Limited -Force | Out-Null

Write-Host @"

Installed. Four things still need you, in this order:

  1. Open a shell as $AgentUser (password in $passwordFile):
       runas /profile /user:$AgentUser powershell

  2. In that shell, sign in GitHub as the bot account and Claude Code:
       gh auth login --insecure-storage   # HTTPS, token with write on the client repos only
       gh auth setup-git
       gh repo view ORG/REPO              # must work for every client repo
       & '$AppDir\bin\claude.exe'         # log in, then /exit
       & '$AppDir\bin\claude.exe' -p "reply with the word ok"

  3. As Administrator, edit $envFile (ALLOWED_REPO_OWNERS) and
     $agentsFile (the agent's email and tf_live_ token).

  4. Restart it and check:
       Stop-ScheduledTask '$TaskName'; Start-ScheduledTask '$TaskName'
       curl.exe -s localhost:8787/health
       Get-Content $AppDir\logs\worker.log -Tail 20
"@
