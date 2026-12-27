import { NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { notifyCommentAdded } from "@/lib/notifications/dispatch";
import { clientTicketsWhere, requireClient, textToHtml } from "@/lib/portal/access";

const commentSchema = z.object({
  content: z.string().trim().min(1, "Write a message first").max(10_000),
});

/**
 * A client replying on their own ticket. Always client-visible (it is their
 * own message), and it reopens a finished ticket, because a reply after "Done"
 * means it was not.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const parsed = commentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const ticket = await prisma.task.findFirst({
    where: { id, ...clientTicketsWhere(guard.user.id) },
    select: { id: true, status: true },
  });
  if (!ticket) return NextResponse.json({ error: "Request not found" }, { status: 404 });

  const html = textToHtml(parsed.data.content);
  const comment = await prisma.comment.create({
    data: { taskId: id, authorId: guard.user.id, content: html, clientVisible: true },
    select: { id: true },
  });

  if (ticket.status === "DONE") {
    await prisma.task.update({ where: { id }, data: { status: "TODO" } });
  }

  // The assignee hears about it the way they hear about any comment.
  after(() =>
    notifyCommentAdded({
      taskId: id,
      commentId: comment.id,
      commentHtml: html,
      actorId: guard.user.id,
    })
  );

  return NextResponse.json({ id: comment.id }, { status: 201 });
}
