/**
 * Creates a coding-agent account and issues its MCP token, on D1.
 *
 *   SUPABASE_SERVICE_ROLE_KEY=... npm run agent:create -- \
 *     --email claude-stockify@coldocean.io --name "Claude · Stockify" \
 *     --project "Stockify" [--local]
 *
 *   # an existing agent, new token (e.g. after rotating the old one):
 *   npm run agent:create -- --email claude-stockify@coldocean.io --new-token
 *
 * What it does:
 *   1. Creates a Supabase Auth user with a random password nobody keeps, and
 *      bans its login: the agent never uses the web app.
 *   2. Writes the TaskFlow user as an active AGENT member (every email
 *      notification off, nobody reads that inbox), optionally adds it to a
 *      project as EDITOR, and stores a hashed MCP token. All of it is one SQL
 *      file run with `wrangler d1 execute`, so it is a single atomic batch.
 *   3. Prints the MCP token ONCE. Put it on the agent VM.
 *
 * `--local` targets the local D1 (`wrangler dev`); the default is --remote.
 * The service-role key is for this one command only; the running app never
 * has it.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function required(name: string, hint: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`\n${name} is not set.\n\n${hint}\n`);
    process.exit(1);
  }
  return value;
}

const email = arg("email")?.toLowerCase();
const name = arg("name");
const projectName = arg("project");
const tokenName = arg("token-name") ?? "Agent VM";
const newTokenOnly = flag("new-token");
const target = flag("local") ? "--local" : "--remote";

if (!email) {
  console.error(
    "\nUsage: npm run agent:create -- --email <address> [--name <name>] " +
      "[--project <project name>] [--token-name <label>] [--new-token] [--local]\n"
  );
  process.exit(1);
}

/** Values go into a SQL file, so quote them properly. */
const q = (value: string) => `'${value.replace(/'/g, "''")}'`;
const now = () => new Date().toISOString().replace("Z", "+00:00");

const wrangler = (args: string[]) =>
  execFileSync("npx", ["wrangler", "d1", "execute", "taskflow", target, ...args], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });

/** Runs a SELECT and returns its rows. */
function select<T>(sql: string): T[] {
  const out = wrangler(["--json", "--command", `"${sql.replace(/"/g, '\\"')}"`]);
  const parsed = JSON.parse(out.slice(out.indexOf("["))) as { results: T[] }[];
  return parsed[0]?.results ?? [];
}

/*
 * Same token format and hash as src/lib/mcp/tokens.ts. Duplicated rather than
 * imported because that module is "server-only" and refuses to load outside
 * Next.js. If the format there changes, change it here too.
 */
const TOKEN_PREFIX = "tf_live_";
function issueToken() {
  const secret = randomBytes(32).toString("base64url");
  const token = `${TOKEN_PREFIX}${secret}`;
  return {
    token,
    prefix: `${TOKEN_PREFIX}${secret.slice(0, 6)}`,
    hash: createHash("sha256").update(token).digest("hex"),
  };
}

async function createAuthUser(address: string): Promise<string> {
  const supabase = createClient(
    required("NEXT_PUBLIC_SUPABASE_URL", "See .env.example."),
    required(
      "SUPABASE_SERVICE_ROLE_KEY",
      "Supabase → Project Settings → API → service_role.\n" +
        "Set it for this command only. The app itself must never have it."
    ),
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { data, error } = await supabase.auth.admin.createUser({
    email: address,
    // Never stored or shown: the agent authenticates with its MCP token.
    password: randomBytes(32).toString("base64url"),
    email_confirm: true,
    user_metadata: name ? { name } : undefined,
  });
  if (error || !data.user) {
    throw new Error(`Could not create the auth user: ${error?.message}`);
  }

  // A hundred years. MCP tokens are checked by TaskFlow, not Supabase Auth, so
  // the agent keeps working; only a web sign-in is refused.
  const ban = await supabase.auth.admin.updateUserById(data.user.id, {
    ban_duration: "876000h",
  });
  if (ban.error) {
    console.warn(`Warning: could not ban web sign-in: ${ban.error.message}`);
  }

  return data.user.id;
}

async function main() {
  const existing = select<{ id: string; kind: string }>(
    `SELECT "id", "kind" FROM "User" WHERE "email" = ${q(email!)}`
  )[0];

  if (existing && existing.kind !== "AGENT") {
    console.error(`\n${email} already belongs to a person. Use another address.\n`);
    process.exit(1);
  }
  if (!existing && newTokenOnly) {
    console.error(`\nNo agent called ${email}. Drop --new-token to create it.\n`);
    process.exit(1);
  }

  let project: { id: string; name: string } | undefined;
  if (projectName) {
    project = select<{ id: string; name: string }>(
      `SELECT "id", "name" FROM "Project" WHERE lower("name") = ${q(projectName.toLowerCase())}`
    )[0];
    if (!project) {
      console.error(`\nNo project called "${projectName}".\n`);
      process.exit(1);
    }
  }

  let userId = existing?.id;
  if (!userId) {
    console.log(`Creating agent ${email}…`);
    userId = await createAuthUser(email!);
  }
  const stamp = q(now());
  const issued = issueToken();

  const statements = [
    `INSERT INTO "User" ("id","email","name","role","kind","status","approvedAt","emailOnAssigned","emailOnComment","emailOnDueSoon","createdAt","updatedAt")
       VALUES (${q(userId)}, ${q(email!)}, ${name ? q(name) : "NULL"}, 'MEMBER', 'AGENT', 'ACTIVE', ${stamp}, 0, 0, 0, ${stamp}, ${stamp})
       ON CONFLICT("id") DO UPDATE SET "kind"='AGENT', "role"='MEMBER', "status"='ACTIVE',
         "emailOnAssigned"=0, "emailOnComment"=0, "emailOnDueSoon"=0, "updatedAt"=${stamp}${name ? `, "name"=${q(name)}` : ""};`,
    project
      ? `INSERT INTO "ProjectMember" ("id","projectId","userId","role","createdAt")
           VALUES (${q(randomUUID())}, ${q(project.id)}, ${q(userId)}, 'EDITOR', ${stamp})
           ON CONFLICT("projectId","userId") DO UPDATE SET "role"='EDITOR';`
      : "",
    `INSERT INTO "ApiToken" ("id","userId","name","prefix","tokenHash","createdAt")
       VALUES (${q(randomUUID())}, ${q(userId)}, ${q(tokenName)}, ${q(issued.prefix)}, ${q(issued.hash)}, ${stamp});`,
  ].filter(Boolean);

  const dir = mkdtempSync(join(tmpdir(), "create-agent-"));
  try {
    const file = join(dir, "agent.sql");
    writeFileSync(file, statements.join("\n"), "utf8");
    wrangler(["--file", `"${file}"`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  if (project) console.log(`Added to "${project.name}" as editor.`);
  console.log(
    `\nAgent ready: ${email}\n\n` +
      "MCP token (shown once — put it on the agent VM, nowhere else):\n\n" +
      `  ${issued.token}\n\n` +
      "Next: configure the project's agent with PUT /api/projects/<id>/agent\n" +
      "(see docs/CODING_AGENT.md).\n"
  );
}

main().catch((error) => {
  console.error("\nFailed:", error);
  process.exit(1);
});
