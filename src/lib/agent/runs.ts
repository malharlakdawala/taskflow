import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { slackNotify } from "@/lib/slack/notify";
import { notifyClientOfHandover } from "@/lib/portal/updates";
import { sanitizeOrNull } from "@/lib/sanitize";
import { toRichHtml } from "@/lib/rich-text";
import {
  notifyCommentAdded,
  notifyTaskAssigned,
  notifyTaskUpdated,
  summarizeTaskChanges,
} from "@/lib/notifications/dispatch";
import type { AgentRunStatus, TaskStatus } from "@/generated/prisma/enums";

/**
 * Applying what the agent worker reports about a run.
 *
 * Claude Code updates the task itself over MCP — comments, status, handing it
 * to a person. This is the safety net underneath: the worker reports every
 * outcome, including the ones where Claude never got the chance to say
 * anything (a crash, a timeout, the subscription limit). Whatever happened, a
 * task must never sit "in progress" with nobody working on it.
 */

const TERMINAL: AgentRunStatus[] = [
  "TRIAGED",
  "PR_OPENED",
  "ESCALATED",
  "NEEDS_INFO",
  "FAILED",
  "LIMIT_REACHED",
  "TIMED_OUT",
  "CANCELLED",
];

/**
 * Outcomes after which a person has the ball. NEEDS_INFO waits on the
 * reporter and LIMIT_REACHED waits for the subscription to reset, so both
 * stay with the agent to be re-run.
 */
const HAND_TO_HUMAN: AgentRunStatus[] = [
  "TRIAGED",
  "PR_OPENED",
  "ESCALATED",
  "FAILED",
  "TIMED_OUT",
];

export const runReportSchema = z.object({
  status: z.enum([
    "RUNNING",
    "TRIAGED",
    "PR_OPENED",
    "ESCALATED",
    "NEEDS_INFO",
    "FAILED",
    "LIMIT_REACHED",
    "TIMED_OUT",
    "CANCELLED",
  ]),
  summary: z.string().trim().max(20_000).optional(),
  error: z.string().trim().max(20_000).optional(),
  branch: z.string().trim().max(255).optional(),
  prUrl: z.url().max(2_000).optional(),
  costUsd: z.number().nonnegative().optional(),
});

export type RunReport = z.infer<typeof runReportSchema>;

export type ApplyResult =
  | { ok: true; status: AgentRunStatus }
  | { ok: false; code: 404 | 409; error: string };

export async function applyRunReport(runId: string, report: RunReport): Promise<ApplyResult> {
  const run = await prisma.agentRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      status: true,
      mode: true,
      taskId: true,
      agentUserId: true,
      project: { select: { agentSettings: { select: { escalateToUserId: true } } } },
    },
  });
  if (!run) return { ok: false, code: 404, error: "Run not found" };

  // A finished run stays finished: a late or repeated report must not reopen
  // it or shuffle the task between people a second time.
  if (TERMINAL.includes(run.status)) {
    return { ok: false, code: 409, error: `Run already finished as ${run.status}` };
  }

  const now = new Date();
  const terminal = TERMINAL.includes(report.status);

  await prisma.agentRun.update({
    where: { id: runId },
    data: {
      status: report.status,
      ...(report.status === "RUNNING" && { startedAt: now }),
      ...(terminal && { finishedAt: now }),
      ...(report.summary !== undefined && { summary: report.summary }),
      ...(report.error !== undefined && { error: report.error }),
      ...(report.branch !== undefined && { branch: report.branch }),
      ...(report.prUrl !== undefined && { prUrl: report.prUrl }),
      ...(report.costUsd !== undefined && { costUsd: report.costUsd }),
    },
  });

  const task = await prisma.task.findUnique({
    where: { id: run.taskId },
    select: { status: true, assigneeId: true },
  });
  if (!task) return { ok: true, status: report.status };

  const actorId = run.agentUserId;
  const stillWithAgent = task.assigneeId === run.agentUserId;

  // A run starting doesn't move the card: most runs only triage, and the
  // task goes straight back to a person. Claude moves it to IN_PROGRESS
  // itself when it starts a fix. A PR is unambiguous, so that one we enforce
  // even if Claude forgot.
  if (report.status === "PR_OPENED" && task.status !== "IN_REVIEW" && task.status !== "DONE") {
    await setStatus(run.taskId, task.status, "IN_REVIEW", actorId);
  }

  // Outcomes Claude may not have been able to explain itself.
  const note = noteFor(report);
  if (note && !(await agentAlreadyLinked(run.taskId, actorId, report.prUrl))) {
    await postComment(run.taskId, actorId, note);
  }

  const escalateTo = run.project.agentSettings?.escalateToUserId ?? null;
  if (stillWithAgent && escalateTo && HAND_TO_HUMAN.includes(report.status)) {
    await prisma.task.update({
      where: { id: run.taskId },
      data: { assigneeId: escalateTo },
    });
    await notifyTaskAssigned({
      taskId: run.taskId,
      assigneeId: escalateTo,
      previousAssigneeId: run.agentUserId,
      actorId,
    });
    // Posted as the agent, like the other automatic updates: it must not read as words a teammate wrote.
    await notifyClientOfHandover({ taskId: run.taskId, runStatus: report.status, authorId: actorId });
  }

  await slackForReport(run.taskId, run.status, report);
  return { ok: true, status: report.status };
}

