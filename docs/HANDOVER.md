# Handover: the AI client-issue pipeline (full knowledge transfer)

Written 16 Dec 2026 for the engineer who takes this over. It says what the
system is, how it works end to end, where everything lives, how to run it day to
day, how to fix it when it breaks, and exactly what is **not yet proven**. It
contains names of secrets, never their values.

Read this first, then [DEVIN.md](DEVIN.md), [INTAKE.md](INTAKE.md),
[CODING_AGENT.md](CODING_AGENT.md), [CLIENT_PORTAL.md](CLIENT_PORTAL.md) and
[SLACK.md](SLACK.md) for the detail of each part.

---

## 1. What this is

TaskFlow is the team's task tracker (Next.js 16, Prisma 7 on Cloudflare D1,
deployed to Cloudflare Workers with OpenNext, Supabase for sign-in). On top of it
we built a **client issue pipeline**:

1. A client reports a problem on a public form (no account needed).
2. The report becomes a ticket in the right project (an "area": **MLD** or
   **US Private Equity**).
3. An AI agent (**Devin**, via its API) looks at it and does one of four things:
   - makes a **small, safe fix** and opens a pull request to the `dev` branch;
   - asks the client **one plain question**;
   - **hands it to a person** (Arpit) when it is bigger or a design decision;
   - **fails**, which also hands it to a person.
4. The client gets **plain-language updates** (never code or jargon), by email and
   on a status page. The team gets **Slack messages** for the whole lifecycle.
5. A **person reviews and merges** the PR. The dev site deploys. A person checks
   it and marks the ticket Done.

Nothing reaches a client's live site without a person merging. The agent never
merges. That is the central safety rule; keep it.

## 2. Current state (16 Dec 2026)

