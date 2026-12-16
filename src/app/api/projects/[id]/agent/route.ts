import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin, requireMember } from "@/lib/auth";
import { requireProjectRole } from "@/lib/project-access";
import { formatZodError } from "@/lib/validation";

/**
 * A project's coding-agent settings.
 *
 *   GET    — anyone on the project (VIEWER+) can see how its agent is set up
 *   PUT    — admin only: create or replace the settings
 *   DELETE — admin only: remove the agent from the project
 *
 * Writing is admin-only because these settings decide what an autonomous
 * agent may do to a client's repository. Nothing here is secret — repo URL,
 * commands, globs — so reading is open to the project.
 */

const SETTINGS_SELECT = {
  mode: true,
  engine: true,
  repoUrl: true,
  baseBranch: true,
  installCommand: true,
  buildCommand: true,
  testCommand: true,
  lintCommand: true,
  database: true,
  dbSetupCommand: true,
  dbSeedCommand: true,
  blockedPaths: true,
  maxDiffLines: true,
  instructions: true,
  updatedAt: true,
  agentUser: { select: { id: true, email: true, name: true } },
  escalateTo: { select: { id: true, email: true, name: true } },
} as const;

const optionalText = z
  .string()
  .trim()
  .max(1_000)
  .nullish()
  .transform((value) => value || null);

const settingsSchema = z.object({
  agentEmail: z.email(),
  mode: z.enum(["OFF", "TRIAGE_ONLY", "FIX", "AUTO_MERGE"]).default("TRIAGE_ONLY"),
  engine: z.enum(["CLAUDE_WORKER", "DEVIN"]).default("CLAUDE_WORKER"),
  repoUrl: z
    .url()
    .refine((value) => /^https:\/\/github\.com\/[^/]+\/[^/]+?(\.git)?\/?$/.test(value), {
      message: "Expected a GitHub repository URL, e.g. https://github.com/org/repo",
    }),
  baseBranch: z.string().trim().min(1).max(255).default("dev"),
  installCommand: optionalText,
  buildCommand: optionalText,
  testCommand: optionalText,
  lintCommand: optionalText,
  database: z.enum(["NONE", "POSTGRES", "MYSQL", "SQLITE", "D1", "MONGODB"]).default("NONE"),
  dbSetupCommand: optionalText,
  dbSeedCommand: optionalText,
  blockedPaths: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
  maxDiffLines: z.number().int().min(1).max(10_000).default(200),
  escalateToEmail: z.email().nullish(),
  instructions: z.string().trim().max(20_000).nullish().transform((v) => v || null),
}).refine((value) => value.mode === "OFF" || value.mode === "TRIAGE_ONLY" || !/^(main|master|production|prod)$/i.test(value.baseBranch), {
  message: "A fixing agent must work against a dev branch, not production",
  path: ["baseBranch"],
});

const notFound = () => NextResponse.json({ error: "Project not found" }, { status: 404 });

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();
  const rejection = await requireProjectRole(guard.user, id, "VIEWER");
  if (rejection) return rejection;

  const settings = await prisma.projectAgentSettings.findUnique({
    where: { projectId: id },
    select: SETTINGS_SELECT,
  });
  return NextResponse.json(settings);
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  const project = await prisma.project.findUnique({ where: { id }, select: { id: true } });
  if (!project) return notFound();

  const parsed = settingsSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }
  const { agentEmail, escalateToEmail, ...fields } = parsed.data;

  const agent = await prisma.user.findUnique({
    where: { email: agentEmail.toLowerCase() },
    select: { id: true, kind: true, status: true },
  });
  if (!agent || agent.kind !== "AGENT") {
    return NextResponse.json(
      { error: `${agentEmail} is not an agent account — create one with npm run agent:create` },
      { status: 400 }
    );
  }
  if (agent.status !== "ACTIVE") {
    return NextResponse.json({ error: `${agentEmail} is not active` }, { status: 400 });
  }

  let escalateToUserId: string | null = null;
  if (escalateToEmail) {
    const person = await prisma.user.findUnique({
      where: { email: escalateToEmail.toLowerCase() },
      select: { id: true, kind: true, status: true },
    });
    if (!person || person.kind !== "HUMAN" || person.status !== "ACTIVE") {
      return NextResponse.json(
        { error: `${escalateToEmail} must be an active member (not an agent)` },
        { status: 400 }
      );
    }
    escalateToUserId = person.id;
  }

  const data = { ...fields, agentUserId: agent.id, escalateToUserId };

  // Two idempotent upserts, run in turn: D1 has no interactive transactions, and
  // a retry after a half-finished save simply completes it.
  const settings = await prisma.projectAgentSettings.upsert({
    where: { projectId: id },
    create: { projectId: id, ...data },
    update: data,
    select: SETTINGS_SELECT,
  });
  // The agent needs EDITOR on the project to move cards and comment. Admins
  // can't be agents (a trigger forbids it), so this is the agent's only way
  // in, and it is exactly as much as any editor has.
  await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId: id, userId: agent.id } },
    create: { projectId: id, userId: agent.id, role: "EDITOR" },
    update: { role: "EDITOR" },
  });

  return NextResponse.json(settings);
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  await prisma.projectAgentSettings.deleteMany({ where: { projectId: id } });
  return NextResponse.json({ ok: true });
}
