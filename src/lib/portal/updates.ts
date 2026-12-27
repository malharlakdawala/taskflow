import "server-only";

import { prisma } from "@/lib/prisma";
import { slackNotify } from "@/lib/slack/notify";
import { appUrl, isEmailConfigured, sendEmail } from "@/lib/email/client";
import { commentAddedEmail } from "@/lib/email/templates";
import { toPlainText } from "@/lib/utils";
import { reportError } from "@/lib/report-error";
import type { TaskStatus } from "@/generated/prisma/enums";
import { textToHtml } from "@/lib/portal/access";
import { handoverTextFor } from "@/lib/portal/messages";

/**
 * Updates addressed to a ticket's client.
 *
 * A client-visible comment is the one thing the client reads, so everything
 * they should hear goes through here: the acknowledgement when they raise a
 * ticket, a note when it moves, and anything the team chooses to tell them.
 * Internal comments and field changes never reach them.
 */

export const portalTicketUrl = (taskId: string) => `${appUrl()}/portal/tickets/${taskId}`;
export const reportStatusUrl = (token: string) => `${appUrl()}/report/status/${token}`;

/** What to tell a client when their ticket reaches a stage, or null to say nothing. */
export function statusUpdateText(status: TaskStatus): string | null {
  switch (status) {
    case "IN_PROGRESS":
      return "We have started working on this.";
    case "IN_REVIEW":
      return "A fix is ready and our team is testing it before it goes to you.";
    case "DONE":
      return "This is done. If anything still looks wrong, reply here and we will pick it straight back up.";
    default:
      return null;
  }
}

/**
 * Writes a comment the ticket's client can read, and mails them a copy.
 * `authorId` is whoever the update speaks for (the assignee, normally).
 */
export async function postClientUpdate({
  taskId,
  authorId,
  text,
  html,
}: {
  taskId: string;
  authorId: string;
  /** Plain text, escaped here. Use `html` for content already sanitised. */
  text?: string;
  html?: string;
}): Promise<void> {
  try {
    const content = html ?? textToHtml(text ?? "");
    if (!content) return;
    await prisma.comment.create({
      data: { taskId, authorId, content, clientVisible: true },
    });
    await notifyClientOfComment({ taskId, commentHtml: content, actorId: authorId });
  } catch (error) {
    console.error("[portal] client update failed:", error);
    reportError("portal.update", error);
  }
}

/**
 * Emails the ticket's client about a comment written for them. Silent when the
 * ticket was not raised by a client, or when mail is not configured: the
 * comment itself is still on their ticket page.
 */
export async function notifyClientOfComment({
  taskId,
  commentHtml,
  actorId,
}: {
  taskId: string;
  commentHtml: string;
  actorId: string;
}): Promise<void> {
  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        reporterEmail: true,
        reporterName: true,
        statusToken: true,
        createdBy: { select: { id: true, email: true, name: true, role: true, kind: true, status: true, emailOnComment: true } },
      },
    });
    const client = task?.createdBy;
    if (!task || !client || client.role !== "CLIENT" || client.status !== "ACTIVE") return;
    // A guest reporter has no preferences to honour; they asked for updates by
    // reporting. A client with an account can switch them off.
    if (client.id === actorId || (client.kind !== "GUEST" && !client.emailOnComment)) return;
    if (!isEmailConfigured()) return;

    // A guest's address is on the ticket, not the account; their way back in is
    // the private status link.
    const to = task.reporterEmail ?? client.email;
    const link = task.statusToken ? reportStatusUrl(task.statusToken) : portalTicketUrl(taskId);

    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
    const built = commentAddedEmail({
      taskTitle: task.title,
      taskUrl: link,
      actorName: actor?.name ?? "The team",
      commentHtml,
      commentText: toPlainText(commentHtml),
    });
    await sendEmail({
      to: [{ email: to, name: task.reporterName ?? client.name }],
      subject: `Update on your request: ${task.title}`,
      html: built.html.replace("Reply in TaskFlow", "View your request"),
      text: built.text,
      tags: ["client-update"],
    });
  } catch (error) {
    console.error("[portal] client email failed:", error);
    reportError("portal.email", error);
  }
}


/**
 * Tells the client who raised a ticket that a person now has it, after the
 * agent hands it over. Silent for tickets a teammate created, and for a message
 * identical to the last one the client saw. Never throws.
 */
export async function notifyClientOfHandover({ taskId, runStatus, authorId }: { taskId: string; runStatus: string; authorId: string }): Promise<void> {
  try {
    const text = handoverTextFor(runStatus);
    if (!text) return;
    const task = await prisma.task.findUnique({ where: { id: taskId }, select: { createdBy: { select: { role: true } } } });
    if (task?.createdBy?.role !== "CLIENT") return;

    const last = await prisma.comment.findFirst({
      where: { taskId, clientVisible: true },
      orderBy: { createdAt: "desc" },
      select: { content: true },
    });
    if (typeof last?.content === "string" && last.content === textToHtml(text)) return;

    await postClientUpdate({ taskId, authorId, text });
  } catch (error) {
    console.error("[portal] handover update failed:", error);
    reportError("portal.handover", error);
  }
}

/**
 * Tells a ticket's client that it has moved, when they raised it. Reads the
 * task's current status rather than trusting the caller's diff, and skips a
 * message identical to the last one the client was shown, so a card dragged back
 * and forth does not spam them.
 */
export async function notifyClientOfStatus({
  taskId,
  actorId,
}: {
  taskId: string;
  actorId: string;
}): Promise<void> {
  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { status: true, createdBy: { select: { id: true, role: true } } },
    });
    if (!task || task.createdBy?.role !== "CLIENT" || task.createdBy.id === actorId) return;

    if (task.status === "DONE") await slackNotify(taskId, "done");
    const text = statusUpdateText(task.status);
    if (!text) return;

    const last = await prisma.comment.findFirst({
      where: { taskId, clientVisible: true },
      orderBy: { createdAt: "desc" },
      select: { content: true },
    });
    if (typeof last?.content === "string" && last.content === textToHtml(text)) return;

    await postClientUpdate({ taskId, authorId: actorId, text });
  } catch (error) {
    console.error("[portal] status update failed:", error);
    reportError("portal.status", error);
  }
}
