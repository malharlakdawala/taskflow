import "server-only";

import { prisma } from "@/lib/prisma";
import { appUrl } from "@/lib/email/client";
import { taskPath } from "@/lib/notifications/record";
import { notifyCommentAdded } from "@/lib/notifications/dispatch";
import { postClientUpdate } from "@/lib/portal/updates";
import { applyRunReport } from "@/lib/agent/runs";
import { getFile, keyFromUrl } from "@/lib/storage";
import { sanitizeOrNull } from "@/lib/sanitize";
import { toRichHtml } from "@/lib/rich-text";
import { toPlainText } from "@/lib/utils";
import { reportError } from "@/lib/report-error";
import {
  DEVIN_OUTPUT_SCHEMA,
  branchFor,
  buildDevinPrompt,
  judgeSession,
  parseDevinOutput,
  type DevinResult,
  type DevinTask,
} from "@/lib/agent/devin-logic";

/**
 * The Devin engine: a hosted coding agent driven through Devin's API.
 *
 * TaskFlow starts a session with the ticket, the product's rules and a strict
 * result format, then a scheduled job (pollDevinRuns) reads the session. When
 * Devin has handed back its structured result, the same code path the Claude
 * worker uses (applyRunReport) moves the ticket, tells the client, hands it to
 * a person and posts to Slack. A person still approves and merges every PR.
 *
 * DEVIN_API_KEY (a service-user key) is a worker secret. DEVIN_ORG_ID is
 * optional: without it the organisation is read from the key itself.
 */

const BASE = "https://api.devin.ai/v3";
const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

const apiKey = () => process.env.DEVIN_API_KEY?.trim() || null;

type ApiResult = { ok: boolean; status: number; body: Record<string, unknown> };

async function devin(path: string, init: RequestInit = {}, timeoutMs = 25_000): Promise<ApiResult> {
  const key = apiKey();
  if (!key) return { ok: false, status: 0, body: { detail: "DEVIN_API_KEY is not set" } };
  try {
    const response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: response.ok, status: response.status, body };
  } catch (error) {
    return { ok: false, status: 0, body: { detail: error instanceof Error ? error.message : String(error) } };
  }
}

const failure = (r: ApiResult) => `Devin answered ${r.status || "no response"}: ${String(r.body.detail ?? r.body.title ?? "").slice(0, 300)}`;

let cachedOrg: string | null = null;
async function orgId(): Promise<string | null> {
  const fixed = process.env.DEVIN_ORG_ID?.trim();
  if (fixed) return fixed;
  if (cachedOrg) return cachedOrg;
  const self = await devin("/self");
  cachedOrg = self.ok && typeof self.body.org_id === "string" ? self.body.org_id : null;
  return cachedOrg;
}

/** Uploads the ticket's screenshots to Devin; returns the URLs it can read. Best effort: a failed upload never blocks the run. */
async function uploadAttachments(org: string, attachments: { url: string; filename: string; mimeType: string }[]): Promise<{ urls: string[]; names: string[] }> {
  const urls: string[] = [];
  const names: string[] = [];
  for (const attachment of attachments.slice(0, MAX_ATTACHMENTS)) {
    try {
      const key = keyFromUrl(attachment.url);
      const file = key ? await getFile(key) : null;
      if (!file || file.size > MAX_ATTACHMENT_BYTES) continue;
      const form = new FormData();
      form.append("file", new Blob([file.bytes as unknown as BlobPart], { type: attachment.mimeType || "application/octet-stream" }), attachment.filename);
      const up = await devin(`/organizations/${org}/attachments`, { method: "POST", body: form }, 40_000);
      if (up.ok && typeof up.body.url === "string") {
        urls.push(up.body.url);
        names.push(attachment.filename);
      }
    } catch (error) {
      console.error("[devin] attachment upload failed:", error);
    }
  }
  return { urls, names };
}

/**
 * Starts Devin on a run's ticket. Returns an error message, or null once the
 * session exists and the run is marked RUNNING.
 */