/** The Slack update for what the agent just reported, if it is one worth a message. */
async function slackForReport(taskId: string, before: AgentRunStatus, report: RunReport): Promise<void> {
  switch (report.status) {
    case "RUNNING":
      if (before !== "RUNNING") await slackNotify(taskId, "working");
      return;
    case "PR_OPENED":
      return slackNotify(taskId, "pr_opened", { prUrl: report.prUrl, detail: report.summary });
    case "TRIAGED":
    case "ESCALATED":
      return slackNotify(taskId, "handed_over", { detail: report.summary });
    case "NEEDS_INFO":
      return slackNotify(taskId, "needs_info", { detail: report.summary });
    case "FAILED":
    case "TIMED_OUT":
    case "LIMIT_REACHED":
      return slackNotify(taskId, "failed", { detail: report.error ?? report.summary });
    default:
      return;
  }
}

/** A comment for outcomes where the worker, not Claude, knows what happened. */
/** Claude normally posts the PR link itself; don't repeat it. */
async function agentAlreadyLinked(
  taskId: string,
  agentUserId: string,
  prUrl: string | null | undefined
): Promise<boolean> {
  if (!prUrl) return false;
  // Comment bodies are JSON, so look for the link in the agent's own comments
  // here rather than with a database-specific text search.
  const comments = await prisma.comment.findMany({
    where: { taskId, authorId: agentUserId },
    select: { content: true },
  });
  return comments.some((comment) => JSON.stringify(comment.content).includes(prUrl));
}

function noteFor(report: RunReport): string | null {
  switch (report.status) {
    case "FAILED":
      return (
        "**The coding agent could not finish this task.**\n\n" +
        (report.error ? `Reason: ${report.error}\n\n` : "") +
        "A person needs to pick it up."
      );
    case "TIMED_OUT":
      return "**The coding agent ran out of time on this task.** A person needs to pick it up.";
    case "LIMIT_REACHED":
      return (
        "**The coding agent hit its usage limit before finishing.** " +
        "The task stays with the agent; re-run it once the limit resets."
      );
    case "PR_OPENED":
      return report.prUrl ? `Pull request opened: ${report.prUrl}` : null;
    default:
      return null;
  }
}

async function setStatus(
  taskId: string,
  from: TaskStatus,
  to: TaskStatus,
  actorId: string
): Promise<void> {
  await prisma.task.update({ where: { id: taskId }, data: { status: to } });
  const changes = summarizeTaskChanges({ status: from }, { status: to });
  if (changes.length > 0) {
    await notifyTaskUpdated({ taskId, changes, actorId });
  }
}

async function postComment(taskId: string, authorId: string, markdown: string): Promise<void> {
  const content = sanitizeOrNull(toRichHtml(markdown));
  if (!content) return;
  const comment = await prisma.comment.create({
    data: { content, taskId, authorId },
    select: { id: true },
  });
  await notifyCommentAdded({ taskId, commentId: comment.id, commentHtml: content, actorId: authorId });
}
