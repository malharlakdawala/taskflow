import "server-only";

import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";

/**
 * Who may open a stored file.
 *
 * A file has no project of its own: it is an attachment on a task, or an image
 * inside a description, a comment or a timeline note. So access follows
 * wherever it is used. Admins and the uploader can always open it. Anyone else
 * needs access to *every* project it is used in — every, not any, so pasting a
 * restricted file's link into an open task cannot be used to unlock it.
 *
 * A file used nowhere yet (picked in a dialog that hasn't been saved) is the
 * uploader's alone.
 */
export async function canReadFile(user: AppUser, key: string): Promise<boolean> {
  if (user.role === "ADMIN") return true;
  if (key.startsWith(`${user.id}/`)) return true;

  // The last segment starts with a random uuid, so it identifies the file and
  // is plain ASCII in every URL, whichever hostname the link was made on.
  // instr, not LIKE: D1 refuses LIKE patterns over 50 bytes.
  const name = key.split("/").at(-1);
  if (!name) return false;
  const encoded = encodeURIComponent(name);

  const uses = await prisma.$queryRaw<{ projectId: string | null }[]>`
    SELECT t."projectId" AS "projectId" FROM "Attachment" a JOIN "Task" t ON t."id" = a."taskId"
      WHERE instr(a."url", ${encoded}) > 0
    UNION
    SELECT "projectId" FROM "Task" WHERE instr("description", ${encoded}) > 0
    UNION
    SELECT t."projectId" FROM "Comment" c JOIN "Task" t ON t."id" = c."taskId"
      WHERE instr(c."content", ${encoded}) > 0
    UNION
    SELECT "projectId" FROM "Activity" WHERE instr("body", ${encoded}) > 0`;
  if (uses.length === 0) return false;

  const projectIds = uses.map((use) => use.projectId).filter((id): id is string => id !== null);
  if (projectIds.length === 0) return true;
  const memberships = await prisma.projectMember.findMany({
    where: { userId: user.id },
    select: { projectId: true },
  });
  const mine = new Set(memberships.map((membership) => membership.projectId));
  return projectIds.every((id) => mine.has(id));
}
