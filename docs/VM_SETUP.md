# Putting the coding agent to work

How a ticket gets from TaskFlow to Claude Code on a VM, fixed, and back, with no
person in the loop on a normal ticket. Read [CODING_AGENT.md](CODING_AGENT.md)
first for what the agent decides, [INTAKE.md](INTAKE.md) for how reports arrive.

```
report ─▶ TaskFlow ──job (signed)──▶ n8n / tunnel ─▶ worker on the VM ─▶ Claude Code
   ▲          ▲  ▲                                          │ clone, fix, test, push, PR
   │          │  └──── result (signed) ─────────────────────┤
   │          └──── MCP: comments, status, triage ◀─────────┘
   │          ▲
   │          └── GitHub webhook: PR merged to dev ─▶ dev site deployed (signed)
   └── plain-language emails to the reporter at each step
```

## What you need, and who does it

| # | What | Who | Time |
|---|---|---|---|
| 1 | A fresh Linux VM (Ubuntu 22.04/24.04, 2 vCPU, 4 GB) that holds nothing else | you | 10 min |
| 2 | A GitHub bot account with write on the client repos only | you | 10 min |
| 3 | A Claude subscription signed in on the VM (runs cost about $0.25–0.40) | you | 5 min |
| 4 | `sudo bash agent-worker/deploy/setup-vm.sh` on the VM | you, one command | 5 min |
| 5 | `npm run agent:secrets` and install the three secrets | you, copy-paste | 10 min |
| 6 | A public address for the VM (Cloudflare Tunnel) | you | 15 min |
| 7 | `npm run agent:create`, then configure each project | you, with the service key | 10 min |
| 8 | Branch protection + a webhook on each client repo | you | 5 min per repo |

Everything else is built.

## Steps

### 1–3. VM, GitHub bot, Claude
- Use a **dedicated** VM. Claude runs commands from client-written tickets there,
  so no personal logins and no production `.env` files may exist on it.
- GitHub: create a bot account, invite it to the client repos with **write**
  (not admin), and make a token for it.
- Branch protection on `dev` and `main` of every client repo: **require a pull
  request, no force pushes**. This, not the worker, is what stops the agent
  merging. It needs a public repo, or GitHub Pro/Team for private ones.

### 4. Install
Copy the `agent-worker/` folder to the VM, then `sudo bash deploy/setup-vm.sh`.
It installs Node, git, `gh` and Claude Code, creates an unprivileged
`taskflow-agent` user, installs the worker as a systemd service and opens the
firewall for SSH only. Then, as that user, `gh auth login`, `gh auth setup-git`
and `claude` (sign in once). The script prints these.

### 5. Secrets
`npm run agent:secrets -- --dispatch-url <url from step 6>` prints three fresh
secrets and the exact commands to install them (`wrangler secret put …` for
TaskFlow, the `.env` lines for the VM, the webhook fields for GitHub). Three
separate secrets so one leak cannot be used as another.

### 6. A public address for the VM
TaskFlow runs on Cloudflare and must reach the VM. Run a **Cloudflare Tunnel**
(`cloudflared`) on the VM from a hostname such as `agent.yourdomain.com` to either:
- **n8n** on the VM: import `agent-worker/n8n/agent-dispatch.workflow.json`, give its
  webhook the header `Authorization: Bearer <AGENT_DISPATCH_SECRET>`, and use
  `https://agent.yourdomain.com/webhook/agent-job` as `AGENT_DISPATCH_URL`; or
- the **worker directly**: `http://localhost:8787` → `https://agent.yourdomain.com/jobs`
  (put Cloudflare Access in front if you can).

Only that one hostname is exposed. The worker itself listens on `127.0.0.1`.

### 7. The agent account and each project
```bash
SUPABASE_SERVICE_ROLE_KEY=… npm run agent:create -- \
  --email claude-mld@coldocean.io --name "Claude · MLD" --project "MLD"
```
It prints the agent's MCP token once: put it in `/opt/taskflow-agent-worker/agents.json`
on the VM. One agent account per project (area). Then, as an admin:

