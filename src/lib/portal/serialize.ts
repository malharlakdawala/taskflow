import { CLIENT_STATUS } from "@/lib/portal/access";
import type { TaskStatus } from "@/generated/prisma/enums";

/**
 * The only shapes a client is ever sent. Fields are listed one by one rather
 * than spread from the row, so a column added to Task later (assignee, triage,
 * agent notes, internal comments) stays invisible to clients until someone
 * decides it should not.
 */

export const TICKET_ROW_SELECT = {
  id: true,
  title: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { id: true, name: true, color: true } },
} as const;

type TicketRow = {
  id: string;
  title: string;
  status: TaskStatus;
  createdAt: Date;
  updatedAt: Date;
  project: { id: string; name: string; color: string | null } | null;
};

export function serializeTicketRow(row: TicketRow) {
  return {
    id: row.id,
    title: row.title,
    status: CLIENT_STATUS[row.status].label,
    tone: CLIENT_STATUS[row.status].tone,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    project: row.project ? { id: row.project.id, name: row.project.name } : null,
  };
}

export const TICKET_DETAIL_SELECT = {
  ...TICKET_ROW_SELECT,
  description: true,
  comments: {
    where: { clientVisible: true },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      content: true,
      createdAt: true,
      author: { select: { name: true, role: true } },
    },
  },
} as const;

type CommentRow = {
  id: string;
  content: unknown;
  createdAt: Date;
  author: { name: string | null; role: string };
};

export function serializeTicketDetail(
  row: TicketRow & { description: unknown; comments: CommentRow[] },
  sanitize: (html: string) => string
) {
  return {
    ...serializeTicketRow(row),
    description: typeof row.description === "string" ? sanitize(row.description) : "",
    comments: row.comments.map((comment) => ({
      id: comment.id,
      // Never an email address or a team member's account detail: a first name
      // is enough for the client to follow the conversation.
      author: comment.author.role === "CLIENT" ? "You" : (comment.author.name?.split(" ")[0] ?? "Team"),
      fromTeam: comment.author.role !== "CLIENT",
      html: typeof comment.content === "string" ? sanitize(comment.content) : "",
      createdAt: comment.createdAt.toISOString(),
    })),
  };
}
