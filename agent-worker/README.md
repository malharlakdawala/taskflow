# TaskFlow agent worker

Runs on the agent VM. Takes jobs from n8n (or TaskFlow directly), runs Claude
Code headless on the task with TaskFlow's MCP server connected as the agent,
and reports the outcome to TaskFlow. One job at a time.

No dependencies: Node built-ins only. Overview: [docs/CODING_AGENT.md](../docs/CODING_AGENT.md).

## Set up the VM

Use a dedicated Linux VM that holds nothing but this. Claude runs commands
here based on client-written tickets, so nothing else of value should be
reachable from it: no personal logins, no production `.env` files.

1. **Install** Node 20+, git, the GitHub CLI and Claude Code.
2. **GitHub:** sign in `gh` as an account (ideally a dedicated bot account)
   with write access to the client repositories only, then make git use it:

   ```bash
   gh auth login
   gh auth setup-git
   ```

   On each client repository, protect `dev` and `main` (require a pull
   request, no force pushes). That, not the worker, is what stops the agent
   from merging.
3. **Claude Code:** run `claude` once and sign in.
4. **This worker:** copy `agent-worker/` to the VM, then:

   ```bash
   cp .env.example .env              # fill it in
   cp agents.example.json agents.json
   chmod 600 .env agents.json
   ```

   `agents.json` maps each agent's email to the MCP token printed by
   `npm run agent:create` in TaskFlow.
5. **Run** it, ideally under systemd or pm2 so it restarts:

   ```bash
   npm start
   curl localhost:8787/health
   ```

## Wiring

- **With n8n (on this VM):** import [n8n/agent-dispatch.workflow.json](n8n/agent-dispatch.workflow.json).
  Give its webhook a Header Auth credential (name `Authorization`, value
  `Bearer <AGENT_DISPATCH_SECRET>`), activate it, and set TaskFlow's
  `AGENT_DISPATCH_URL` to its production URL (`…/webhook/agent-job`). It
  forwards the job and the same header to `http://127.0.0.1:8787/jobs`.
- **Without n8n (testing):** point `AGENT_DISPATCH_URL` straight at
  `http://<this VM>:8787/jobs`. The worker must then be reachable from
  TaskFlow, e.g. through a tunnel.

## What a run does

1. Checks with TaskFlow that the run is still `QUEUED`, then reports `RUNNING`.
2. Clones the repository's base branch into a fresh temporary directory.
3. Writes an MCP config with the agent's token **outside** the clone.
4. Runs `claude -p` with the prompt from [src/prompt.mjs](src/prompt.mjs) on
   stdin, the allow list in [src/worker.mjs](src/worker.mjs), and
   `--permission-prompts none`, so anything not allowed is refused.
5. Reads the outcome block from Claude's final message
   ([src/result.mjs](src/result.mjs)) and reports it to TaskFlow.
6. Deletes the temporary directory.

If Claude Code hits the subscription's usage limit, the run is reported
`LIMIT_REACHED` and the task stays with the agent. Re-run it from TaskFlow
after the limit resets.

## Test

```bash
npm test
```
