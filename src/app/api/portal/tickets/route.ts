import { NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { clientProjects, clientTicketsWhere, requireClient, textToHtml } from "@/lib/portal/access";
import { serializeTicketRow, TICKET_ROW_SELECT } from "@/lib/portal/serialize";
import { routeNewTicket, triageNewTicket } from "@/lib/portal/triage";

/** A client's own tickets. Nobody else's, and nothing but what is selected here. */
export async function GET() {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;

  const tickets = await prisma.task.findMany({
    where: clientTicketsWhere(guard.user.id),
    select: TICKET_ROW_SELECT,
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return NextResponse.json(tickets.map(serializeTicketRow));
}

const createTicketSchema = z.object({
  projectId: z.uuid(),
  title: z.string().trim().min(3, "Give your request a short title").max(200),
  description: z.string().trim().min(1, "Tell us what you are seeing").max(10_000),
});

/** At most this many tickets an hour from one client, so a script cannot flood the team. */
const HOURLY_LIMIT = 20;

export async function POST(request: Request) {
  const guard = await requireClient();
  if (!guard.ok) return guard.response;

  const parsed = createTicketSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }
  const { projectId, title, description } = parsed.data;

  const projects = await clientProjects(guard.user.id);
  if (!projects.some((project) => project.id === projectId)) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const recent = await prisma.task.count({
    where: { createdById: guard.user.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
  });
  if (recent >= HOURLY_LIMIT) {
    return NextResponse.json(
      { error: "That is a lot of requests in a short time. Please try again in a little while." },
      { status: 429 }
    );
  }

  const last = await prisma.task.findFirst({
    where: { status: "TODO" },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  const task = await prisma.task.create({
    data: {
      title,
      description: textToHtml(description),
      status: "TODO",
      priority: "NONE",
      order: (last?.order ?? 0) + 1000,
      projectId,
      createdById: guard.user.id,
    },
    select: { id: true },
  });

  // Triage runs after the response: the client sees their ticket at once and
  // the acknowledgement appears on it a moment later.
  await routeNewTicket(task.id);
  after(() => triageNewTicket(task.id));

  return NextResponse.json({ id: task.id }, { status: 201 });
}
