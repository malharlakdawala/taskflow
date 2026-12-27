import "server-only";

import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";

/**
 * Who may open a stored file.
 *
 * A file has no project of its own: it is an attachment on a task, or an image
 * inside a description, a comment, a timeline note or a doc, or a project's or
 * company's file. So access follows wherever it is used. Private notes don't
 * count: what is only in one is the uploader's alone. Admins and the uploader can always open it. Anyone else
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

  type Use = { projectId: string | null };
  // Two queries because D1 refuses more than five SELECTs in one UNION.
  const [inWork, inDocuments] = await Promise.all([
    prisma.$queryRaw<Use[]>`
    SELECT t."projectId" AS "projectId" FROM "Attachment" a JOIN "Task" t ON t."id" = a."taskId"
      WHERE instr(a."url", ${encoded}) > 0
    UNION
    SELECT "projectId" FROM "Task" WHERE instr("description", ${encoded}) > 0
    UNION
    SELECT t."projectId" FROM "Comment" c JOIN "Task" t ON t."id" = c."taskId"
      WHERE instr(c."content", ${encoded}) > 0
    UNION
    SELECT "projectId" FROM "Activity" WHERE instr("body", ${encoded}) > 0`,
    prisma.$queryRaw<Use[]>`
    SELECT "projectId" FROM "Page"
      WHERE ("projectId" IS NOT NULL OR "companyId" IS NOT NULL) AND instr("content", ${encoded}) > 0
    UNION
    SELECT "projectId" FROM "Resource" WHERE "kind" = 'FILE' AND instr("url", ${encoded}) > 0`,
  ]);
  const uses = [...inWork, ...inDocuments];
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
