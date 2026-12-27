# Client portal

Clients raise requests in a small portal at `/portal`. Claude triages each one.
A clear, small bug goes to the coding agent; everything else goes to a person.
Every step posts a plain-language comment the client can read. The client never
sees TaskFlow itself.

```
client raises a request ─▶ task in their project (createdBy = client)
                              │  after the response:
                              ▼
                         triageNewTicket  (src/lib/portal/triage.ts)
                              │  priority LOW/MEDIUM/HIGH/URGENT, size, type, confidence
              ┌───────────────┴────────────────┐
   MINOR + confident + not urgent        anything else
   + project agent mode FIX/AUTO_MERGE
              │                                 │
   assigned to the coding agent         assigned to a person
   (starts an AgentRun)                 (escalation contact → project editor → admin)
              │                                 │
              └───── TaskFlow's usual assignment email ─────▶ Arpit / Sumit
                              │
              status changes post a client-visible comment + email:
              In progress → "We have started…"
              In review   → "A fix is ready and our team is testing it…"
              Done        → "This is done. Reply here to reopen."
```

## What a client can and cannot do

| | |
|---|---|
| Sign in | Invited by an admin (Settings → Members → Invite → **Client**, pick a project). |
| See | Only tickets **they raised**, in a project they belong to, and only comments marked client-visible. Status is shown in their words (Received / In progress / Being tested / Done). |
| Do | Raise a request, reply on their own request. A reply on a Done ticket reopens it. |
| Never | The board, list, calendar, projects, vault, settings, other people's tickets, internal comments, assignees, triage notes, agent runs, attachments, the MCP endpoint. |

**Enforcement is deny-by-default.** `requireMember` (the guard at the top of every
existing API route) refuses `CLIENT` accounts, and the dashboard layout redirects
them to `/portal`. The only routes a client can reach are `/api/portal/*`, which
call `requireClient` and filter every query with `clientTicketsWhere` (their own
tickets, in a project they still belong to). Responses are built field by field
in `src/lib/portal/serialize.ts`, so a column added to `Task` later stays hidden
from clients until someone chooses to expose it.

## Who hears what

- **Team comments are internal by default.** On a client's ticket the comment box
  has "Also send to the client". Comments the client can read are badged
  "Client can see".
- Internal comments and field edits never email the client (`interestedIn` skips
  `CLIENT` recipients). They get one email per client-visible comment, linking to
  their ticket page.
- The assignee gets TaskFlow's normal assignment and comment emails, including
  when the client replies.
- The coding agent's `add_comment` takes `for_client: true` for anything meant
  for the client (for example a question). Its status moves are announced to the
  client by TaskFlow, not by Claude.

## Setup

1. Apply the migration: `npx wrangler d1 migrations apply taskflow --remote`
   (`migrations/0003_client_portal_and_agent.sql`: agent tables, `User.kind`,
   `Comment.clientVisible`, `Invitation.projectId`, `CLIENT` role).
2. Set `OLLAMA_API_KEY` for triage. Without it every ticket still reaches a person
   at MEDIUM priority and the client is still acknowledged.
3. For the coding agent follow [CODING_AGENT.md](CODING_AGENT.md): create the agent
   (`npm run agent:create`), then `PUT /api/projects/<id>/agent` with `escalateToEmail`
   set to whoever should receive tickets the agent does not take. **Set this for
   every project with clients**; otherwise tickets go to the oldest human editor.
4. Invite the client as **Client** on their project.

## Not built yet

- **Merge and deploy to dev.** The agent opens a PR against `dev`. Merging it and
  deploying the dev site is still a person (or the repo's own CI on merge to
  `dev`). Today the ticket sits In review ("being tested") until someone moves it
  to Done. `AUTO_MERGE` in `docs/CODING_AGENT.md` is Phase 3 and unbuilt.
- Screenshots and attachments from the client.
- A client-facing dev preview link on the ticket.
- Per-person routing (for example Arpit for design, Sumit for backend). Today it is
  one escalation contact per project.