export async function dispatchToDevin(runId: string): Promise<string | null> {
  if (!apiKey()) return "DEVIN_API_KEY is not set";
  const org = await orgId();
  if (!org) return "could not resolve the Devin organisation (check DEVIN_API_KEY)";

  const run = await prisma.agentRun.findUnique({
    where: { id: runId },
    select: {
      id: true,
      taskId: true,
      mode: true,
      agentUserId: true,
      task: {
        select: {
          title: true,
          description: true,
          attachments: { select: { url: true, filename: true, mimeType: true }, orderBy: { createdAt: "asc" }, take: MAX_ATTACHMENTS },
          comments: {
            where: { clientVisible: true },
            orderBy: { createdAt: "asc" },
            take: 12,
            select: { content: true, author: { select: { role: true, kind: true } } },
          },
          project: {
            select: {
              name: true,
              agentSettings: {
                select: { repoUrl: true, baseBranch: true, installCommand: true, lintCommand: true, buildCommand: true, testCommand: true, blockedPaths: true, maxDiffLines: true, instructions: true },
              },
            },
          },
        },
      },
    },
  });
  const settings = run?.task.project?.agentSettings;
  if (!run || !run.task.project || !settings) return "run or project settings not found";
  if (run.mode === "OFF") return "agent mode is OFF";

  const { urls, names } = await uploadAttachments(org, run.task.attachments);

  const thread = run.task.comments
    .map((c) => ({
      from: c.author.kind === "AGENT" ? "our assistant" : c.author.role === "CLIENT" ? "the client" : "our team",
      text: toPlainText(typeof c.content === "string" ? c.content : ""),
    }))
    .filter((c) => c.text);

  const task: DevinTask = {
    taskId: run.taskId,
    taskUrl: `${appUrl()}${taskPath(run.taskId)}`,
    title: run.task.title,
    description: toPlainText(typeof run.task.description === "string" ? run.task.description : ""),
    project: run.task.project.name,
    repoUrl: settings.repoUrl,
    baseBranch: settings.baseBranch,
    mode: run.mode,
    installCommand: settings.installCommand,
    lintCommand: settings.lintCommand,
    buildCommand: settings.buildCommand,
    testCommand: settings.testCommand,
    blockedPaths: Array.isArray(settings.blockedPaths) ? settings.blockedPaths.filter((p): p is string => typeof p === "string") : [],
    maxDiffLines: settings.maxDiffLines,
    notes: settings.instructions,
    attachmentNames: names,
    thread,
  };

  const created = await devin(`/organizations/${org}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: buildDevinPrompt(task),
      title: `TaskFlow ${run.taskId.slice(0, 8)}: ${run.task.title}`.slice(0, 120),
      tags: ["taskflow", `task-${run.taskId.slice(0, 8)}`],
      max_acu_limit: Number(process.env.DEVIN_MAX_ACU ?? 5),
      attachment_urls: urls.length ? urls : undefined,
      structured_output_schema: DEVIN_OUTPUT_SCHEMA,
      structured_output_required: true,
    }),
  }, 40_000);
  if (!created.ok || typeof created.body.session_id !== "string") return failure(created);

  await prisma.agentRun.update({
    where: { id: runId },
    data: { engine: "DEVIN", externalId: created.body.session_id, externalUrl: typeof created.body.url === "string" ? created.body.url : null, branch: branchFor(run.taskId) },
  });
  // Marks it RUNNING and tells Slack the agent has started.
  await applyRunReport(runId, { status: "RUNNING" });
  return null;
}

/* -------------------------------------------------------------------------- */
/* Reading sessions back                                                       */
/* -------------------------------------------------------------------------- */

const SIZE_LABEL = { MINOR: "Minor", MEDIUM: "Medium", MAJOR: "Major", NEEDS_INFO: "Needs info" } as const;

/** An internal comment from the agent, which also notifies whoever owns the ticket. */
async function agentNote(taskId: string, agentUserId: string, markdown: string) {
  const content = sanitizeOrNull(toRichHtml(markdown));
  if (!content) return;
  const comment = await prisma.comment.create({ data: { taskId, authorId: agentUserId, content, clientVisible: false }, select: { id: true } });
  await notifyCommentAdded({ taskId, commentId: comment.id, commentHtml: content, actorId: agentUserId });
}

async function applyResult(run: { id: string; taskId: string; agentUserId: string }, result: DevinResult) {
  // Same record the Claude agent leaves with set_triage, so the team sees one format.
  const fields = {
    size: result.size,
    type: result.type,
    confidence: result.confidence,
    reasoning: result.reasoning,
    triagedById: run.agentUserId,
    verdict: null,
    verdictNote: null,
    verdictById: null,
    verdictAt: null,
  };
  await prisma.taskTriage.upsert({ where: { taskId: run.taskId }, create: { taskId: run.taskId, ...fields }, update: fields });
  const typeLabel = result.type.charAt(0) + result.type.slice(1).toLowerCase();
  await agentNote(run.taskId, run.agentUserId, `**Triage: ${SIZE_LABEL[result.size]} · ${typeLabel}** (confidence ${Math.round(result.confidence * 100)}%)\n\n${result.reasoning}`);

  switch (result.outcome) {
    case "PR_OPENED":
      await agentNote(run.taskId, run.agentUserId, `**Fix ready for review:** ${result.prUrl}\n\n${result.summary}`);
      await applyRunReport(run.id, { status: "PR_OPENED", prUrl: result.prUrl ?? undefined, summary: result.summary });
      return;
    case "ESCALATED":
      if (result.handoverNote) await agentNote(run.taskId, run.agentUserId, `**Handing over to a person.**\n\n${result.handoverNote}`);
      await applyRunReport(run.id, { status: "ESCALATED", summary: result.summary });
      return;
    case "NEEDS_INFO":
      // The one thing a client reads from the agent: a single plain question.
      await postClientUpdate({ taskId: run.taskId, authorId: run.agentUserId, text: result.clientQuestion ?? "" });
      await applyRunReport(run.id, { status: "NEEDS_INFO", summary: result.summary });
      return;
    case "TRIAGED":
      await applyRunReport(run.id, { status: "TRIAGED", summary: result.summary });
      return;
    case "FAILED":
      await applyRunReport(run.id, { status: "FAILED", error: result.summary || "Devin could not finish", summary: result.summary });
      return;
  }
}

/** Reads every live Devin run once. Safe to call often and to overlap: a finished run is never reapplied. */
export async function pollDevinRuns(): Promise<{ checked: number; finished: number }> {
  if (!apiKey()) return { checked: 0, finished: 0 };
  const runs = await prisma.agentRun.findMany({
    where: { engine: "DEVIN", status: { in: ["QUEUED", "RUNNING"] }, externalId: { not: null } },
    orderBy: { queuedAt: "asc" },
    take: 10,
    select: { id: true, taskId: true, agentUserId: true, externalId: true, mode: true, project: { select: { agentSettings: { select: { repoUrl: true } } } } },
  });
  if (!runs.length) return { checked: 0, finished: 0 };
  const org = await orgId();
  if (!org) return { checked: 0, finished: 0 };

  let finished = 0;
  for (const run of runs) {
    try {
      const session = await devin(`/organizations/${org}/sessions/${run.externalId}`);
      if (!session.ok) {
        // A session that no longer exists will never answer: write it off rather than poll forever.
        if (session.status === 404 || session.status === 410) {
          await applyRunReport(run.id, { status: "FAILED", error: "The Devin session no longer exists" });
          finished++;
        }
        continue;
      }
      const b = session.body;
      const verdict = judgeSession(
        { status: String(b.status ?? ""), statusDetail: typeof b.status_detail === "string" ? b.status_detail : null, structuredOutput: b.structured_output ?? null, createdAt: Number(b.created_at ?? 0) },
        Math.floor(Date.now() / 1000),
        undefined,
        run.mode
      );
      if (verdict.kind === "wait") continue;

      // Re-read: another poll may have finished this run while we waited on Devin.
      const live = await prisma.agentRun.findUnique({ where: { id: run.id }, select: { status: true } });
      if (!live || (live.status !== "QUEUED" && live.status !== "RUNNING")) continue;

      if (verdict.kind === "failed") {
        await applyRunReport(run.id, { status: "FAILED", error: verdict.reason });
      } else {
        const parsed = parseDevinOutput(verdict.output, run.project.agentSettings?.repoUrl ?? "");
        if (parsed.ok) await applyResult(run, parsed.result);
        else await applyRunReport(run.id, { status: "FAILED", error: `Devin's result could not be used: ${parsed.reason}` });
      }
      finished++;
    } catch (error) {
      console.error("[devin] poll failed for run", run.id, error);
      reportError("devin.poll", error, { extra: { runId: run.id } });
    }
  }
  return { checked: runs.length, finished };
}
