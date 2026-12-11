import "server-only";

import { prisma } from "@/lib/prisma";
import { textToHtml } from "@/lib/portal/access";
import { postClientUpdate } from "@/lib/portal/updates";
import { notifyCommentAdded } from "@/lib/notifications/dispatch";
import { classify, repoKey } from "@/lib/github/events";
import { slackNotify } from "@/lib/slack/notify";

/**
 * Applies a GitHub webhook to the agent run it belongs to.
 *
 * PR merged into the base branch  → record it, tell the team.
 * That commit deployed to dev     → record the dev URL, tell the team, and tell
 *                                   the client the fix is on the test site and
 *                                   being verified.
 *
 * A person approved the merge and a person verifies on the dev site; nothing
 * here marks the ticket Done. Both steps are idempotent, because GitHub
 * redelivers webhooks.
 */
export async function handleGithubEvent(event: string | null, payload: unknown): Promise<{ handled: boolean; detail: string }> {
  const action = classify(event, payload);
  if (action.kind === "ignore") return { handled: false, detail: action.reason };

  if (action.kind === "merged") {
    const byRun = action.task ? null : await prisma.agentRun.findFirst({ where: { prUrl: action.prUrl }, orderBy: { queuedAt: "desc" }, select: { taskId: true } });
    if (!action.task && !byRun) return { handled: false, detail: "not an agent pull request" };
    const task = action.task?.taskId
      ? await prisma.task.findUnique({ where: { id: action.task.taskId }, select: TASK_SELECT })
      : action.task
        ? await prisma.task.findFirst({ where: { id: { startsWith: action.task.shortId } }, select: TASK_SELECT })
        : await prisma.task.findUnique({ where: { id: byRun!.taskId }, select: TASK_SELECT });
    const settings = task?.project?.agentSettings;
    if (!task || !settings) return { handled: false, detail: "no matching agent task" };
    if (repoKey(settings.repoUrl) !== action.repo) return { handled: false, detail: "repository does not match the project" };
    // Only a merge into the branch the agent works against counts.
    if (action.baseRef !== settings.baseBranch) return { handled: false, detail: `merged into ${action.baseRef}, not ${settings.baseBranch}` };

    const run = await prisma.agentRun.findFirst({
      where: { taskId: task.id, OR: [{ prUrl: action.prUrl }, { status: "PR_OPENED" }] },
      orderBy: { queuedAt: "desc" },
      select: { id: true, mergedAt: true },
    });
    if (!run) return { handled: false, detail: "no pull-request run for this task" };
    if (run.mergedAt) return { handled: true, detail: "already recorded" };

    await prisma.agentRun.update({ where: { id: run.id }, data: { mergedAt: new Date(), mergeSha: action.mergeSha } });
    await teamNote(task.id, settings.agentUserId, `The pull request was merged into ${settings.baseBranch}: ${action.prUrl}\nWaiting for the dev site to deploy it.`);
    await slackNotify(task.id, "merged", { prUrl: action.prUrl });
    return { handled: true, detail: "merge recorded" };
  }

  // deployed
  const run = await prisma.agentRun.findFirst({
    where: { mergeSha: action.sha, deployedAt: null },
    orderBy: { queuedAt: "desc" },
    select: { id: true, taskId: true, task: { select: TASK_SELECT } },
  });
  const settings = run?.task.project?.agentSettings;
  if (!run || !settings) return { handled: false, detail: "no merged run for this commit" };
  if (repoKey(settings.repoUrl) !== action.repo) return { handled: false, detail: "repository does not match the project" };
  // A workflow run names its branch: only the base branch's deploy is the dev site.
  if (action.branch && action.branch !== settings.baseBranch) return { handled: false, detail: `deployed from ${action.branch}, not ${settings.baseBranch}` };

  await prisma.agentRun.update({ where: { id: run.id }, data: { deployedAt: new Date(), devUrl: action.url } });
  await teamNote(
    run.taskId,
    settings.agentUserId,
    `The fix is deployed to the ${action.environment} site${action.url ? `: ${action.url}` : ""}\nPlease verify it there. When it is right, move the ticket to Done and the client is told.`
  );
  // Plain words, and no URL: the client usually cannot open the dev site.
  await postClientUpdate({
    taskId: run.taskId,
    authorId: settings.agentUserId,
    text: "The fix is now on our test site and our team is checking it before it goes live. We will tell you as soon as it is done.",
  });
  await slackNotify(run.taskId, "deployed", { devUrl: action.url });
  return { handled: true, detail: "deployment recorded" };
}

const TASK_SELECT = {
  id: true,
  project: { select: { agentSettings: { select: { repoUrl: true, baseBranch: true, agentUserId: true } } } },
} as const;

/** An internal comment from the agent, which also notifies whoever owns the ticket. */
async function teamNote(taskId: string, agentUserId: string, text: string) {
  const content = textToHtml(text);
  const comment = await prisma.comment.create({
    data: { taskId, authorId: agentUserId, content, clientVisible: false },
    select: { id: true },
  });
  await notifyCommentAdded({ taskId, commentId: comment.id, commentHtml: content, actorId: agentUserId });
}
