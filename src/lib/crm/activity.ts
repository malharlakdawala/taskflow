import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";
import { accessibleProjectsFilter, accessibleTasksFilter } from "@/lib/project-access";
import { sanitizeOrNull, sanitizeRichText } from "@/lib/sanitize";
import { toRichHtml } from "@/lib/rich-text";
import { toPlainText } from "@/lib/utils";

/**
 * The timeline. One table that every record's history page reads, and the
 * place anything brought in from outside (a meeting, an email) will land.
 */

const USER = { id: true, email: true, name: true, avatarUrl: true } satisfies Prisma.UserSelect;

export const ACTIVITY_SELECT = {
  id: true,
  type: true,
  title: true,
  body: true,
  occurredAt: true,
  source: true,
  actor: { select: USER },
  company: { select: { id: true, name: true, domain: true } },
  person: { select: { id: true, name: true, email: true } },
  deal: { select: { id: true, title: true } },
  project: { select: { id: true, name: true } },
  task: { select: { id: true, title: true } },
} satisfies Prisma.ActivitySelect;

type ActivityRow = Prisma.ActivityGetPayload<{ select: typeof ACTIVITY_SELECT }>;

/** Sanitised again on the way out, for the same reason task descriptions are. */
export function serializeActivity(activity: ActivityRow) {
  return { ...activity, body: activity.body ? sanitizeRichText(activity.body) : null };
}

export interface ActivityInput {
  type: string;
  title?: string | null;
  /** HTML or Markdown; stored as sanitised HTML. */
  body?: string | null;
  occurredAt?: Date;
  source?: string;
  externalId?: string | null;
  actorId: string | null;
  companyId?: string | null;
  personId?: string | null;
  dealId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
}

const titleFrom = (body: string | null) => {
  const plain = toPlainText(body).replace(/\s+/g, " ").trim();
  return plain.length > 80 ? `${plain.slice(0, 77)}…` : plain;
};

/**
 * Writes one timeline row and returns it.
 *
 * An activity on a deal or a person is also filed under their company, so the
 * company page shows everything that happened with that client without a
 * three-way query at read time.
 *
 * With `externalId` the write is idempotent: a second call for the same
 * (source, externalId) returns the row already there, which is what lets a
 * sync run twice without doubling the timeline.
 */
export async function recordActivity(input: ActivityInput): Promise<{ activity: ActivityRow; created: boolean }> {
  const source = input.source ?? "app";
  if (input.externalId) {
    const existing = await prisma.activity.findUnique({
      where: { source_externalId: { source, externalId: input.externalId } },
      select: ACTIVITY_SELECT,
    });
    if (existing) return { activity: existing, created: false };
  }

  let companyId = input.companyId ?? null;
  if (!companyId && input.dealId) {
    companyId = (await prisma.deal.findUnique({ where: { id: input.dealId }, select: { companyId: true } }))?.companyId ?? null;
  }
  if (!companyId && input.personId) {
    companyId = (await prisma.person.findUnique({ where: { id: input.personId }, select: { companyId: true } }))?.companyId ?? null;
  }

  const body = sanitizeOrNull(toRichHtml(input.body));
  const title = input.title?.trim() || titleFrom(body) || "Note";

  try {
    const activity = await prisma.activity.create({
      data: {
        type: input.type,
        title,
        body,
        occurredAt: input.occurredAt ?? new Date(),
        source,
        externalId: input.externalId ?? null,
        actorId: input.actorId,
        companyId,
        personId: input.personId ?? null,
        dealId: input.dealId ?? null,
        projectId: input.projectId ?? null,
        taskId: input.taskId ?? null,
      },
      select: ACTIVITY_SELECT,
    });
    return { activity, created: true };
  } catch (error) {
    // Two syncs racing on the same external id: the loser reads the winner's row.
    if (input.externalId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.activity.findUnique({
        where: { source_externalId: { source, externalId: input.externalId } },
        select: ACTIVITY_SELECT,
      });
      if (existing) return { activity: existing, created: false };
    }
    throw error;
  }
}

/** For side effects (a stage change, a won deal): never fails the request that caused it. */
export async function recordActivityQuietly(input: ActivityInput): Promise<void> {
  try {
    await recordActivity(input);
  } catch (error) {
    console.error("Failed to record activity:", error);
  }
}

export interface ActivityFilter {
  companyId?: string;
  personId?: string;
  dealId?: string;
  projectId?: string;
  /** Only rows that happened before this moment — the paging cursor. */
  before?: Date;
  limit?: number;
}

/**
 * A record's timeline, newest first. Rows that also point at a project or a
 * task the reader cannot open are left out: a CRM page must not become a side
 * door into a restricted project.
 */
export async function listActivities(user: AppUser, filter: ActivityFilter) {
  const rows = await prisma.activity.findMany({
    where: {
      ...(filter.companyId ? { companyId: filter.companyId } : {}),
      ...(filter.personId ? { personId: filter.personId } : {}),
      ...(filter.dealId ? { dealId: filter.dealId } : {}),
      ...(filter.projectId ? { projectId: filter.projectId } : {}),
      ...(filter.before ? { occurredAt: { lt: filter.before } } : {}),
      ...(user.role === "ADMIN"
        ? {}
        : {
            AND: [
              { OR: [{ projectId: null }, { project: accessibleProjectsFilter(user) }] },
              { OR: [{ taskId: null }, { task: accessibleTasksFilter(user) }] },
            ],
          }),
    },
    select: ACTIVITY_SELECT,
    orderBy: [{ occurredAt: "desc" }, { createdAt: "desc" }],
    take: Math.min(filter.limit ?? 50, 100),
  });
  return rows.map(serializeActivity);
}
