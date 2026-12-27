import { NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { notifyCommentAdded } from "@/lib/notifications/dispatch";
import { textToHtml } from "@/lib/portal/access";

const schema = z.object({ content: z.string().trim().min(1, "Write a message first").max(10_000) });

/** Replies per ticket per hour: a conversation, not a way to flood the team. */
const REPLIES_PER_HOUR = 20;

/**
 * A reporter replying through their status link. Authored by the ticket's guest
 * user, always visible to them, and it reopens a finished ticket.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });

  const ticket = token.length >= 20
    ? await prisma.task.findUnique({ where: { statusToken: token }, select: { id: true, status: true, createdById: true } })
    : null;
  if (!ticket?.createdById) return NextResponse.json({ error: "Report not found" }, { status: 404 });

  const recent = await prisma.comment.count({
    where: { taskId: ticket.id, authorId: ticket.createdById, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
  });
  if (recent >= REPLIES_PER_HOUR) {
    return NextResponse.json({ error: "Please wait a little before sending more messages." }, { status: 429 });
  }

  const html = textToHtml(parsed.data.content);
  const comment = await prisma.comment.create({
    data: { taskId: ticket.id, authorId: ticket.createdById, content: html, clientVisible: true },
    select: { id: true },
  });
  if (ticket.status === "DONE") await prisma.task.update({ where: { id: ticket.id }, data: { status: "TODO" } });

  after(() => notifyCommentAdded({ taskId: ticket.id, commentId: comment.id, commentHtml: html, actorId: ticket.createdById! }));
  return NextResponse.json({ id: comment.id }, { status: 201 });
}
