# The Devin engine

A project's agent can be run by **Devin** instead of the Claude worker on the agent VM. Everything around it is the same: the report form, routing, the client updates, Slack, the GitHub webhook, and a person approving and merging every PR. Only who does the work changes.

## Why

Devin is a hosted agent with its own sandbox and its own billing, started through an API. Nothing runs on our VM and no personal subscription login is involved.

## How a ticket flows

1. A report is assigned to the project's agent account (as before).
2. `startAgentRun` sees the project's **engine** is Devin and calls `dispatchToDevin`: it uploads the ticket's screenshots, then creates a Devin session with the ticket, the product's rules and notes, the checks to run, and a strict result format. The run is recorded (with the session id and link) and Slack hears "the agent is working on it".
3. A Cron Trigger calls `/api/cron/agent-poll` every 2 minutes (Devin has no webhook for "finished"). When the session has handed back its structured result, TaskFlow applies it through the same `applyRunReport` the Claude worker uses:
   - **PR opened** → ticket to In Review, client told a fix is being tested, Slack "PR ready for review", PR linked.
   - **Escalated** → internal handover note, ticket to the escalation person, client told a team member has it.
   - **Needs info** → one plain question posted to the client.
   - **Triaged** (triage-only mode) → triage recorded, handed over.
   - Anything unusable or any Devin error/limit/timeout → **Failed**, handed to a person.
4. The existing GitHub webhook records the merge and the dev deploy as before. A PR is matched to its ticket by the branch `agent/task-<id>`, the task link in its body, or (fallback) the URL Devin reported.

TaskFlow does not trust Devin's output blindly: a PR is only accepted if it is in the project's own repository, enums are checked, and malformed output becomes a failed run for a person.

## Set up (once)

1. In Devin, create a **service user** and an API key. Connect Devin's GitHub integration to the repositories it should work on (only those).
2. Store the key as a secret on the worker: `npx wrangler secret put DEVIN_API_KEY`. Optional: `DEVIN_ORG_ID` (otherwise read from the key), `DEVIN_MAX_ACU` (cap per session, default 5), `DEVIN_MAX_MINUTES` (give up after, default 60).
3. Apply `migrations/0006_agent_engine.sql` and deploy (the deploy adds the 2-minute cron trigger).
4. In **Settings → Report forms**, open an area's **AI agent** panel, set **Who does the work** to Devin, and save. Start in **Triage only**.

## Per project

`engine` is per project, so MLD can use Devin while another product still uses the Claude worker, and an area can be switched back in one click.

## Limits to know

- Results arrive up to 2 minutes after Devin finishes (polling).
- Devin's usage is measured in ACUs on its own plan; the API does not report cost on non-Enterprise plans, so read it from Devin's usage page. Each session is capped by `DEVIN_MAX_ACU`.
- A client's reply to a question does not restart the run by itself (same as the Claude engine). Re-run from the ticket; the new session is given the conversation so far.
- The ticket text is handed to a third party (Devin); internal comments are never sent, only client-visible ones.
