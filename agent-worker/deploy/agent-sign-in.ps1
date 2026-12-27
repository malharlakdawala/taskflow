# Runs AS taskflow-agent (started by sign-in.ps1). Signs the GitHub CLI in as
# the bot, wires git to it, checks every client repo, and optionally signs in
# Claude Code. Writes the repos it verified to logs\verified-repos.txt so the
# launcher can set ALLOWED_REPO_OWNERS.
# Continue, not Stop: native commands' stderr must not abort the script in
# PowerShell 5.1. Every step checks $LASTEXITCODE instead.
$ErrorActionPreference = 'Continue'
$AppDir = 'C:\taskflow-agent-worker'
$env:HOME = $env:USERPROFILE   # else git writes its config into the working directory
function Fail($msg) { Write-Host "`n$msg" -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }

Write-Host "Signed in to Windows as: $(whoami)`n" -ForegroundColor Cyan

# 1. GitHub
Write-Host '== 1. GitHub ==' -ForegroundColor Cyan
Write-Host 'Paste the bot account''s token (input is hidden).'
Write-Host 'Fine-grained: Contents + Pull requests read/write on the client repos only.'
Write-Host 'Classic: needs the repo and read:org scopes.'
$secure = Read-Host 'Token' -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
if (-not $token.Trim()) { Fail 'No token entered.' }
$token.Trim() | gh auth login --hostname github.com --git-protocol https --with-token --insecure-storage
if ($LASTEXITCODE -ne 0) { Fail 'gh auth login failed (see above). Check the token and its scopes.' }
$token = $null
gh auth setup-git --hostname github.com
if ($LASTEXITCODE -ne 0) { Fail 'gh auth setup-git failed.' }
gh auth status

# 2. Client repos
Write-Host "`n== 2. Client repos ==" -ForegroundColor Cyan
$list = Read-Host 'Client repos, comma separated (e.g. acme/web, acme/api)'
$repos = $list -split '[,\s]+' | Where-Object { $_ -match '^[\w.-]+/[\w.-]+$' }
if (-not $repos) { Fail 'No repos in OWNER/REPO form were entered.' }
$ok = @(); $bad = @()
foreach ($r in $repos) {
  $perm = gh repo view $r --json viewerPermission -q .viewerPermission 2>$null
  if ($LASTEXITCODE -eq 0 -and $perm -in 'WRITE', 'MAINTAIN', 'ADMIN') {
    Write-Host "  OK    $r ($perm)" -ForegroundColor Green; $ok += $r
  } elseif ($LASTEXITCODE -eq 0) {
    Write-Host "  READ  $r ($perm): the bot can see it but cannot push" -ForegroundColor Yellow; $bad += $r
  } else {
    Write-Host "  FAIL  ${r}: not found or no access" -ForegroundColor Red; $bad += $r
  }
}
Set-Content -Path "$AppDir\logs\verified-repos.txt" -Value $ok -Encoding ascii

# 3. Claude Code (optional, same user)
Write-Host "`n== 3. Claude Code ==" -ForegroundColor Cyan
if ((Read-Host 'Sign in Claude Code now too? (y/n)') -match '^y') {
  Write-Host 'Claude opens next. Log in, then type /exit to come back here.'
  & "$AppDir\bin\claude.exe"
  $reply = 'reply with the word ok' | & "$AppDir\bin\claude.exe" -p
  if ($reply -match '\bok\b') { Write-Host "  OK    Claude replied: $reply" -ForegroundColor Green }
  else { Write-Host "  FAIL  Claude replied: $reply" -ForegroundColor Red }
}

Write-Host ''
if ($bad) { Write-Host "Fix access for: $($bad -join ', ') and run this again." -ForegroundColor Yellow }
else { Write-Host 'GitHub is ready for every repo.' -ForegroundColor Green }
Read-Host 'Press Enter to close'
