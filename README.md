<h1 align="center">TaskFlow</h1>

<p align="center">
  A self-hosted, ClickUp-style task manager for small teams —<br>
  with a built-in MCP server, so your terminal is a first-class client.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-blue.svg"></a>
  <a href="https://github.com/malharlakdawala/taskflow/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/malharlakdawala/taskflow/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-black">
  <img alt="Cloudflare D1" src="https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-f38020">
  <img alt="Supabase Auth" src="https://img.shields.io/badge/Supabase-Auth%20%2B%20Storage-3ecf8e">
</p>

---

Most task managers are either a hosted product you rent, or a self-hosted one
that your tools can't reach. TaskFlow is neither: you own the database, and
every member can point Claude Code, Cursor or any MCP client at it with a
personal token — no shared credential, no separate integration to configure.

**Board, list and calendar views. Rich text with pasted images. Comments,
attachments, assignees, due dates. In-app notifications and email digests. And
an MCP endpoint that runs as you, with the same permissions and the same
notifications as the web app.**

Deploy it on Cloudflare Workers with a D1 database, plus a free Supabase project
for sign-in, and it costs nothing to run for a team.

## See it working

![TaskFlow walkthrough: dragging a card between columns, the notification feed, a task with rich text and comments, zooming an image, and a dashboard stat clicked through to a filtered list](docs/screenshots/demo.gif)

<sub>Dragging a card between columns · the notification feed · a task's rich
text, attachments and comments · zooming an image · a dashboard stat clicked
through to the filtered list it counted.</sub>

