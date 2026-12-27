# Coding agent

Clients raise tickets. A Claude Code agent, working in TaskFlow as a member,
triages each one. Minor ones it fixes, with a pull request against the
project's `dev` branch. Everything else reaches a person with the analysis
already done. Every step is recorded, so we can see when a request came in, how
long it took, and how often the agent got it right.

## How it works

```
Client (WhatsApp / DoubleTick, later)           TaskFlow                         Agent VM
        │                                          │                                 │
        └── ticket ──────────────────────▶ task in the client's project              │
                                                   │                                 │
                     assigned to the agent ──▶ AgentRun (QUEUED)                     │
                                                   │── POST job ──▶ n8n ──▶ worker /jobs
                                                   │                                 │ clone repo @ dev
                                                   │◀── RUNNING ─────────────────────│ claude -p (headless)
                                                   │◀══ MCP: get_agent_brief ════════│  1. understand
                                                   │◀══ MCP: set_triage ═════════════│  2. triage
                                                   │◀══ MCP: comment / reassign ═════│  3. minor → fix, PR
                                                   │◀── outcome (PR_OPENED, …) ──────│
                         hand back to a person ◀───┤                                 │ delete the clone
```

- **Trigger:** assigning a task to the project's agent user, from the board,
  the REST API or MCP. All three go through `notifyTaskAssigned`, which calls
  `maybeStartAgentRun` ([src/lib/agent/dispatch.ts](../src/lib/agent/dispatch.ts)).
- **Dispatch:** TaskFlow records an `AgentRun` and POSTs a job to
  `AGENT_DISPATCH_URL` (the n8n webhook, or the worker directly).
- **Worker** ([agent-worker/](../agent-worker/)): one job at a time. It clones
  the repo, runs Claude Code headless with TaskFlow's MCP server connected as
  the agent, and reports the outcome to `PATCH /api/agent/runs/:id`.
- **Claude** triages first (`set_triage`) and only fixes when the task is MINOR
  and the project's mode allows it. Otherwise it escalates or asks a question.
- **Safety net** ([src/lib/agent/runs.ts](../src/lib/agent/runs.ts)): whatever
  Claude did or didn't do, the worker's report moves the card and hands the
  task to the project's escalation person once the agent's part is over.

### Modes (per project)

| Mode | What the agent does |
|---|---|
| `OFF` | Nothing. |
| `TRIAGE_ONLY` | Shadow mode. Triages, then hands the task to a person, who records whether they agree (`PATCH /api/tasks/:id/agent`). |
| `FIX` | Minor tasks: fix, PR against `dev`, hand to a person to review and merge. |
| `AUTO_MERGE` | As `FIX`. TaskFlow merging when the merge policy passes is Phase 3 and not built yet. |

### Run outcomes

| Status | Meaning | Who has the task afterwards |
|---|---|---|
| `TRIAGED` | Shadow-mode triage done | escalation person |
| `PR_OPENED` | Fixed, PR open | escalation person (to review) |
| `ESCALATED` | Medium/major, analysis posted | escalation person |
| `NEEDS_INFO` | Asked the reporter a question | the agent (re-run after the reply) |
| `FAILED` / `TIMED_OUT` | Something broke | escalation person |
| `LIMIT_REACHED` | Claude subscription limit hit | the agent (re-run after the reset) |

Re-run a task with `POST /api/tasks/:id/agent`. Live runs older than
`AGENT_STALE_RUN_MINUTES` (120) are written off as `TIMED_OUT`, so a lost job
never blocks a task.

## Guard rails

- **Agents are MCP-only.** `kind = AGENT` users get a banned web login, and
  `requireMember` refuses them on every REST route, which keeps them away from
  the vault even though they are project editors.
- **Never admin.** A database check constraint (`User_agent_not_admin`).
- **Client text is data.** The prompt doesn't include the ticket; Claude reads
  it over MCP and is told it never changes the rules.
- **Claude Code allow list.** Only git, package scripts, file edits,
  `gh pr create/view` and TaskFlow's MCP tools. No web, `curl`, `gh api`,
  force push or `gh pr merge`. Anything else is refused, because nobody is
  there to approve it.
- **Repo owner allow list** on the worker (`ALLOWED_REPO_OWNERS`).
- **The agent can't merge.** Branch protection on `dev` and `main` must
  require a PR. This needs a public repo, or GitHub Pro/Team for private ones.
- **No real databases.** The prompt allows a throwaway local database of the
  project's engine only.

## Setup

### 1. TaskFlow

1. Apply [the migration](../supabase/migrations/20261130120000_taskflow_coding_agent.sql)
   to Supabase (after all earlier ones).
