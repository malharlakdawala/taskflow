import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { requireTaskProjectRole } from "@/lib/project-access";
import { formatZodError } from "@/lib/validation";
import { startAgentRun } from "@/lib/agent/dispatch";

/**
 * The coding agent's view of one task.
 *
 *   GET   — its current triage and run history (VIEWER+)
 *   POST  — run the agent on it again, e.g. after the client replied or when a
 *           person wants the agent to take over a handed-back ticket (EDITOR+).
 *           A task assigned to someone else is taken back by the project's agent.
 *   PATCH — shadow mode: record whether you agree with the triage (EDITOR+)
 */

const notFound = () => NextResponse.json({ error: "Task not found" }, { status: 404 });

async function loadTask(id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return prisma.task.findUnique({
    where: { id },
    select: { id: true, projectId: true, assigneeId: true },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const task = await loadTask(id);
  if (!task) return notFound();
  if (await requireTaskProjectRole(guard.user, task.projectId, "VIEWER")) return notFound();

  const [triage, runs] = await Promise.all([
    prisma.taskTriage.findUnique({
      where: { taskId: id },
      select: {
        size: true,
        type: true,
        confidence: true,
        reasoning: true,
        verdict: true,
        verdictNote: true,
        verdictAt: true,
        createdAt: true,
        triagedBy: { select: { email: true, name: true } },
        verdictBy: { select: { email: true, name: true } },
      },
    }),
    prisma.agentRun.findMany({
      where: { taskId: id },
      select: {
        id: true,
        status: true,
        mode: true,
        branch: true,
        prUrl: true,
        summary: true,
        error: true,
        costUsd: true,
        engine: true,
        externalUrl: true,
        queuedAt: true,
        startedAt: true,
        finishedAt: true,
      },
      orderBy: { queuedAt: "desc" },
      take: 20,
    }),
  ]);

  // A task with no project has no agent.
  const settings = task.projectId
    ? await prisma.projectAgentSettings.findUnique({
        where: { projectId: task.projectId },
        select: { mode: true, engine: true, agentUserId: true },
      })
    : null;
  return NextResponse.json({
    triage,
    runs,
    agent: settings
      ? { mode: settings.mode, engine: settings.engine, assigned: task.assigneeId === settings.agentUserId }
      : null,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const task = await loadTask(id);
  if (!task) return notFound();
  const rejection = await requireTaskProjectRole(guard.user, task.projectId, "EDITOR");
  if (rejection) return rejection;

  const settings = task.projectId
    ? await prisma.projectAgentSettings.findUnique({
        where: { projectId: task.projectId },
        select: { agentUserId: true, mode: true },
      })
    : null;
  if (!settings) {
    return NextResponse.json({ error: "This project has no agent configured" }, { status: 400 });
  }
  if (settings.mode === "OFF") {
    return NextResponse.json({ error: "The agent is switched off for this project" }, { status: 409 });
  }

  // A ticket handed back to a person is taken back by the agent, so its
  // result (PR, question, hand-over) is applied like any other run.
  const previousAssigneeId = task.assigneeId;
  if (previousAssigneeId !== settings.agentUserId) {
    await prisma.task.update({ where: { id }, data: { assigneeId: settings.agentUserId } });
  }

  const result = await startAgentRun({ taskId: id, agentUserId: settings.agentUserId });
  if (!result.started) {
    // Give the ticket back, so a refused run does not strand it with the agent.
    if (previousAssigneeId !== settings.agentUserId) {
      await prisma.task.update({ where: { id }, data: { assigneeId: previousAssigneeId } });
    }
    return NextResponse.json({ error: `Not started: ${result.reason}` }, { status: 409 });
  }
  return NextResponse.json({ runId: result.runId }, { status: 202 });
}

const verdictSchema = z.object({
  verdict: z.enum(["AGREE", "DISAGREE"]),
  note: z.string().trim().max(5_000).nullish(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const task = await loadTask(id);
  if (!task) return notFound();
  const rejection = await requireTaskProjectRole(guard.user, task.projectId, "EDITOR");
  if (rejection) return rejection;

  const parsed = verdictSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const updated = await prisma.taskTriage.updateMany({
    where: { taskId: id },
    data: {
      verdict: parsed.data.verdict,
      verdictNote: parsed.data.note ?? null,
      verdictById: guard.user.id,
      verdictAt: new Date(),
    },
  });
  if (updated.count === 0) {
    return NextResponse.json({ error: "This task has not been triaged" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
