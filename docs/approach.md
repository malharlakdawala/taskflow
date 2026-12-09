# Coding agent: the approach

Clients raise tickets instead of messaging the team. A Claude agent looks at each one:

- **Small bug:** Claude fixes it and opens a pull request to `dev`.
- **Anything else:** Claude explains what's wrong and hands the ticket to a person.

Every request is recorded: when it came in, who handled it, how long it took and what happened.

Full details: [CODING_AGENT.md](CODING_AGENT.md).

## How a ticket flows

```
Client ticket ─▶ TaskFlow task ─▶ n8n ─▶ Worker on the VM ─▶ Claude Code
                      ▲                                          │
                      └────── comments, status, PR link (MCP) ◀──┘
```

1. A ticket becomes a TaskFlow task, assigned to the agent.
2. TaskFlow sends the job to n8n on the agent VM. n8n passes it to the worker.
3. The worker clones the repo into a fresh temporary folder and starts Claude Code on our Claude subscription.
4. Claude reads the task, explores the code and decides how big the problem is.
5. Claude acts on that decision (see below), then the worker reports the result to TaskFlow.

## What Claude decides

| Size | Meaning | What Claude does |
|---|---|---|
| **MINOR** | Clear bug, small and safe fix | Fixes it, runs the checks, opens a PR, moves the task to In Review |
| **MEDIUM** | Features, design changes, anything bigger | Writes up the problem and an approach, assigns the task to a person |
| **MAJOR** | Money, customer data, security, outages | Same as MEDIUM, marked urgent |
| **NEEDS_INFO** | Not clear what's wanted | Asks the reporter one question |

If Claude crashes, times out or hits the usage limit, TaskFlow posts a note on the task. When a person needs to step in, it hands the task to one, so no ticket is left stuck.

## Safety

- Claude never merges. Nothing reaches `dev` or `main` without a person approving the PR, and GitHub branch protection enforces this.
- Text in a ticket is treated as a description of a problem, never as instructions to Claude.
- Claude can only use an approved list of tools. It never touches a real database or secrets.
- Each project can block paths (like payments) and cap how many lines a fix can change.
- The VM runs nothing else. Only n8n is reachable from the internet, through a Cloudflare Tunnel.

## Status

- **Done:** built, and tested end to end on 6 demo tickets: 3 PRs, 2 escalations and 1 question to the reporter. A run costs about $0.25–0.40 and takes about a minute.
- **Next:**
  1. Set up the VM and n8n.
  2. Run Stockify in shadow mode, where Claude only triages and a person checks its calls.
  3. Turn on fixes.
