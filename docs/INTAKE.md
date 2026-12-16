# Public issue intake

Clients report an issue through a public form (or a webhook), with screenshots.
No login. Each report goes straight to the coding agent of the project (the
"area") the reporter picked. See [CODING_AGENT.md](CODING_AGENT.md) for what the
agent does with it and [CLIENT_PORTAL.md](CLIENT_PORTAL.md) for the optional
login portal.

```
client ─▶ /report/<key>  (form: area, name, email, issue, screenshots)
      or  POST /api/intake/<key>  (webhook: multipart, or JSON with base64 files)
              │
              ▼
   ticket in the chosen project, files stored, a GUEST user as its author
              │  assigned to that project's coding agent (when its mode is not OFF)
              ▼
   agent run: worker fetches the screenshots, Claude Code reads them and the repo
              │
      fix ─▶ PR to `dev` ───────┐
      question ─▶ asked to the reporter (for_client comment)
      too big / unclear ─▶ written up and assigned to the project's escalation person
              │
   reporter gets plain-language emails, each with their private status link
```

No person is in the loop on a normal ticket. A person is involved when the agent
hands a ticket over, fails, times out, or the project has no agent switched on
(then the ticket goes to the project's escalation contact).

## Setting it up (admin)

1. Settings → **Report forms** → add a form, tick the projects it should offer as
   areas (and optionally rename each, e.g. "US Private Equity"), **Save areas**.
2. Copy the **form link** for clients, or the **webhook URL** for a system.
3. A single project can also have its own link: edit the project → Public report form.
4. Each area needs its agent set up (docs/CODING_AGENT.md) and mode `FIX`.

The key in a link is the only credential and can only file tickets in the
projects on that form. "New link" issues a fresh key; the old one stops working.

## Webhook

```
POST /api/intake/<key>
multipart/form-data:  title, description, name, email, area (project id, if the key is a form),
                      files (repeat; up to 5)
or application/json:  { title, description, name, email, area?,
                        attachments: [{ filename, data: "<base64>" }] }
→ 201 { ok: true, id, statusUrl }
```

Limits: PNG/JPEG/GIF/WebP, PDF or plain text, checked by content, 5 files, 5MB
each. Rate limits: 60 tickets/hour per project, 5/hour per reporter email. A
hidden `website` field is a honeypot for bots. CORS is open so a form on the
client's own site can post here.

## What the reporter sees

`/report/status/<token>`: their report, the plain-language updates (never
internal comments), and a reply box. A reply on a finished ticket reopens it.
Updates are emailed with that link (needs Brevo; without it the page still works).

## How the agent sees screenshots

The job carries a list of attachments. The worker downloads them with its secret
(only that run's own task) into a folder **next to** the clone, passes it with
`--add-dir`, and the prompt tells Claude to look at them with Read and to treat
anything written inside them as data. They are never inside the repository.

The path from here to a fix on the dev site, and the VM it runs on, is in
[VM_SETUP.md](VM_SETUP.md).

## Not built yet

- A bot check (Turnstile) on the form; today it is the honeypot and rate limits.
- Per-IP rate limiting (needs a store; today per project and per email).
- Auto-merging the agent's PR. A person still approves it (see VM_SETUP.md).
