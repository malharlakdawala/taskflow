import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sanitizeRichText } from "@/lib/sanitize";
import { clientTicketsWhere, requireClient } from "@/lib/portal/access";
import { serializeTicketDetail, TICKET_DETAIL_SELECT } from "@/lib/portal/serialize";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  // Someone else's ticket and a ticket that does not exist look the same.
  const ticket = await prisma.task.findFirst({
    where: { id, ...clientTicketsWhere(guard.user.id) },
    select: TICKET_DETAIL_SELECT,
  });
  if (!ticket) return NextResponse.json({ error: "Request not found" }, { status: 404 });

  return NextResponse.json(serializeTicketDetail(ticket, sanitizeRichText));
}