```js
await fetch(`/api/projects/${PROJECT_ID}/agent`, {
  method: "PUT",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    agentEmail: "claude-mld@coldocean.io",
    mode: "TRIAGE_ONLY",                 // start here, see "Switching on" below
    repoUrl: "https://github.com/ORG/REPO",
    baseBranch: "dev",
    testCommand: "npm test", lintCommand: "npm run lint", buildCommand: "npm run build",
    database: "NONE",
    blockedPaths: ["src/payments/**", ".github/**", "package.json"],
    maxDiffLines: 150,
    escalateToEmail: "escalation-contact@coldocean.io",   // who gets what the agent hands over
    instructions: "Read CLAUDE.md first.",
  }),
}).then((r) => r.json());
```
`escalateToEmail` matters: it is the person a ticket goes to when the agent
cannot or should not fix it.

### 8. Each client repo: the dev site and the webhook
For the client to hear "the fix is on our test site", TaskFlow has to know the PR
was merged and the dev site deployed:
- Add the **webhook** (step 5 prints the fields): payload URL
  `https://<taskflow host>/api/github/webhook`, secret = `GITHUB_WEBHOOK_SECRET`,
  events **Pull requests** and **Deployment statuses**, plus **Workflow runs** if the dev deploy is a GitHub Actions workflow (e.g. "Deploy dev") that records no Deployment.
- The repo must publish **deployment statuses** for the dev site. Vercel and
  Cloudflare Pages do this automatically (environment "Preview" or "Development").
  With GitHub Actions, deploy the `dev` branch through a job that uses
  `environment: dev` (or `staging`/`preview`/`test`). **Production is never
  treated as dev**, whatever it is called (anything containing "prod").

## Switching on, safely
1. **TRIAGE_ONLY** for a week on one real project: the agent triages and stops, a
   person records agree/disagree (`PATCH /api/tasks/:id/agent`). This produces the
   accuracy figure that justifies the next step.
2. **FIX**: minor bugs get a PR to `dev`. A person approves and merges it. The dev
   site deploys, TaskFlow tells the client it is being checked, a person verifies
   on the dev site and moves the ticket to **Done**, which tells the client.
3. Only then consider auto-merge (not built).

Malhar's rule, no routine human step, is satisfied up to the PR: tickets reach the
agent with nobody touching them. The merge and the check on the dev site stay with
a person until the accuracy figure says otherwise.

## Smoke test (use Sumit's demo repo first)
1. `curl -s localhost:8787/health` on the VM returns ok.
2. In TaskFlow: GitHub → the webhook → **Recent deliveries** → ping shows 200.
3. File the typo ticket from [CODING_AGENT.md](CODING_AGENT.md) through the report form.
4. Watch it: run QUEUED → RUNNING → PR_OPENED (a minute or so), a PR appears, the
   reporter's status page says the fix is being tested.
5. Merge the PR into `dev`: an internal comment records the merge. When the dev
   deployment succeeds: the dev URL is recorded and the client is told.

## If something goes wrong
- **Stop everything:** set a project's agent mode to `OFF` (PUT with `"mode":"OFF"`).
  New tickets then go to the escalation person instead.
- **Run stuck or failed:** TaskFlow writes it off after 2 hours and hands the ticket
  to a person; re-run with `POST /api/tasks/:id/agent`.
- **"Dispatch failed" on a ticket:** `AGENT_DISPATCH_URL`/`AGENT_DISPATCH_SECRET` is
  unset or the tunnel is down.
- **Worker log:** `journalctl -u taskflow-agent-worker -f` on the VM.
- **Claude hit its usage limit:** the run reports `LIMIT_REACHED` and the ticket stays
  with the agent; re-run after the reset.
