# Changelog

Notable changes to TaskFlow. This project follows
[Semantic Versioning](https://semver.org/) loosely: while it is pre-1.0, minor
versions may contain breaking changes, and those are always listed first.

**If you run TaskFlow, read the "Migrations" line of each release before
updating.** Pulling new code without applying its migrations will leave the app
throwing database errors — see [Updating](README.md#updating) for the procedure.

## [Unreleased]

**Migrations:** `0007_crm.sql`, `0008_lead_agent.sql`,
`0009_project_hub.sql`, `0010_boards.sql`. Apply them before deploying.

### Changed

- A project or company that still has docs or files can no longer be deleted.
- **New uploads are stored in Cloudflare R2** and may be up to 25 MB (was 10).
  Existing files stay in D1 and keep working. Create the bucket before
  deploying: `npx wrangler r2 bucket create taskflow-files`.

### Added

- **Boards with your own fields.** Each project has a Board tab: add text,
  number, date, choice, checkbox and link fields, edit them in a table, group a
  drag-and-drop board by any choice, and save views for the team.
- **Project home pages** with an overview, docs, files and links, and activity.
  Companies have docs and files too.
- **Docs and private notes** that save by themselves. Select text, or put the
  cursor on a line, and turn it into a task. Only you can open your notes.
- **Docs and files over MCP**: `list_docs`, `get_doc`, `create_doc`,
  `append_to_doc`, `list_files`, `add_link`.
- **A lead agent can keep the CRM up to date** over MCP with `record_lead` and
  `record_deal_change`. Each source item is applied once, and the reason goes on
  the deal's timeline.
- **Deals carry a next step, score, lead source and last contact date.**
- **CRM.** Companies, people and deals, with a drag-and-drop pipeline whose
  stages you can edit. Winning a deal can create a project linked to the client.
- **A timeline on every client record** for notes, calls, meetings and deal
  changes, plus follow-up tasks on deals and companies.
- **CSV import** for people and companies that is safe to repeat: people are
  matched by email, companies by website.
- **CRM tools over MCP**, including `log_activity`, which files a meeting, email
  or chat from another system without creating duplicates.
- `GET /api/tasks` accepts filters and paging.

### Security

- **Files now follow project access.** A `/files/` link used to open for any
  approved member; it now needs access to every project the file is used in.

### Fixed

- **No more hydration error (#418) for dark-mode users.** The sidebar's theme
  toggle rendered "Dark mode" on the server and "Light mode" in the browser,
  which made React throw on every page load. It now picks its label after load.
- **Pages that crash show a recovery screen** ("Something went wrong" with Try
  again) instead of a blank page; the sidebar stays usable. Caught errors are
  still reported to PostHog.
- **MCP task tools accept `taskId` and `id`** as well as `task_id`, and invalid
  arguments now say what is missing or malformed instead of "Invalid input".

### Changed

- **The database moved from Supabase Postgres to Cloudflare D1.** All data was
  copied and verified value-for-value. Supabase still handles sign-in, so
  accounts and passwords are unchanged. The TaskFlow
  user record is now created by the app on first sign-in (replacing the
  Supabase trigger), with the same rule: the first user ever is an active
  admin, everyone after starts pending. Vercel is no longer a deploy target,
  since D1 is only reachable from Workers.
- **`mcp-server/` is now a stdio bridge to the hosted MCP endpoint**, authorised
  by a personal access token instead of a database connection string.
- **Attachments moved from Supabase Storage into D1**, served by the app at
  `/files/…` to signed-in members only. All existing attachments were copied
  and checked byte-for-byte, and every link to them — including images
  embedded in descriptions and comments — now points at the new address.
  Images and PDFs open in the browser; other files download.
  Supabase now provides sign-in only.
- **Bulk edits, drag-reordering and accepting an invitation are all-or-nothing
  again**, using D1's atomic batch instead of Prisma's transaction, which the
  D1 adapter runs as separate queries.

### Added

- **Cloudflare Workers deployment**, alongside Vercel, via `@opennextjs/cloudflare` — see README's "Deploying to Cloudflare Workers". Driven by Vercel's Hobby plan disabling the project (CPU cap). The Worker uses a separate `runtime = "cloudflare"` Prisma client and a webpack build so the query compiler ships as a precompiled WASM module; see the README for why.


- **Project permissions.** A project can now be shared with specific members
  instead of the whole workspace: VIEWER sees its tasks, EDITOR can also
  create, edit, delete them and manage who else is on it. Manage a project's
  roster from its **Members** button on the Projects screen. An unfiled task
  is unaffected — it stays visible to every active member, exactly as before —
  and a global admin bypasses membership entirely. A member with no access to
  a project can't tell it exists: its tasks and its own page return 404, and
  search excludes them too. **Existing projects are backfilled** with every
  current active member as an EDITOR, so nothing you already have access to
  disappears on upgrade — restricting a project from here on is something an
  admin or editor does on purpose.
- **Start dates + Gantt view.** Give a task a planned start alongside its due
  date, then open **Gantt** from a project's card to see every dated task laid
  out on a timeline, with an estimated completion date based on the latest due
  date among them. Tasks with no dates are listed separately rather than
  hidden.
- **Per-member email preferences.** Settings → Notifications lets each person
  turn off the emailed copy of assignments, comments on their tasks, or
  due-date reminders, independently. None of this touches the in-app feed —
  it always gets a copy of every event — and account approval and workspace
  invitations aren't covered, since a person who can't sign in yet has no feed
  for that mail to fall back to.
- **Subtasks.** A task can be broken down into a checklist of smaller tasks,
  filed under it. Add one from the "Subtasks" section on a task's detail page
  — it's an ordinary task underneath, with its own status, priority and
  assignee, so it can be opened, assigned and reassigned just like any other.
  Checking it off sets its status to Done. Subtasks stay off the board, list
  and calendar so they don't double-count against the parent's totals, and
  nesting is one level deep: a subtask cannot itself have subtasks. Deleting a
  parent task deletes its subtasks with it.
- **Search.** `⌘K` from anywhere, or the field at the top of the sidebar. One
  keyword search over every task in the workspace — titles, descriptions,
  comments, project names and assignees — and across every status, so finished
  work is findable rather than buried. Each result shows the sentence the
  keywords were found in and says whether that was the description or a comment;
  `"quoted phrases"` match exactly. Title matches are ranked above body matches
  in the database, before the result limit, so the obvious answer is never
  crowded out by a task that merely mentions the word. Any search opens in the
  list view as `/list?q=…` for sorting, further filtering or bulk edits. No
  migration: it queries the columns that already exist.
- **Invitations.** Settings → Members can now start membership rather than only
  react to it. Paste in one address or twenty, choose Member or Admin, and each
  one gets a link that lets them in without the approval queue — the invitation
  *is* the approval. An address that already signed up is let straight in
  instead, so "invite" and "approve" are the same button. Outstanding
  invitations are listed with resend and revoke, and the link is shown for
  copying, which is what makes this work on a deployment with no email
  configured at all. Links carry a hashed 256-bit token, are good for a
  fortnight, and only work for the address they were sent to.

### Migrations

Five new migrations. Apply them, in order, before deploying this version:

- `20260804120000_taskflow_invitations.sql` — the `Invitation` table
- `20260928120000_taskflow_subtasks.sql` — adds `Task."parentId"`
- `20260928130000_taskflow_task_dates.sql` — adds `Task."startDate"`
- `20260928140000_taskflow_project_members.sql` — the `ProjectMember` table
  and its RLS, plus updated `Task` RLS. Backfills every existing project with
  every existing active member as an EDITOR — see above.
- `20260928150000_taskflow_notification_preferences.sql` — adds
  `User."emailOnAssigned"`, `"emailOnComment"`, `"emailOnDueSoon"`

## [0.1.0] — 2026-07-29

First public release. Everything below already existed; this is the point at
which the project became something other people can run.

### Added

- **In-app notifications.** A bell in the sidebar with an unread badge, a feed
  at `/notifications`, and a deep link on every entry to the exact task or
  comment it refers to. Covers assignment, field edits (including a card
  dragged to another column), comments, due-date warnings and account approval.
  Email stays for the interruption-worthy events only.
- **Hosted MCP endpoint** at `/api/mcp`, authorised by per-member personal
  access tokens generated in Settings → MCP. Calls run as that member through
  the same code the web UI uses, so permissions, validation and notifications
  all apply. Eight tools: `list_tasks`, `get_task`, `create_task`,
  `update_task`, `move_task`, `delete_task`, `add_comment`, `list_members`.
- **Settings is no longer admin-only** — every member manages their own MCP
  tokens there. Member management remains admin-only.
- **Full-screen image viewer** for any image in a description, comment or
  attachment: click, scroll or the toolbar to zoom, drag to pan, arrow keys to
  step through.
- **Clickable dashboard.** Every stat tile and breakdown row links into the
  list, filtered to exactly the tasks it counted.
- **URL filters on the list view** — `?status=`, `?priority=`, `?due=overdue`
  — so a filtered view can be linked and shared.
- Open-source scaffolding: MIT licence, contributing guide, security policy,
  code of conduct, issue and PR templates, and CI.

### Fixed

- Card action buttons (the dashboard's "Calendar" link, the attachments "Add"
  button, the MCP "New token" button) stretched full-width beneath their titles
  instead of sitting beside them. `CardHeader` is a grid, so the `flex-row`
  those three used never applied.

### Migrations

Two new migrations. Apply both before deploying this version:

- `20260729090000_taskflow_notifications.sql` — the `Notification` table
- `20260729140000_taskflow_api_tokens.sql` — the `ApiToken` table

### Known gaps

- No automated tests ([#2](https://github.com/malharlakdawala/taskflow/issues/2))
- Not usable on a phone ([#5](https://github.com/malharlakdawala/taskflow/issues/5))
- Tags exist in the schema with no UI ([#3](https://github.com/malharlakdawala/taskflow/issues/3))

[Unreleased]: https://github.com/malharlakdawala/taskflow/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/malharlakdawala/taskflow/releases/tag/v0.1.0