| Thing | State |
|---|---|
| Code | Branch `feature/client-portal-agent`, **PR #47 is not merged to `main`**. What is deployed is built from this branch. Latest commit `510f05e`. |
| Live site | `taskflow.coldocean.io` (Cloudflare Worker `taskflow`). Version `6b51a503-81ab-4bd1-bc91-ad18f8dd51e3`. Rollback: `npx wrangler rollback b25a91ce-11e3-4610-936c-0f78614c5892` |
| Database | Cloudflare D1 `taskflow` (id `5c136d0f-e9eb-4c75-975f-eede37861aca`). Migrations 0001 to 0006 applied. |
| Areas | MLD (project `a19d7bdd-6a80-4412-a18f-d43996db082d`) and US Private Equity (project `23940549-0093-4cb5-bbc5-4c7f4e9cb8cf`). **Both: engine DEVIN, mode FIX, base branch `dev`**, repo `malharlakdawala/stockify-products`. |
| Cron | `30 2 * * *` daily digest; `*/2 * * * *` Devin poll. |
| Claude VM worker | Still in the repo (`agent-worker/`) but **no longer used**: both areas run on Devin. It was dropped because running Claude unattended on a subscription risks the account being banned (Anthropic's terms want API-key auth for automated use). Do not switch an area back to it without an API-key setup. |

### Proven on the live site
- Report form to ticket, client messages, Slack at each step.
- Devin triage only (US Private Equity, a vague "cramped on phone" report): handed
  to a person with sensible notes.
- Devin fix mode: an exact tweak produced a correct one-line PR to `dev` (#242),
  with a good description, in about 6.5 minutes. The ticket moved to In Review.
- Handing a ticket back to the agent from the task screen (AI agent panel).

### NOT proven yet (test these before relying on them)
1. **Merge, deploy and Done tracking with a Devin PR.** PR merge and dev-deploy
   webhooks were proven with the older Claude-worker PRs, not with a Devin PR.
   Merge #242 into `dev`, then check the ticket records "merged" and "deployed"
   and Slack posts both. Revert the change afterwards.
2. **MLD on Devin.** Both areas share the code path, but no MLD ticket has run on
   Devin yet. Send one exact-tweak MLD ticket.
3. **Devin's cost.** The API reports 0 ACUs and the consumption endpoint is
   Enterprise-only, so cost can only be read on Devin's usage page. Each session is
   capped at `DEVIN_MAX_ACU` (default 5). Check the page after the first real week.
4. **A client replying to the agent's question** does **not** re-run the agent
   automatically. A person presses "Run the agent again" in the task's AI agent
   panel. (The new session gets the full client-visible thread.)

## 3. How it works, end to end

```
client form ─▶ /api/intake ─▶ Task + client "received" comment
                                   │ routeNewTicket (src/lib/portal/triage.ts)
                                   ▼
                      startAgentRun (src/lib/agent/dispatch.ts)
                      ├─ engine DEVIN ─▶ dispatchToDevin ─▶ Devin v3 API session
                      └─ engine CLAUDE_WORKER ─▶ signed job to VM (legacy)
                                   │
   cron */2 ─▶ /api/cron/agent-poll ─▶ pollDevinRuns ─▶ judgeSession ─▶ applyResult
                                   │
                                   ▼
        applyRunReport (src/lib/agent/runs.ts): status, comments, Slack,
        hand to a person, client message
                                   │
   GitHub webhook (PR merged, deployment_status, workflow_run "Deploy dev")
                                   ▼
        src/lib/github/handle.ts: record merged / deployed on the ticket
```

### 3.1 Intake (`src/lib/intake/*`, `src/app/report/*`, `src/app/api/intake/*`)
- One shared public form per client. The link is a secret key in the URL. Find it
  in **Settings → Report forms**. Do not paste it into docs or tickets.
- The client picks the **area**; the area decides the project and its agent
  settings. A status page (`/report/status/<key>`) lets them see updates and reply.
- Reports can carry screenshots. They are stored and also sent to Devin as
  attachments (uploaded to Devin, then referenced by URL).
- Plus-addresses like `team+something@coldocean.io` were used for test reporters.

### 3.2 Routing and the agent user
- `routeNewTicket` assigns the new ticket to the project's **agent user** (named
  "Assistant"), posts the client's "we received it" note, sends the Slack
  "New issue" message and starts the run.
- The agent user is shared by both areas. Its name shows in Slack as "With:".

### 3.3 The Devin engine (`src/lib/agent/devin.ts`, `devin-logic.ts`)
- `dispatchToDevin`: builds a prompt, uploads attachments, `POST /v3/organizations/{org}/sessions`
  with title, tags, `max_acu_limit`, a **structured output schema** and
  `structured_output_required`. Stores `externalId` / `externalUrl` and the branch
  `agent/task-<first 8 of task id>` on the run, then reports RUNNING.
- The prompt (`buildDevinPrompt`) fences the untrusted ticket text in tags, gives
  a size rubric (MINOR / MEDIUM / MAJOR / NEEDS_INFO), the exact steps for fix
  mode (smallest clean change, run checks, push the branch, open a PR against the
  base branch, report PR_OPENED), when to escalate, and the output contract.
- There are **no Devin webhooks**, so we **poll**: Cloudflare cron every 2 minutes
  calls `/api/cron/agent-poll` (bearer `CRON_SECRET`), which runs `pollDevinRuns`
  (up to 10 live Devin runs per tick).
- `judgeSession` decides per session: final result, failed, or keep waiting.
  **Important rule learned live:** Devin also writes its structured output as a
  *progress checkpoint* while still working. In fix modes, a `TRIAGED` result with
  the session still `running / working` is a checkpoint, so we keep waiting.
  (Bug fixed in `510f05e`; unit tests in `devin-logic.test.ts`.) A run with no
  result after `DEVIN_MAX_MINUTES` (default 60) is failed.
- `applyResult` upserts the triage, posts the internal note, and reports one of
  PR_OPENED / ESCALATED / NEEDS_INFO / TRIAGED / FAILED through `applyRunReport`.

### 3.4 Reporting and hand-over (`src/lib/agent/runs.ts`)
- `applyRunReport` sets the run status and times, moves the task to **In Review**
  on PR_OPENED, assigns it to the **escalate-to person** (Arpit) for
  PR_OPENED / ESCALATED / TRIAGED / FAILED, posts the internal and client notes,
  and sends Slack. Only if the ticket is still with the agent does it reassign.
- Client wording lives in `src/lib/portal/messages.ts` (plain language, tested).

### 3.5 Task screen: AI agent panel (`src/components/tasks/agent-panel.tsx`)
- Shows triage (size, type, confidence, the agent's notes), run status, PR link,
  Devin session link, errors, and "Is this assessment right? Yes/No".
- **Run the agent again / Hand to the agent** calls `POST /api/tasks/[id]/agent`:
  it reassigns the ticket to the project's agent and starts a run; if the run is
  refused it gives the ticket back. Needs EDITOR on the project. Refuses if the
  agent mode is OFF.
- `GET /api/tasks/[id]/agent` returns triage, runs and `agent` settings;
  `PATCH` records the Yes/No verdict.

### 3.6 GitHub webhook (`src/app/api/github/webhook`, `src/lib/github/*`)
- Signed with `GITHUB_WEBHOOK_SECRET`. Handles `pull_request` merged,
  `deployment_status`, and `workflow_run` for the "Deploy dev" workflow.
- Maps a PR to its ticket by branch `agent/task-<8hex>`, a task link in the PR
  body, or the PR URL stored on the run.
- On merge: records "merged" and tells the client. On dev deploy: records
  "deployed" and posts the "check it on dev" note. A person then verifies and
  marks Done.

### 3.7 Slack (`src/lib/slack/*`, [SLACK.md](SLACK.md))
Messages for: reported, working, PR opened (with a review button), handed to a
person, needs info, failed, merged, deployed, done. Only `hooks.slack.com` URLs
are accepted. One incoming webhook (`SLACK_WEBHOOK_URL`) for everything today.

### 3.8 Per-area settings (Settings → Report forms → AI agent)
`src/components/settings/area-agent.tsx`, API `src/app/api/projects/[id]/agent`:
- **Who does the work:** Devin (default) or Claude agent on our VM (legacy).
- **Mode:** Off / Triage only / Fix / Auto-merge. The server **refuses Fix and
  Auto-merge when the base branch is `main`, `master`, `production` or `prod`.**
- Repo URL, base branch, install/build/test/lint commands, blocked paths
  (default `.github/**`, `.env*`, `**/*.sql`), max diff lines, who to hand to,
  and free-text instructions given to the agent.

## 4. Safety design (do not weaken)
- Untrusted ticket text is fenced and the agent is told it is data, not orders.
- PR URLs are accepted only if they are in the project's own repo.
- Enumerated fields are validated; anything unexpected fails the run.
- Fix / auto-merge cannot target main / master / production / prod.
- Blocked paths and a max diff size are in the prompt and settings.
- Only **client-visible** comments are sent to Devin when a run is repeated.
- Humans merge. Branch protection on the client repos should also require a PR
  and forbid force-pushes (see `VM_SETUP.md`).
- Devin runs under a **service user** with a `cog_` key (the supported way for
  automation, per Devin's docs). Keep its role minimal.

## 5. Where everything lives

| What | Where |
|---|---|
| Code | `github.com/malharlakdawala/taskflow`, branch `feature/client-portal-agent`, PR #47 |
| Client code the agent edits | `github.com/malharlakdawala/stockify-products`, base `dev` |
| Prod DB | Cloudflare D1 `taskflow` |
| Demo DB (test) | D1 `taskflow-demo`, config `wrangler.demo.jsonc` via env `TASKFLOW_WRANGLER_CONFIG` |
| Migrations | `migrations/0001..0006` (apply with `wrangler d1 execute taskflow --remote --file ...`) |
| Worker entry / cron | `custom-worker.ts`, `wrangler.jsonc` |
| Doppler | Project **`agent-ticketing`** (configs `dev`, `prd`): holds `DEVIN_API_KEY` only so far |
| Devin | Org `org-a600ecbcc13841a8be789488ab7dd13b`, service user "claude" |

### Secrets (names only; values are in Cloudflare / Doppler)
Worker secrets: `DEVIN_API_KEY`, `SLACK_WEBHOOK_URL`, `CRON_SECRET`,
`GITHUB_WEBHOOK_SECRET`, `AGENT_DISPATCH_URL` / `AGENT_DISPATCH_SECRET` /
`AGENT_WORKER_SECRET` (legacy VM only), `BREVO_API_KEY` (email),
`VAULT_ENCRYPTION_KEY`, Supabase URL/anon key, `SENTRY_DSN`, `HEALTH_TOKEN`.
Optional tuning: `DEVIN_ORG_ID` (otherwise resolved from the key), `DEVIN_MAX_ACU`
(default 5), `DEVIN_MAX_MINUTES` (default 60), `AGENT_STALE_RUN_MINUTES`,
`GITHUB_DEV_ENVIRONMENTS`. Set one with
`echo -n VALUE | npx wrangler secret put NAME` from the repo root.

## 6. Day-one checklist for the new engineer
1. **Access:** Cloudflare (worker + D1), GitHub (`taskflow`, `stockify-products`,
   with the account connected in Devin), Devin (org + service users), Doppler
   (`agent-ticketing`), Slack incoming-webhook owner, Supabase, Brevo.
2. Clone the repo, `git checkout feature/client-portal-agent`, `npm ci`,
   `npx prisma generate`, `npm run test:unit` (31 tests should pass).
3. Read the files in section 3 in that order. `devin-logic.ts` and `runs.ts` are
   the heart.
4. Log in to the live site, open a ticket from the board, find the **AI agent**
   panel, and read a finished run.
5. Do the "not proven" tests in section 2.

## 7. Running it day to day
- **Watch Slack or the board** for tickets handed to you ("Handed over", "PR
  opened", "Failed", "Needs info").
- **PR opened:** open the PR from the AI agent panel, review as normal, merge into
  `dev`, check the dev site, mark the ticket Done.
- **Handed over:** read the agent's notes (panel, "Show the agent's notes"), decide,
  fix yourself or reply to the client. Mark the assessment Yes/No (it improves
  our view of triage quality).
- **Client replied to a question:** press **Run the agent again**.
- **Change an area's mode/engine:** Settings → Report forms → the area's AI agent
  panel. Or, in an emergency, in the database:
  `update ProjectAgentSettings set mode='OFF' where projectId='...'`.

### Useful queries (run with `npx wrangler d1 execute taskflow --remote --command "..."`)
```
-- latest runs
select id, engine, mode, status, externalUrl, prUrl, error, queuedAt from AgentRun order by queuedAt desc limit 10;
-- what each area is set to
select projectId, mode, engine, baseBranch from ProjectAgentSettings;
-- a ticket's comments
select content, clientVisible from Comment where taskId='<id>' order by createdAt;
```
Look at the Devin session itself with the run's `externalUrl`, or via
`GET https://api.devin.ai/v3/organizations/<org>/sessions/<externalId>` with the
service key.

## 8. Troubleshooting

| Symptom | Check / fix |
|---|---|
| Run stays QUEUED / no session | `AgentRun.error`; `DEVIN_API_KEY` valid? `DEVIN_ORG_ID`? Devin session cap? Re-run from the panel. |
| Run stays RUNNING long | Is the `*/2` cron registered (Cloudflare → Triggers)? Does the poll return 401 only for bad bearer? Open the Devin session. After `DEVIN_MAX_MINUTES` it fails by itself. Runs queued/running beyond `AGENT_STALE_RUN_MINUTES` are written off on the next run. |
| Run closed too early as TRIAGED, Devin still working | The checkpoint rule in `judgeSession` (fixed in `510f05e`). If seen again, check `statusDetail` values Devin uses. |
| PR opened but ticket not updated | The PR must be in the project's repo; branch must be `agent/task-<8>`. |
| Merge/deploy not recorded | GitHub webhook delivery log; `GITHUB_WEBHOOK_SECRET`; the "Deploy dev" workflow name in `src/lib/github/events.ts`. |
| No Slack messages | `SLACK_WEBHOOK_URL` set? URL must be `hooks.slack.com`. |
| Slack shows wrong "With:" | It is the ticket assignee (the shared agent user, "Assistant"). |
| Client got no email | Brevo key / sender; check email logs. |
| Deploy shows a type error locally but passes in CI (or the reverse) | Run `npx prisma generate` first; the client must match the schema. |

## 9. Deploying
The usual sequence (the VM Claude kept notes; confirm them with the previous
operator before the first deploy):
1. Pull the branch, `npx prisma generate`, `npm run test:unit`.
2. Build with the **live public values** (they must match the live site), run the
   build for Cloudflare (OpenNext), try it locally in workerd, then
   `npx wrangler deploy`. Record the new version id and the previous one for
   rollback.
3. Migrations: apply new SQL files to D1 with
   `wrangler d1 execute taskflow --remote --file migrations/000X_*.sql`, **before**
   deploying code that uses them, and add the row to `d1_migrations`.
4. After deploy: `/login` returns 200, `/` redirects to sign-in, the cron and
   agent API routes return 401 without credentials, both cron schedules listed.

### D1 gotchas
- No multi-statement transactions; migrations are **ADD COLUMN only**.
- Timestamps must be ISO text. When inserting by hand use
  `strftime('%Y-%m-%dT%H:%M:%f','now')||'+00:00'`.
- On Windows: run `wrangler` from the repo root with `CI=1`; files are CRLF, so
  scripted edits must handle line endings.

## 10. Open items and cleanup (in priority order)
1. **Merge PR #47 into `main`** so `main` matches what is running.
2. **Rotate keys:** the Supabase keys that were pasted into a chat earlier, and the
   Devin key (it is also in plaintext in `D:\dev\ticketing\.env` on the previous
   engineer's machine; Doppler `agent-ticketing` now holds a copy). To rotate the
   Devin key: new key in Doppler and in the worker, then revoke the old one. Also
   check the Devin service user's role is minimal.
3. Prove merge/deploy tracking and an MLD run (section 2).
4. Check Devin's usage page after a week and tune `DEVIN_MAX_ACU`.
5. **Test leftovers to clean up:** test tickets and test users (plus-addresses),
   open test PRs #239 and #242 on `stockify-products` (close or revert), and test
   PRs #6 to #9 in `stockify-agent-eval`.
6. Add the other live secrets to Doppler `agent-ticketing`, so there is one place.
7. Slack: one channel for everything today; per-product channels are an option.
8. Ideas later: auto re-run when a client answers; a cheap "decide first" model
   gate to skip Devin on trivial tickets (an Ollama key exists); US Private Equity
   and MLD auto-merge only after weeks of clean Fix runs.

## 11. Decisions already made (do not re-open without reason)
- **No Claude subscription for unattended use.** Automated agents use API keys.
- **Devin** via its service-user API; Codex was tested and is not an option on a
  ChatGPT Plus plan (no documented API).
- **Humans merge**; Fix mode opens PRs to `dev` only; auto-merge stays off for now.
- Live production-affecting changes (settings, deploys, DB) need an explicit
  go-ahead from the product owner.

## 12. Glossary
- **Area:** a client-facing product (MLD, US Private Equity) mapped to a project.
- **Run (`AgentRun`):** one attempt by the agent on one ticket. Statuses: QUEUED,
  RUNNING, TRIAGED, PR_OPENED, ESCALATED, NEEDS_INFO, FAILED, LIMIT_REACHED,
  TIMED_OUT, CANCELLED.
- **Triage (`TaskTriage`):** the agent's size (MINOR/MEDIUM/MAJOR), type and
  confidence for a ticket, plus the human's Yes/No verdict.
- **ACU:** Devin's usage unit.
- **Engine:** who does the work for an area: `DEVIN` or `CLAUDE_WORKER`.
