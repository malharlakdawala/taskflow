import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { appUrl } from "@/lib/email/client";
import { taskPath } from "@/lib/notifications/record";
import { reportError } from "@/lib/report-error";
import { dispatchSecret } from "@/lib/agent/secrets";
import { dispatchToDevin } from "@/lib/agent/devin";

/**
 * Handing a task to the coding agent.
 *
 * Assigning a task to an agent user is the trigger — from the board, the REST
 * API or MCP alike, because all three end up in notifyTaskAssigned, which
 * calls maybeStartAgentRun. That keeps "who decides the agent should work on
 * this" a normal, visible TaskFlow action rather than a hidden side channel.
 *
 * TaskFlow does not run the agent. It records an AgentRun and POSTs a small
 * job description to AGENT_DISPATCH_URL — the n8n webhook in production, or
 * the agent worker directly while testing. Everything the agent needs beyond
 * where to clone from, it reads over MCP with get_agent_brief.
 */

export interface AgentJob {
  runId: string;
  taskId: string;
  taskUrl: string;
  mode: "TRIAGE_ONLY" | "FIX" | "AUTO_MERGE";
  project: { id: string; name: string };
  agent: { email: string };
  /** installCommand lets the worker install and cache dependencies the way this project does; null means the lockfile's default. */
  repo: { url: string; baseBranch: string; installCommand: string | null };
  /** Where the worker reports progress and the outcome. */
  callbackUrl: string;
  /** The TaskFlow MCP endpoint Claude Code connects to. */
  mcpUrl: string;
  /** Files attached to the task (screenshots, logs); the worker fetches them by id. */
  attachments: { id: string; filename: string; mimeType: string; size: number }[];
}

/** Comfortably longer than the worker's own job timeout (30 minutes by default). */
const STALE_RUN_MINUTES = Number(process.env.AGENT_STALE_RUN_MINUTES ?? 120);

export type StartResult =
  | { started: true; runId: string }
  | { started: false; reason: string };

/**
 * Called on every assignment. Cheap when the assignee is a person: one
 * indexed lookup, then out.
 */
export async function maybeStartAgentRun({
  taskId,
  assigneeId,
}: {
  taskId: string;
  assigneeId: string | null;
}): Promise<void> {
  if (!assigneeId) return;

  try {
    const assignee = await prisma.user.findUnique({
      where: { id: assigneeId },
      select: { kind: true },
    });
    if (assignee?.kind !== "AGENT") return;

    const result = await startAgentRun({ taskId, agentUserId: assigneeId });
    if (!result.started) {
      console.info(`[agent] not starting a run for task ${taskId}: ${result.reason}`);
    }
  } catch (error) {
    console.error("[agent] could not start a run:", error);
    reportError("agent.dispatch", error, {
      extra: { taskId },
    });
  }
}

/**
 * Records a run and dispatches it. Also the entry point for re-running a task
 * by hand (POST /api/tasks/[id]/agent), e.g. after the client replied.
 */
export async function startAgentRun({
  taskId,
  agentUserId,
}: {
  taskId: string;
  agentUserId: string;
}): Promise<StartResult> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      projectId: true,
      attachments: {
        select: { id: true, filename: true, mimeType: true, fileSize: true },
        orderBy: { createdAt: "asc" },
        take: 10,
      },
      project: {
        select: {
          id: true,
          name: true,
          agentSettings: {
            select: { agentUserId: true, mode: true, engine: true, repoUrl: true, baseBranch: true, installCommand: true },
          },
        },
      },
    },
  });

  if (!task) return { started: false, reason: "task not found" };
  if (!task.project) return { started: false, reason: "task is not in a project" };

  const settings = task.project.agentSettings;
  if (!settings) return { started: false, reason: "project has no agent configured" };
  if (settings.agentUserId !== agentUserId) {
    return { started: false, reason: "this agent is not the project's agent" };
  }
  if (settings.mode === "OFF") return { started: false, reason: "agent mode is OFF" };

  const agent = await prisma.user.findUnique({
    where: { id: agentUserId },
    select: { email: true, status: true },
  });
  if (!agent || agent.status !== "ACTIVE") {
    return { started: false, reason: "agent account is not active" };
  }

  // A run the worker never picked up (VM down, dispatcher lost the job) would
  // otherwise block this task forever: only one live run is allowed per task.
  // Anything live for longer than any real run could take is written off.
  const staleBefore = new Date(Date.now() - STALE_RUN_MINUTES * 60_000);
  await prisma.agentRun.updateMany({
    where: { taskId, status: { in: ["QUEUED", "RUNNING"] }, queuedAt: { lt: staleBefore } },
    data: {
      status: "TIMED_OUT",
      finishedAt: new Date(),
      error: `No result from the agent worker within ${STALE_RUN_MINUTES} minutes`,
    },
  });

  let run;
  try {
    run = await prisma.agentRun.create({
      data: {
        taskId,
        projectId: task.project.id,
        agentUserId,
        mode: settings.mode,
        engine: settings.engine,
      },
      select: { id: true },
    });
  } catch (error) {
    // The partial unique index allows one QUEUED/RUNNING run per task.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { started: false, reason: "a run is already in progress for this task" };
    }
    throw error;
  }

  const base = appUrl();
  const job: AgentJob = {
    runId: run.id,
    taskId,
    taskUrl: `${base}${taskPath(taskId)}`,
    mode: settings.mode,
    project: { id: task.project.id, name: task.project.name },
    agent: { email: agent.email },
    repo: { url: settings.repoUrl, baseBranch: settings.baseBranch, installCommand: settings.installCommand },
    callbackUrl: `${base}/api/agent/runs/${run.id}`,
    mcpUrl: `${base}/api/mcp`,
    attachments: task.attachments.map((a) => ({ id: a.id, filename: a.filename, mimeType: a.mimeType, size: a.fileSize })),
  };

  // The engine decides who does the work; everything after that (run record,
  // reports, notifications) is the same for both.
  const failure = settings.engine === "DEVIN" ? await dispatchToDevin(run.id) : await sendJob(job);
  if (failure) {
    // Imported lazily: runs.ts pulls in the notification dispatcher, which
    // itself imports this module.
    const { applyRunReport } = await import("@/lib/agent/runs");
    await applyRunReport(run.id, { status: "FAILED", error: `Dispatch failed: ${failure}` });
    return { started: false, reason: `dispatch failed: ${failure}` };
  }

  return { started: true, runId: run.id };
}

/** Returns an error message, or null on success. */
async function sendJob(job: AgentJob): Promise<string | null> {
  const url = process.env.AGENT_DISPATCH_URL?.trim();
  const secret = dispatchSecret();
  if (!url || !secret) {
    return "AGENT_DISPATCH_URL or AGENT_DISPATCH_SECRET is not set";
  }

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(job),
      // The dispatcher only has to accept the job, not do it.
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return `dispatcher answered ${response.status}`;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
