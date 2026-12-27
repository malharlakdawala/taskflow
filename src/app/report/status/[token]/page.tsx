import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { sanitizeRichText } from "@/lib/sanitize";
import { serializeTicketDetail, TICKET_DETAIL_SELECT } from "@/lib/portal/serialize";
import { ReplyForm } from "@/components/portal/reply-form";
import { StatusPill } from "@/components/portal/status-pill";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your report" };

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A reporter's page for their own report, reached only through the private link in their email. */
export default async function StatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = token.length >= 20
    ? await prisma.task.findUnique({ where: { statusToken: token }, select: TICKET_DETAIL_SELECT })
    : null;
  if (!row) notFound();
  const ticket = serializeTicketDetail(row, sanitizeRichText);

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-10">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="space-y-3 rounded-lg border bg-background p-5">
          <div className="flex items-start justify-between gap-4">
            <h1 className="font-display text-xl font-bold tracking-tight">{ticket.title}</h1>
            <StatusPill label={ticket.status} tone={ticket.tone} />
          </div>
          <p className="text-xs text-muted-foreground">{ticket.project?.name} · reported {when(ticket.createdAt)}</p>
          <div className="prose prose-sm max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: ticket.description }} />
        </div>

        <section className="space-y-3">
          <h2 className="font-display text-base font-semibold">Updates</h2>
          {ticket.comments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No updates yet. We will email you as soon as there is news.</p>
          ) : (
            <ul className="space-y-3">
              {ticket.comments.map((comment) => (
                <li key={comment.id} className={`rounded-lg border p-4 ${comment.fromTeam ? "bg-background" : "bg-primary/5"}`}>
                  <p className="mb-1 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{comment.author}</span> · {when(comment.createdAt)}
                  </p>
                  <div className="prose prose-sm max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: comment.html }} />
                </li>
              ))}
            </ul>
          )}
          <ReplyForm endpoint={`/api/intake/status/${token}/comments`} done={ticket.status === "Done"} />
        </section>
      </div>
    </div>
  );
}
