import "server-only";

import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { textToHtml } from "@/lib/portal/access";
import { attachFiles } from "@/lib/intake/files";

/**
 * Turns a public report into a ticket.
 *
 * The reporter has no account, so a GUEST user stands in as the ticket's
 * author. It exists only so the ticket and the reporter's later replies have an
 * author like any other, and so everything built for clients (visible
 * comments, status updates, the access rules) applies unchanged. It has no
 * login: the email is a placeholder that cannot receive mail, and the
 * reporter's real address is on the task. Their way back in is a private link.
 */
export interface IntakeInput {
  projectId: string;
  title: string;
  description: string;
  name: string;
  email: string;
  source: "form" | "webhook";
  origin: string;
  files: { name: string; bytes: ArrayBuffer; type: string }[];
}

/** Per project and per reporter, in the last hour. Not quotas anyone honest meets. */
const PROJECT_PER_HOUR = 60;
const EMAIL_PER_HOUR = 5;

export async function intakeAllowed(projectId: string, email: string): Promise<boolean> {
  const since = new Date(Date.now() - 3_600_000);
  const [project, reporter] = await Promise.all([
    prisma.task.count({ where: { projectId, source: { not: null }, createdAt: { gte: since } } }),
    prisma.task.count({ where: { projectId, reporterEmail: email, createdAt: { gte: since } } }),
  ]);
  return project < PROJECT_PER_HOUR && reporter < EMAIL_PER_HOUR;
}

export async function createIntakeTicket(input: IntakeInput): Promise<{ taskId: string; statusToken: string }> {
  const guestId = crypto.randomUUID();
  const statusToken = randomBytes(24).toString("base64url");

  await prisma.user.create({
    data: {
      id: guestId,
      email: `guest-${guestId}@guest.invalid`,
      name: input.name,
      role: "CLIENT",
      kind: "GUEST",
      status: "ACTIVE",
      emailOnAssigned: false,
      emailOnComment: false,
      emailOnDueSoon: false,
    },
  });

  const last = await prisma.task.findFirst({
    where: { status: "TODO" },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  const task = await prisma.task.create({
    data: {
      title: input.title,
      description: textToHtml(input.description),
      status: "TODO",
      priority: "NONE",
      order: (last?.order ?? 0) + 1000,
      projectId: input.projectId,
      createdById: guestId,
      source: input.source,
      reporterName: input.name,
      reporterEmail: input.email,
      statusToken,
    },
    select: { id: true },
  });

  if (input.files.length > 0) {
    try {
      await attachFiles(task.id, input.origin, input.files);
    } catch (error) {
      // The ticket matters more than its screenshots: keep it, and say so.
      console.error("[intake] attaching files failed:", error);
    }
  }

  return { taskId: task.id, statusToken };
}