There is no hosted demo to log into — [run it locally](#run-it-locally-no-accounts-2-minutes)
instead. It takes about two minutes and needs no accounts.

## Screenshots

![The board](docs/screenshots/board.png)

| Dashboard | Task detail |
|---|---|
| [![Dashboard](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png) | [![Task detail](docs/screenshots/task-detail.png)](docs/screenshots/task-detail.png) |
| Every count links into the list, filtered to exactly the tasks it counted. | Rich text, attachments, comments and inline editing. |

| Notifications | Settings → MCP |
|---|---|
| [![Notifications](docs/screenshots/notifications.png)](docs/screenshots/notifications.png) | [![MCP settings](docs/screenshots/mcp-settings.png)](docs/screenshots/mcp-settings.png) |
| Assignments, comments, field edits and due-date warnings, each deep-linking to what changed. | Members generate their own token and copy a ready-made connect command. |

Also: a [list view](docs/screenshots/list.png) grouped by status with inline
editing and bulk actions, and a [full-screen image viewer](docs/screenshots/image-viewer.png)
for any picture in a description, comment or attachment.

<sub>All screenshots use invented data from a fictional plant-care team.</sub>

## Tech Stack

- **Frontend:** Next.js 16 (App Router) + TypeScript + Tailwind CSS v4
- **UI Components:** shadcn/ui on Base UI
- **Hosting:** Cloudflare Workers via `@opennextjs/cloudflare`
- **Database & file storage:** Cloudflare D1 (SQLite)
- **Auth:** Supabase Auth
- **ORM:** Prisma 7 (driver adapter, `@prisma/adapter-d1`)
- **Rich Text:** Tiptap
- **Drag & Drop:** @hello-pangea/dnd
- **Terminal Integration:** Custom MCP server

## Features

- **Authentication** — Email/password sign-up and login via Supabase Auth
- **Kanban Board** — Drag and drop across status columns; position is persisted
- **Calendar View** — Tasks laid out by due date
- **Subtasks** — Break a task down into a checklist filed under it. A subtask
  is an ordinary task underneath — its own status, priority and assignee —
  just left off the board, list and calendar so it doesn't double-count.
  Nesting is one level deep
- **Project Permissions** — A project can be shared with specific members
  instead of the whole workspace: VIEWER sees its tasks, EDITOR can also
  create, edit and delete them. An unfiled task stays visible to everyone, as
  before — only a task filed into a restricted project is gated. Search
  respects this too
- **Start & Due Dates + Gantt** — Give a task a planned start alongside its
  due date, then open a project's **Gantt** view to see every dated task laid
  out on a timeline, with an estimated completion date
- **Dashboard** — Stats overview with status and priority breakdowns. Every
  count is a link into the list, filtered to exactly the tasks it counted
- **List View** — Sortable, with multi-select and bulk edit of status, priority,
  assignee and due date in a single request. Filters live in the URL
  (`/list?status=IN_PROGRESS`, `?priority=URGENT`, `?due=overdue`), so a
  filtered view can be linked to and shared
- **Search** — `⌘K` (`Ctrl K`) from any screen, or the field at the top of the
  sidebar. Keywords are matched against task titles, descriptions, comments,
  project names and assignees, across every status — finished work included.
  Results say where the keywords were found and show the surrounding sentence,
  `"quoted phrases"` match exactly, and any search can be opened in the list
  view as `/list?q=…` to sort, filter or bulk-edit the matches
- **Assignees** — Pick an assignee on create or from the task detail view
- **Rich Text Editor** — Tiptap with headings, lists, code blocks, links, tables,
  and image upload by file picker, paste, or drag-and-drop
- **Image Viewer** — Any image in a description, comment or attachment list
  opens full-screen: click, scroll or the toolbar to zoom, drag to pan, arrow
  keys to step through the rest
- **Comments** — Per-task discussion
- **Notifications** — A bell in the sidebar with an unread badge, a full feed at
  `/notifications`, and a deep link on every entry that opens the exact task or
  comment it refers to. Covers assignments, field edits (including a card
  dragged to another column), comments, due-date warnings and account approval.
  Settings → Notifications lets each member turn the emailed copy of
  assignments, comments or due-date reminders off individually — the in-app
  feed always gets one regardless
- **File Attachments** — Stored in D1 alongside the task (up to 10 MB each) and
  served by the app at `/files/…` to signed-in members only
- **Admin Settings** — Approve or decline new sign-ups, manage roles
- **Dark Mode**
- **MCP** — Every member can connect their own terminal from Settings → MCP:
  generate a personal token and point Claude Code, Cursor or any MCP client at
  the hosted `/api/mcp` endpoint. Calls run as that member, with the same
  permissions and notifications as the web app

## Quick start

TaskFlow keeps its data and files in **Cloudflare D1** and uses **Supabase**
only for sign-in. Two ways in. **Take the first one** unless you
already know you want hosted services — it needs no accounts and no signup.

### Run it locally (no accounts, ~2 minutes)

Requires **Node.js 24**, **Docker** running, and the
[Supabase CLI](https://supabase.com/docs/guides/local-development).

```bash
git clone https://github.com/malharlakdawala/taskflow.git && cd taskflow
npm install
supabase start          # local Supabase Auth
npx wrangler d1 migrations apply taskflow --local   # local D1 tables
cp .env.example .env.local
```

`supabase start` prints an API URL, a publishable/anon key and a service_role
key. Put the first two in `.env.local`, then load a workspace to look at and
start the app:

```bash
SUPABASE_SERVICE_ROLE_KEY=<the service_role key> npm run seed
npm run dev
```

`next dev` serves the D1 database from a local SQLite copy, so nothing here
touches a real one. Sign in as **ada@example.com / taskflow-demo** — an admin in
a fictional workspace of 20 tasks, comments and notifications.
`npm run seed -- --reset` puts it back whenever you've made a mess.

> `npm run seed` is the only thing that ever wants the service-role key, and it
> only wants it to create the demo accounts in Supabase Auth. Never put that key
> in `.env.local` permanently or in a deployment.

### Or run it on your own Cloudflare and Supabase accounts

For anything you intend to keep. Needs a **Cloudflare account** (Workers + D1)
and a **Supabase project** — the free tiers of both are plenty.

#### 1. Create the Supabase project (sign-in only)

At [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.
That's all Supabase needs: TaskFlow uses only its Auth. None of the files in
`supabase/migrations/` are needed — they're the history of the schema from
before the move to D1.

#### 2. Create the D1 database

```bash
npx wrangler d1 create taskflow --location apac   # or the region nearest your team
```

Put the printed `database_id` in `d1_databases` in `wrangler.jsonc`, then
create the tables:

```bash
npx wrangler d1 migrations apply taskflow --remote
```

#### 3. Configure the environment

```bash
cp .env.example .env.local
```

| Variable | Where to find it | Required |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API | yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API (publishable key) | yes |
| `BREVO_API_KEY`, `EMAIL_FROM_ADDRESS` | [Brevo](https://app.brevo.com) — free tier, 300/day | no |
| `CRON_SECRET` | `openssl rand -hex 32` | for the daily digest |
| `VAULT_ENCRYPTION_KEY` | `openssl rand -base64 32` | for the Vault |

There's no database connection string: the app reaches D1 through the `DB`
binding in `wrangler.jsonc`. And there's **no service-role key** — nothing in
the running app needs one.

Leave the email variables unset and the app simply sends no mail — everything
else works, and notifications still appear in-app.

#### 4. Run it locally against these accounts

```bash
npx wrangler d1 migrations apply taskflow --local
npm run dev
```

Open [localhost:3000](http://localhost:3000) and sign up. **The first account
becomes the admin and is active immediately**; everyone after that waits for
your approval.

To start with the demo workspace instead of an empty one, run `npm run seed`
(see above for the service-role key caveat).

### Deploy

See [Deploying to Cloudflare Workers](#deploying-to-cloudflare-workers). After
the first deploy, add your app's URL to Supabase → Authentication → URL
Configuration → Redirect URLs, or email confirmation links won't resolve.

## Updating

**Forking takes a snapshot.** Nothing is pushed to your copy afterwards — if
you want later changes you have to pull them deliberately. Watch this repo
(**Watch → Custom → Releases**) to hear when there is something worth pulling;
stars notify nobody of anything.

To update a fork:

```bash
git remote add upstream https://github.com/malharlakdawala/taskflow.git   # once
git fetch upstream
git merge upstream/main          # or: rebase, or GitHub's "Sync fork" button
npm install                      # dependencies may have moved
```

Then — and this is the step people miss — **apply any new migrations** to D1:

```bash
npx wrangler d1 migrations apply taskflow --remote
```

New code against an old schema doesn't fail gracefully; it throws Prisma errors
that look like the app is broken. [CHANGELOG.md](CHANGELOG.md) lists the
migrations each release needs, so check it before deploying. Wrangler keeps
track of which files in `migrations/` it has applied, so the command is safe to
re-run.

Then redeploy with `npm run cf:deploy`. The database is never touched by a
deploy — migrating it is always yours to run.

## Architecture Notes

Two things are non-obvious and worth knowing before you change anything:

**Data lives in Cloudflare D1; sign-in lives in Supabase.** The two are
separate systems: D1 holds every TaskFlow table, and Supabase Auth only says who
the signed-in person is. `src/lib/prisma.ts` reaches D1 through the Worker's
`DB` binding, so there is no database connection string anywhere.

**`User` rows share their id with the Supabase auth user.** Because Supabase
can't write into D1, the app creates the `User` row itself: `getAppUser()` in
`src/lib/auth.ts` creates it the first time a signed-in person makes a request,
using the same rule the old database trigger did — the very first account is an
active admin, everyone after starts pending. It also copies over an email or
name changed in Supabase.

DDL is owned by the SQL files in `migrations/`, applied with
`wrangler d1 migrations apply` rather than `prisma migrate`.
`prisma/schema.prisma` describes the tables so Prisma can query them; see
[Changing the schema](#deploying-to-cloudflare-workers) for writing the next
migration from an edit to it.

**Notifications fan out on write, and pick their channel per event.**
`src/lib/notifications/dispatch.ts` is the single place that decides who hears
about something. It writes one `Notification` row per recipient when the event
happens, so reading a feed is one indexed query with no joins. Every event
lands in the in-app feed; only the interruption-worthy ones — assignment,
comment, approval, the due-date digest — also send email. Field edits stay in
the bell, because a status nudge does not belong in anyone's inbox. Everything
runs inside `after()`, and every failure is logged and swallowed: a notification
must never be able to fail the write that triggered it.

## Membership and Roles

The first account to sign up becomes an **admin** and is active immediately.
Every later sign-up lands in a **pending** state and sees only an approval
screen — no task data is sent to the browser at all, because the check runs in
the `(dashboard)` server layout before any markup is produced.

Admins get a **Settings** page to approve, decline, revoke, and promote members.
Two safeguards: you cannot change your own role or status, and the last active
admin cannot be demoted or removed.

Membership does not have to start with the other person, though. **Settings →
Members → Invite people** takes one address or a pasted list of them, and sends
each a link that lets them in with no approval step — an invitation *is* the
approval. Paste in an address that has already signed up and there is nothing to
invite, so that person is simply let in; the same button covers both. Sending as
**Admin** is a choice at the point of inviting.

An invitation link carries a 256-bit token of which only the SHA-256 hash is
stored, expires after a fortnight, and works only for the address it was
addressed to — accepting compares the signed-in account's email against the
invitation, so a forwarded link gets a colleague nowhere. Because the link is
the thing that grants access, the settings screen shows it for copying: **with
no email configured, invitations still work** — you pass the link on yourself.
Nothing is emailed from a demo instance, for the same reason its admin password
is public.

## Performance Notes

A few things keep requests fast — undo them at your peril:

- **The Worker runs next to its database.** `wrangler.jsonc` sets Smart
  Placement, so Cloudflare runs the Worker where its D1 calls are quickest;
  create the D1 database (`--location`) in the region nearest your team. Prisma
  can't join relations in one query on SQLite, so each relation is its own
  query — cheap when the database is in the same region, slow if it isn't.
- **`getClaims()`, not `getUser()`** (`src/lib/auth.ts`, `src/lib/supabase/session.ts`).
  Tokens are ES256 with a published JWKS, so the signature is verified locally.
  `getUser()` calls the Supabase Auth server on every request, which measured
  150–500ms each time.
- **List endpoints return counts, not arrays.** `TASK_LIST_SELECT` omits comments
  and attachments; only the detail view loads them.
- **Static files are cached for a year.** `public/_headers` marks everything
  under `/_next/static/` immutable (those filenames contain a content hash), so
  browsers don't re-check them on every page.

## Security Model

- **The database has no network address.** D1 is reachable only through the
  Worker's `DB` binding — there's no connection string or public API to leak,
  and the Supabase keys the app holds can't read TaskFlow's data at all.
- **The app enforces every rule.** D1 has no row level security, so the Next.js
  routes are the only gate: approval and admin checks in `src/lib/auth.ts`, and
  per-project VIEWER/EDITOR checks in `src/lib/project-access.ts`, applied by
  every route that touches a task or a project.
- Attachments are stored in D1 and served at `/files/…` to approved members
  only — a signed-out request gets 401. Because they're served from the app's
  own origin, only plain raster images (PNG, JPEG, GIF, WebP, AVIF) and PDFs
  open in the browser — a PDF only if its bytes really are a PDF, since the
  uploader picks the content type. Everything else is sent as a download with
  `nosniff` and a sandboxing CSP, so an uploaded HTML or SVG file can't run
  script in TaskFlow.
- The workspace is **shared by default, restrictable per project**. An unfiled
  task is visible to every approved member, same as always. A project can be
  narrowed to a roster instead: VIEWER reads its tasks, EDITOR can also create,
  edit and delete them, and a member with neither reads as though the project
  doesn't exist — the task and project APIs, and search, all return 404/empty
  rather than a 403 that would confirm something is there. A global admin
  bypasses membership entirely. Comments can only be edited or deleted by their
  author, and notifications and MCP tokens are private to one person.
- Sign-up is open but grants nothing: new accounts sit in `PENDING` until an
  admin approves them, and the server layout refuses to render task data to
  them. You can close sign-ups entirely in Supabase → Authentication →
  Providers if you'd rather not field the requests.
- **Invitations are claimed with the token, never with the email address.** A
  session is required to accept, the session's address must be the invited one,
  and the token proves the holder received the mail. Matching on the address
  alone would mean that on a project with email confirmation switched off,
  anyone could type a colleague's address into the sign-up form and be let in.
- API routes validate every payload with Zod and write only allow-listed
  columns.
- MCP personal access tokens are stored as SHA-256 hashes and scoped to one
  member. See [SECURITY.md](SECURITY.md) for the full model and for how to
  report a vulnerability.

## MCP — Terminal Integration

There are two ways to drive TaskFlow from an MCP client. **The hosted endpoint
is the one to give people.**

### Hosted endpoint (`/api/mcp`) — for everyone

Each member opens **Settings → MCP**, generates a personal token, and copies
the connect command:

```bash
claude mcp add --transport http taskflow https://your-app/api/mcp \
  --header "Authorization: Bearer tf_live_…"
```

The token authorises the endpoint to act as that one member. Requests run
through the same Prisma code the web UI uses, so permissions, validation and
notifications all apply — a task assigned from a terminal reaches its new owner
exactly as one assigned from the board does. Only a SHA-256 hash of the token
is stored; the plaintext is shown once, at creation, and revoking is immediate.

Tools: `list_tasks`, `get_task`, `create_task`, `update_task`, `move_task`,
`delete_task`, `add_comment`, `list_members`, `list_projects`,
`create_project`, `list_phases`, `create_phase`, `update_phase`,
`delete_phase`. For the CRM: `list_companies`, `get_company`, `upsert_company`,
`list_people`, `get_person`, `upsert_person`, `list_deals`, `create_deal`,
`update_deal`, `move_deal`, `log_activity`, `record_lead`,
`record_deal_change`. For docs and files: `list_docs`,
`get_doc`, `create_doc`, `append_to_doc`, `list_files`, `add_link`. For a project's own fields:
`list_fields`, `set_task_field`.

The transport is Streamable HTTP in JSON mode — one JSON-RPC request per POST,
no SSE stream and no session id, because every call is a single database
round-trip. It is implemented directly rather than through the SDK's
`StreamableHTTPServerTransport`, which is written against Node's
`IncomingMessage`/`ServerResponse` while a route handler is handed a Web
`Request`.

### Local stdio server (`mcp-server/`) — for clients that only speak stdio

`mcp-server/` is a thin bridge: it runs on your machine over stdio and forwards
every call to the hosted endpoint above, using the same personal token. Its
tools are whatever the hosted endpoint offers, so the two never drift apart, and
calls run as you with the same permissions and notifications. Use the hosted
endpoint directly if your client supports HTTP.

### Setup

```bash
cd mcp-server
cp .env.example .env     # TASKFLOW_TOKEN (Settings → MCP), optional TASKFLOW_URL
npm install
npm run build
```

`TASKFLOW_URL` defaults to `https://taskflow.coldocean.io`; set it to point the
bridge at your own deployment.

### Connect to Your CLI

**Claude Code:**
```bash
claude mcp add todo-server -- node /absolute/path/to/mcp-server/build/index.js
```

**OpenCode** (add to `~/.config/opencode/opencode.json`):
```json
{
  "mcp": {
    "todo-server": {
      "type": "local",
      "command": ["node", "/absolute/path/to/mcp-server/build/index.js"],
      "enabled": true
    }
  }
}
```

**Cursor** (add to `~/.cursor/mcp.json`):
```json
{
  "mcpServers": {
    "todo-server": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-server/build/index.js"]
    }
  }
}
```

### Example: Create a Task from Terminal

> "Create a task called 'Fix login bug' with high priority and due tomorrow"

The task appears in the web app on the next refresh.

## Deploying to Cloudflare Workers

TaskFlow runs on Cloudflare Workers via [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare), served at `https://taskflow.coldocean.io` (a Workers Custom Domain declared in `wrangler.jsonc`) and, as a fallback, `taskflow.malharlakdawala.workers.dev`. Its data and uploaded files live in **Cloudflare D1** (the `DB` binding); Supabase only provides sign-in.

1. Create the database once: `npx wrangler d1 create taskflow --location apac`, and put its id in `d1_databases` in `wrangler.jsonc`.
2. Create or update its tables: `npx wrangler d1 migrations apply taskflow --remote` (the SQL files in `migrations/`).
3. Upload secrets: `npx wrangler secret bulk <file>` with the variables listed in `.dev.vars.example`.
4. `npm run cf:deploy`. On Windows this needs [Developer Mode](https://learn.microsoft.com/windows/apps/get-started/enable-your-device-for-development) enabled (symlink creation requires it); without it the build fails with `EPERM: operation not permitted, symlink`.

**Changing the schema.** Edit `prisma/schema.prisma`, then write the next migration from the difference, apply it, and regenerate the client:

```bash
git show HEAD:prisma/schema.prisma > schema.prev.prisma   # the schema before your edit
npx prisma migrate diff --from-schema schema.prev.prisma --to-schema prisma/schema.prisma --script -o migrations/000N_name.sql
rm schema.prev.prisma
npx wrangler d1 migrations apply taskflow --local    # try it locally first
npx wrangler d1 migrations apply taskflow --remote
npx prisma generate
```

Prisma's `--from-migrations` can't be used here: it expects Prisma Migrate's
folder layout, while D1 migrations are flat SQL files.

The Cron Trigger (`wrangler.jsonc`, replacing `vercel.json`'s cron) is handled by `custom-worker.ts`, which wraps the generated worker to add the `scheduled()` export Cloudflare needs, calling `/api/cron/due-soon` in-process with the real `CRON_SECRET`.

**How Prisma runs on Workers.** Prisma talks to D1 through `@prisma/adapter-d1` (`src/lib/prisma.ts`). Workers refuse to compile WebAssembly at request time, which is what the default Prisma client does with its query compiler. So the Worker uses a second generated client (`clientCloudflare` in `prisma/schema.prisma`, `runtime = "cloudflare"`, output `src/generated/prisma-cloudflare`) that imports the compiler as a static `.wasm?module` import that wrangler ships precompiled. `cf:build` wires that up:

- `cf:next-build` sets `TASKFLOW_BUILD_TARGET=cloudflare`, which makes `next.config.ts` swap `@/generated/prisma/client` for the Cloudflare client, keep the `.wasm?module` import external for wrangler, and emit `output: "standalone"` (OpenNext's middleware step copies into it).
- It builds with **webpack**, not Turbopack: Turbopack hangs indefinitely compiling the Cloudflare client's WASM import.
- `opennextjs-cloudflare build --skipNextBuild` then bundles that output.

`next dev` never sets `TASKFLOW_BUILD_TARGET`, so it keeps Turbopack and the default client, with a local D1 served by `initOpenNextCloudflareForDev()`.

**Vercel is no longer a deploy target.** D1 is reachable only from Workers, so a Vercel deployment would have no database.

## Project Structure

```
migrations/              # D1 schema (SQL), applied with `wrangler d1 migrations apply`
supabase/migrations/     # Pre-D1 history, no longer applied
scripts/
├── seed.ts              # Demo workspace (local D1 by default, --remote for deployed)
└── patch-prisma-d1.mjs  # postinstall fix for a @prisma/adapter-d1 bug
custom-worker.ts         # Worker entry: wraps OpenNext's worker, adds the cron
wrangler.jsonc           # Worker config: D1 binding, cron, custom domain
src/
├── proxy.ts             # Route protection. Next 16 renamed middleware → proxy;
│                        # it must sit beside app/, so inside src/ — not the repo root.
├── app/
│   ├── (auth)/          # Login & signup pages
│   ├── (dashboard)/     # Dashboard, board, list, calendar, notifications, task detail
│   ├── api/             # Route handlers (tasks, comments, attachments, users,
│   │                    # notifications)
│   └── auth/callback/   # Email confirmation / OAuth callback
├── components/
│   ├── editor/          # Tiptap rich text editor
│   ├── notifications/   # Sidebar bell + feed row
│   ├── search/          # ⌘K search palette
│   ├── tasks/           # Task cards, creation dialog, comments
│   ├── ui/              # shadcn/ui components
│   └── sidebar.tsx      # Navigation sidebar
├── lib/
│   ├── auth.ts          # Session helpers + auth-to-User reconciliation
│   ├── email/           # Brevo client + email markup
│   ├── mcp/             # Personal access tokens + the hosted MCP tools
│   ├── notifications/   # Who gets told what, over which channel
│   ├── prisma.ts        # Prisma client on the D1 binding, one per request
│   ├── project-access.ts # Per-project VIEWER/EDITOR checks, used by every
│   │                     # route that touches a task or a project
│   ├── search/          # Keyword parsing + the cross-task search query
│   ├── storage.ts       # File storage in D1 (chunked), served at /files/
│   ├── d1-batch.ts      # All-or-nothing multi-row writes via D1 batch()
│   ├── supabase/        # Supabase clients (browser, server, session)
│   ├── tasks.ts         # Shared query shape + serialisation
│   ├── types.ts         # Shared types and display config
│   ├── use-notifications.ts  # Shared feed store + polling
│   └── validation.ts    # Zod request schemas
└── generated/           # Generated Prisma clients: prisma/ for next dev,
                         # prisma-cloudflare/ for the Worker (both gitignored)
```

## Contributing

Bug fixes, docs and accessibility improvements are welcome without asking.
For anything larger, please open an issue first — see
[CONTRIBUTING.md](CONTRIBUTING.md) for setup, house style, and the things
worth knowing before you touch the data layer.

**Looking for somewhere to start?** The
[open issues](https://github.com/malharlakdawala/taskflow/issues) are written
with pointers into the code rather than one-line wishes.
[`good first issue`](https://github.com/malharlakdawala/taskflow/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
is the shortlist. A few that would help most:

- [#1 A seed script](https://github.com/malharlakdawala/taskflow/issues/1) — makes the app evaluable in one command
- [#2 A test runner](https://github.com/malharlakdawala/taskflow/issues/2) — there is no test suite yet, and that's a gap rather than a decision
- [#3 Finish tags](https://github.com/malharlakdawala/taskflow/issues/3) — the tables exist, the UI doesn't
- [#5 Make it work on a phone](https://github.com/malharlakdawala/taskflow/issues/5) — the sidebar has no breakpoints at all
- [#10 Local dev with the Supabase CLI](https://github.com/malharlakdawala/taskflow/issues/10) — no hosted project needed to try it

## Licence

[MIT](LICENSE) © Malhar Lakdawala

Use it, fork it, run it for your team, sell it. If it's useful, a star is
appreciated.
