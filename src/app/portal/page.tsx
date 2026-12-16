import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getAppUser } from "@/lib/auth";
import { clientProjects, clientTicketsWhere } from "@/lib/portal/access";
import { serializeTicketRow, TICKET_ROW_SELECT } from "@/lib/portal/serialize";
import { NewTicketForm } from "@/components/portal/new-ticket-form";
import { StatusPill } from "@/components/portal/status-pill";

export const dynamic = "force-dynamic";

export default async function PortalHome() {
  // The layout has already refused anyone who is not an active client.
  const user = (await getAppUser())!;
  const [projects, rows] = await Promise.all([
    clientProjects(user.id),
    prisma.task.findMany({
      where: clientTicketsWhere(user.id),
      select: TICKET_ROW_SELECT,
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
  ]);
  const tickets = rows.map(serializeTicketRow);

  return (
    <div className="space-y-8">
      <NewTicketForm projects={projects.map(({ id, name }) => ({ id, name }))} />

      <section className="space-y-3">
        <h2 className="font-display text-base font-semibold">Your requests</h2>
        {tickets.length === 0 ? (
          <p className="rounded-lg border bg-background p-4 text-sm text-muted-foreground">
            Nothing yet. Requests you raise will show up here, with every update from our team.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border bg-background">
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <Link
                  href={`/portal/tickets/${ticket.id}`}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{ticket.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {ticket.project?.name} · {new Date(ticket.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                    </p>
                  </div>
                  <StatusPill label={ticket.status} tone={ticket.tone} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
