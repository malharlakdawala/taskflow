import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getAppUser } from "@/lib/auth";
import { sanitizeRichText } from "@/lib/sanitize";
import { clientTicketsWhere } from "@/lib/portal/access";
import { serializeTicketDetail, TICKET_DETAIL_SELECT } from "@/lib/portal/serialize";
import { ReplyForm } from "@/components/portal/reply-form";
import { StatusPill } from "@/components/portal/status-pill";

export const dynamic = "force-dynamic";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getAppUser())!;
  const { id } = await params;

  const row = await prisma.task.findFirst({
    where: { id, ...clientTicketsWhere(user.id) },
    select: TICKET_DETAIL_SELECT,
  });
  if (!row) notFound();

  const ticket = serializeTicketDetail(row, sanitizeRichText);

  return (
    <div className="space-y-6">
      <Link href="/portal" className="text-sm text-muted-foreground hover:text-foreground">
        ← All requests
      </Link>

      <div className="space-y-3 rounded-lg border bg-background p-5">
        <div className="flex items-start justify-between gap-4">
          <h1 className="font-display text-xl font-bold tracking-tight">{ticket.title}</h1>
          <StatusPill label={ticket.status} tone={ticket.tone} />
        </div>
        <p className="text-xs text-muted-foreground">
          {ticket.project?.name} · raised {when(ticket.createdAt)}
        </p>
        <div
          className="prose prose-sm max-w-none dark:prose-invert"
          dangerouslySetInnerHTML={{ __html: ticket.description }}
        />
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-base font-semibold">Conversation</h2>
        {ticket.comments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages yet. We will reply here shortly.</p>
        ) : (
          <ul className="space-y-3">
            {ticket.comments.map((comment) => (
              <li
                key={comment.id}
                className={`rounded-lg border p-4 ${comment.fromTeam ? "bg-background" : "bg-primary/5"}`}
              >
                <p className="mb-1 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{comment.author}</span> · {when(comment.createdAt)}
                </p>
                <div
                  className="prose prose-sm max-w-none dark:prose-invert"
                  dangerouslySetInnerHTML={{ __html: comment.html }}
                />
              </li>
            ))}
          </ul>
        )}
        <ReplyForm endpoint={`/api/portal/tickets/${ticket.id}/comments`} done={ticket.status === "Done"} />
      </section>
    </div>
  );
}
