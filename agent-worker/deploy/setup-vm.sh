#!/usr/bin/env bash
#
# Sets up the agent VM (Ubuntu 22.04 / 24.04). Run as root on a fresh machine
# that holds nothing else of value:
#
#   sudo bash setup-vm.sh
#
# It installs the tools, creates an unprivileged user, installs the worker as a
# systemd service and locks the firewall down. It does NOT sign in to GitHub or
# Claude and does not start the worker: those need you (see the end).
#
# Safe to re-run.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Run as root: sudo bash $0"; exit 1; }

AGENT_USER=taskflow-agent
APP_DIR=/opt/taskflow-agent-worker
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"   # the agent-worker folder this script lives in

echo "==> Packages"
apt-get update -y
apt-get install -y curl ca-certificates git gnupg ufw

echo "==> Node.js 20+"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "==> GitHub CLI"
if ! command -v gh >/dev/null; then
  mkdir -p -m 755 /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list
  apt-get update -y && apt-get install -y gh
fi

echo "==> Claude Code"
command -v claude >/dev/null || npm install -g @anthropic-ai/claude-code

echo "==> Unprivileged user: $AGENT_USER"
id "$AGENT_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$AGENT_USER"

echo "==> Worker in $APP_DIR"
mkdir -p "$APP_DIR"
cp -r "$SRC_DIR/src" "$SRC_DIR/package.json" "$APP_DIR/"
[ -f "$APP_DIR/.env" ] || cp "$SRC_DIR/.env.example" "$APP_DIR/.env"
[ -f "$APP_DIR/agents.json" ] || cp "$SRC_DIR/agents.example.json" "$APP_DIR/agents.json"
chown -R "$AGENT_USER":"$AGENT_USER" "$APP_DIR"
chmod 600 "$APP_DIR/.env" "$APP_DIR/agents.json"

echo "==> systemd service"
cp "$SRC_DIR/deploy/taskflow-agent-worker.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable taskflow-agent-worker >/dev/null

echo "==> Firewall: nothing inbound except SSH"
# The worker listens on 127.0.0.1 only. n8n or a Cloudflare Tunnel reaches it
# from the same machine, so no inbound port needs to be open for it.
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow OpenSSH >/dev/null
ufw --force enable >/dev/null

cat <<DONE

Installed. Four things still need you, in this order:

  1. Sign in GitHub as the bot account, as $AGENT_USER:
       sudo -iu $AGENT_USER
       gh auth login            # HTTPS, with a token that has repo write on the client repos only
       gh auth setup-git

  2. Sign in Claude Code, as $AGENT_USER:
       claude                   # follow the login, then exit

  3. Fill in the settings (secrets from 'npm run agent:secrets' in the taskflow repo):
       sudoedit $APP_DIR/.env       # TASKFLOW_URL, the two secrets, ALLOWED_REPO_OWNERS
       sudoedit $APP_DIR/agents.json   # the agent's email and MCP token

  4. Start it and check:
       sudo systemctl start taskflow-agent-worker
       curl -s localhost:8787/health

Then connect TaskFlow to it: see docs/VM_SETUP.md.
DONE
