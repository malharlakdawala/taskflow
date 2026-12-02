import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { requireTaskProjectRole } from "@/lib/project-access";
import { sanitizeOrNull } from "@/lib/sanitize";
import { updateCommentSchema, formatZodError } from "@/lib/validation";
import { serializeComment } from "@/lib/tasks";

const notFound = () => NextResponse.json({ error: "Comment not found" }, { status: 404 });

/**
 * Edits a comment. Only its author may, and only while they can still write
 * to the task (the same EDITOR bar as posting one) — losing access to a
 * project also ends the ability to rewrite what you said there.
 *
 * Deliberately sends no notification: the people who were told about the
 * comment already have a link to it, and an edit that rang everyone's bell
 * again would make fixing a typo noisy.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; commentId: string }> }
) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { id, commentId } = await params;

  const parsed = updateCommentSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    select: { taskId: true, authorId: true, task: { select: { projectId: true } } },
  });
  if (!comment || comment.taskId !== id) return notFound();

  const rejection = await requireTaskProjectRole(guard.user, comment.task.projectId, "EDITOR");
  if (rejection) return rejection.status === 404 ? notFound() : rejection;

  if (comment.authorId !== guard.user.id) {
    return NextResponse.json({ error: "You can only edit your own comments" }, { status: 403 });
  }

  const content = sanitizeOrNull(parsed.data.content);
  if (!content) {
    return NextResponse.json({ error: "Comment cannot be empty" }, { status: 400 });
  }

  const updated = await prisma.comment.update({
    where: { id: commentId },
    data: { content },
    include: { author: { select: { id: true, email: true, name: true, avatarUrl: true } } },
  });

  return NextResponse.json(serializeComment(updated));
}
