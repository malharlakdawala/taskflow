/**
 * Creates a coding-agent account and issues its MCP token.
 *
 *   npm run agent:create -- --email claude-stockify@coldocean.io \
 *     --name "Claude · Stockify" --project "Stockify"
 *
 *   # an existing agent, new token (e.g. after rotating the old one):
 *   npm run agent:create -- --email claude-stockify@coldocean.io --new-token
 *
 * What it does:
 *   1. Creates a Supabase Auth user with a random password nobody keeps, and
 *      bans its login — the agent never uses the web app.
 *   2. Marks the mirrored TaskFlow user as an active AGENT member, with every
 *      email notification off (nobody reads that inbox).
 *   3. Optionally adds it to a project as EDITOR.
 *   4. Issues an MCP token and prints it ONCE. Put it on the agent VM.
 *
 * Needs SUPABASE_SERVICE_ROLE_KEY for step 1, exactly like `npm run seed`:
 * set it for this one command only. The running app never has it.
 */

import { createHash, randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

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

if (!email) {
  console.error(
    "\nUsage: npm run agent:create -- --email <address> [--name <name>] " +
      "[--project <project name>] [--token-name <label>] [--new-token]\n"
  );
  process.exit(1);
}

const DATABASE_URL = required("DATABASE_URL", "See .env.example.");
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: DATABASE_URL }, { schema: "taskflow" }),
});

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
  let user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, kind: true },
  });

  if (user && user.kind !== "AGENT") {
    console.error(`\n${email} already belongs to a person. Use another address.\n`);
    process.exit(1);
  }
  if (!user && newTokenOnly) {
    console.error(`\nNo agent called ${email}. Drop --new-token to create it.\n`);
    process.exit(1);
  }

  if (!user) {
    console.log(`Creating agent ${email}…`);
    const id = await createAuthUser(email!);
    // The on_auth_user_created trigger has mirrored it into taskflow."User".
    user = { id, kind: "AGENT" };
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      kind: "AGENT",
      // Never an admin — the database refuses it anyway.
      role: "MEMBER",
      status: "ACTIVE",
      approvedAt: new Date(),
      emailOnAssigned: false,
      emailOnComment: false,
      emailOnDueSoon: false,
      ...(name && { name }),
    },
  });

  if (projectName) {
    const project = await prisma.project.findFirst({
      where: { name: { equals: projectName, mode: "insensitive" } },
      select: { id: true, name: true },
    });
    if (!project) {
      console.error(`\nNo project called "${projectName}".\n`);
      process.exit(1);
    }
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: project.id, userId: user.id } },
      create: { projectId: project.id, userId: user.id, role: "EDITOR" },
      update: { role: "EDITOR" },
    });
    console.log(`Added to "${project.name}" as editor.`);
  }

  const issued = issueToken();
  await prisma.apiToken.create({
    data: { userId: user.id, name: tokenName, prefix: issued.prefix, tokenHash: issued.hash },
  });

  console.log(
    `\nAgent ready: ${email}\n\n` +
      "MCP token (shown once — put it on the agent VM, nowhere else):\n\n" +
      `  ${issued.token}\n\n` +
      "Next: configure the project's agent with PUT /api/projects/<id>/agent\n" +
      "(see docs/CODING_AGENT.md).\n"
  );
}

main()
  .catch((error) => {
    console.error("\nFailed:", error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
