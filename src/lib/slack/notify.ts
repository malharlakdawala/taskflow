import "server-only";

import { prisma } from "@/lib/prisma";
import { appUrl } from "@/lib/email/client";
import { taskPath } from "@/lib/notifications/record";
import { reportError } from "@/lib/report-error";
import { isSlackWebhook, slackMessage, type SlackKind } from "@/lib/slack/format";

/**
 * Posts a ticket update to Slack, if SLACK_WEBHOOK_URL is set. A secret, never
 * stored in the database. It must never break the work it reports on: unset,
 * invalid, slow or failing, it just returns.
 */
export async function slackNotify(taskId: string, kind: SlackKind, extra: { prUrl?: string | null; devUrl?: string | null; detail?: string | null } = {}): Promise<void> {
  const url = process.env.SLACK_WEBHOOK_URL?.trim();
  if (!url) return;
  if (!isSlackWebhook(url)) {
    console.error("[slack] SLACK_WEBHOOK_URL is not a Slack incoming-webhook URL; ignoring");
    return;
  }

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { title: true, reporterName: true, project: { select: { name: true } }, assignee: { select: { name: true, email: true } } },
    });
    if (!task) return;

    const message = slackMessage({
      kind,
      title: task.title,
      project: task.project?.name ?? "No project",
      taskUrl: `${appUrl()}${taskPath(taskId)}`,
      reporter: task.reporterName,
      assignee: task.assignee?.name || task.assignee?.email || null,
      ...extra,
    });

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) console.error(`[slack] post failed: ${response.status}`);
  } catch (error) {
    console.error("[slack] notify failed:", error);
    reportError("slack.notify", error);
  }
}