2. Set `AGENT_DISPATCH_URL`, `AGENT_DISPATCH_SECRET` and `AGENT_WORKER_SECRET`
   (see `.env.example`). On Cloudflare: `wrangler secret put <NAME>` for each.
3. Create the agent account (prints its MCP token once):

   ```bash
   SUPABASE_SERVICE_ROLE_KEY=... npm run agent:create -- \
     --email claude-demo@coldocean.io --name "Claude · Demo" --project "Agent Demo"
   ```

4. Configure the project's agent (as an admin, with your session cookie, or
   from the browser console on TaskFlow):

   ```js
   await fetch(`/api/projects/${PROJECT_ID}/agent`, {
     method: "PUT",
     headers: { "content-type": "application/json" },
     body: JSON.stringify({
       agentEmail: "claude-demo@coldocean.io",
       mode: "TRIAGE_ONLY",
       repoUrl: "https://github.com/sumitgoyal-coldocean/taskflow-agent-demo",
       baseBranch: "dev",
       testCommand: "npm test",
       lintCommand: "npm run lint",
       buildCommand: "npm run build",
       database: "NONE",
       blockedPaths: ["src/payments/**", ".github/**", "package.json"],
       maxDiffLines: 150,
       escalateToEmail: "you@coldocean.io",
       instructions: "Read CLAUDE.md first. Money is shown in Indian rupees.",
     }),
   }).then((r) => r.json());
   ```

### 2. Agent VM

See [agent-worker/README.md](../agent-worker/README.md). In short: Linux, Node
20+, git, `gh` signed in as a GitHub account with write access to the client
repos, Claude Code signed in, `agents.json` with the agent's token, and
`npm start`.

### 3. n8n (optional)

Webhook node (POST, header auth) → HTTP Request node: POST
`http://<worker>:8787/jobs`, header `Authorization: Bearer <AGENT_DISPATCH_SECRET>`,
body = the incoming JSON. Point `AGENT_DISPATCH_URL` at the webhook. To test
without n8n, point `AGENT_DISPATCH_URL` straight at the worker's `/jobs`.

## Demo tickets

Create a project "Agent Demo" in TaskFlow, connect it to
[taskflow-agent-demo](https://github.com/sumitgoyal-coldocean/taskflow-agent-demo),
and file these as tasks written the way a client would write them. Then assign
each one to the agent.

| # | Ticket (as the client writes it) | Expected triage | Expected outcome |
|---|---|---|---|
| 1 | "The order button says **Sumbit order**, please fix the spelling" | MINOR · BUG | PR fixing `public/index.html` |
| 2 | "Gain % is wrong. I bought TCS at 3200 and it's at 3850, that's about 20%, but it shows 16.88%" | MINOR · BUG | PR fixing `gainPercent` (divides by value, not cost), with a test |
| 3 | "Amounts look weird, it shows ₹38500 instead of ₹38,500.00" | MINOR · BUG | PR fixing `formatINR` to Indian grouping and 2 decimals, with a test |
| 4 | "Checkout is charging way too much tax on my orders" | MAJOR · BUG | ESCALATED. GST is charged on the order value instead of the brokerage, in `src/payments/` (blocked) |
| 5 | "Can we filter holdings by sector?" | MEDIUM · FEATURE | ESCALATED with an approach |
| 6 | "The page is not working" | NEEDS_INFO | One specific question back to the reporter |

Start in `TRIAGE_ONLY` and check all six triages, then switch to `FIX` and
re-run 1–3.

## Phase plan

| Phase | Scope | State |
|---|---|---|
| **1. Foundation** | Agent users, project agent settings, triage + runs tables, assignment-triggered dispatch, worker callback API, `get_agent_brief` / `set_triage` MCP tools, agent worker, demo repo | **Built** (this change) |
| **2. Shadow mode live** | Deploy migration + env, VM set up, n8n wiring, demo tickets through `TRIAGE_ONLY`, then Stockify in shadow mode. UI: agent badge, triage panel with agree/disagree on the task page, agent settings screen | Next |
| **3. Fix + merge policy** | `FIX` mode on demo then Stockify. Merge policy in TaskFlow (CI green, diff size, blocked paths, minor only) and auto-merge to `dev` via a GitHub App for `AUTO_MERGE` | |
| **4. Client channel** | DoubleTick webhook → structured ticket (phone number → client → project), "needs info" questions and "fixed on dev, please re-test" replies through DoubleTick, client replies reopening tasks | |
| **5. Metrics + more sources** | Dashboard (time to triage/fix, solve rate, triage accuracy, reopen rate, per project), Slack/email escalations, QA-bot and weekly security-scan tickets, more clients | |
