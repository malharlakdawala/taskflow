import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sanitizeRichText } from "@/lib/sanitize";
import { serializeTicketDetail, TICKET_DETAIL_SELECT } from "@/lib/portal/serialize";

/** A reporter's view of their own ticket, by the private token in their link. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ticket = token.length >= 20
    ? await prisma.task.findUnique({ where: { statusToken: token }, select: TICKET_DETAIL_SELECT })
    : null;
  if (!ticket) return NextResponse.json({ error: "Report not found" }, { status: 404 });
  return NextResponse.json(serializeTicketDetail(ticket, sanitizeRichText));
}
