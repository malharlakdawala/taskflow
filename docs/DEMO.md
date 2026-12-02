# Running a public demo

A demo instance is a normal TaskFlow deployment with three differences: it
advertises its own credentials on the login screen, it holds nothing real, and
it puts itself back together on a schedule.

**Do not point this at a database you care about.** The reset endpoint deletes
every task in it.

## 1. Separate everything

Not the ones your team uses — free tiers are fine:

- **A separate Supabase project**, for the demo's sign-in. Create the
  attachments bucket by running
  `supabase/migrations/20260727092452_taskflow_attachments_bucket.sql` in its
  SQL Editor.
- **A separate D1 database**: `npx wrangler d1 create taskflow-demo`.
- **A separate Worker.** Copy `wrangler.jsonc` to `wrangler.demo.jsonc` and
  change `name` (e.g. `taskflow-demo`), the `d1_databases` entry to the demo
  database, and `routes` to the demo's hostname (or remove `routes` and use its
  `workers.dev` address). Pass `--config wrangler.demo.jsonc` to every wrangler
  command below.

Then create the demo database's tables:

```bash
npx wrangler d1 migrations apply taskflow-demo --remote --config wrangler.demo.jsonc
```

## 2. Seed it

With `.env.local` pointing at the demo Supabase project, and `WRANGLER_CONFIG`
pointing the seed script at the demo's database:

```bash
WRANGLER_CONFIG=wrangler.demo.jsonc SUPABASE_SERVICE_ROLE_KEY=<demo project service_role> npm run seed -- --remote
```

That creates three fictional members and a workspace of 20 tasks. The password
is `taskflow-demo` unless you set `DEMO_PASSWORD`.

The service-role key is used here and never again — do not add it to the
deployment.

## 3. Deploy with demo mode on

Secrets for the demo Worker (`npx wrangler secret bulk <file> --config wrangler.demo.jsonc`):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | the demo project's URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the demo project's publishable key |
| `NEXT_PUBLIC_APP_URL` | the demo's address |
| `NEXT_PUBLIC_DEMO_MODE` | `true` |
| `NEXT_PUBLIC_DEMO_EMAIL` | `ada@example.com` |
| `NEXT_PUBLIC_DEMO_PASSWORD` | `taskflow-demo` |
| `CRON_SECRET` | `openssl rand -hex 32` |

Deliberately **not** set:

- **No `BREVO_API_KEY`.** Without it the app sends no mail at all, which is
  what you want when strangers are assigning tasks to fictional people.
- **No `SUPABASE_SERVICE_ROLE_KEY`.** Nothing at runtime needs it.

`NEXT_PUBLIC_DEMO_MODE` puts a panel on the login screen with the credentials
and a "Fill in" button, so nobody has to sign up and wait for approval.

Build and deploy with the demo config: `npm run cf:build`, then
`npx wrangler deploy --config wrangler.demo.jsonc`.

## 4. Reset it on a schedule

`GET /api/cron/demo-reset` rebuilds the tasks, comments and notifications. It
leaves the accounts alone, so it needs no service-role key.

It is behind two gates: the deployment must have `NEXT_PUBLIC_DEMO_MODE=true`
(otherwise it 404s, permanently), and the caller must present `CRON_SECRET`.

The Worker's own Cron Trigger (`custom-worker.ts`) only runs the daily
due-soon digest, so call the reset from an external pinger — cron-job.org and
similar work fine, hourly — sending the bearer header:

```bash
curl https://your-demo-host/api/cron/demo-reset \
  -H "Authorization: Bearer $CRON_SECRET"
```

## What visitors can do

Everything a real member can, including admin actions — the demo account is an
admin so the Settings screen is worth looking at. That means a visitor can
reject members, generate MCP tokens, and delete every task. All of it is undone
by the next reset, which is why the reset matters more than locking things
down.

Sign-ups still work and still land in the pending queue. If that becomes
tiresome, turn off email sign-up in Supabase → Authentication → Providers; the
demo credentials keep working.
