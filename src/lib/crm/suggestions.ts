import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { CrmInputError, createDeal, moveDeal, upsertCompany, upsertPerson } from "@/lib/crm/records";
import { dealChangeSchema, leadSchema, type DealChange, type Lead } from "@/lib/crm/suggestion-schema";

/**
 * Changes an agent proposes and a person decides on. Nothing touches the CRM
 * until a suggestion is approved. `source` + `externalId` is unique and
 * decided rows are kept, so a daily run cannot bring back what was dismissed.
 */

const USER = { id: true, name: true, email: true, avatarUrl: true } satisfies Prisma.UserSelect;

export const SUGGESTION_SELECT = {
  id: true,
  kind: true,
  status: true,
  title: true,
  reason: true,
  confidence: true,
  payload: true,
  source: true,
  dealId: true,
  deal: { select: { id: true, title: true, currency: true, stage: { select: { name: true } } } },
  createdBy: { select: USER },
  createdAt: true,
} satisfies Prisma.SuggestionSelect;

type SuggestionRow = Prisma.SuggestionGetPayload<{ select: typeof SUGGESTION_SELECT }>;

export function serializeSuggestion(row: SuggestionRow) {
  return { ...row, payload: JSON.parse(row.payload) as Lead | DealChange };
}

type NewSuggestion = {
  title: string;
  reason: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  source: string;
  externalId: string;
  createdById: string;
} & ({ kind: "NEW_LEAD"; payload: Lead } | { kind: "DEAL_CHANGE"; payload: DealChange; dealId: string });

/** Queues a suggestion. The same source item again returns the first one, whatever was decided. */
export async function addSuggestion(input: NewSuggestion) {
  const key = { source: input.source, externalId: input.externalId };
  const find = () =>
    prisma.suggestion.findUnique({ where: { source_externalId: key }, select: { id: true, status: true } });
  const existing = await find();
  if (existing) return { ...existing, created: false };
  try {
    const row = await prisma.suggestion.create({
      data: {
        ...key,
        kind: input.kind,
        title: input.title,
        reason: input.reason,
        confidence: input.confidence,
        payload: JSON.stringify(input.payload),
        createdById: input.createdById,
        dealId: input.kind === "DEAL_CHANGE" ? input.dealId : null,
      },
      select: { id: true, status: true },
    });
    return { ...row, created: true };
  } catch (error) {
    // Two runs at once: the other one's row is the answer.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const row = await find();
      if (row) return { ...row, created: false };
    }
    throw error;
  }
}

const date = (value: string | null | undefined) => (value ? new Date(value) : null);

async function applyLead(lead: Lead, source: string, userId: string): Promise<string> {
  const company = lead.company ? await upsertCompany(lead.company) : null;
  const person = lead.person
    ? await upsertPerson({ ...lead.person, companyId: company?.id })
    : null;
  const deal = await createDeal(
    {
      title: lead.deal.title,
      description: lead.deal.description,
      value: lead.deal.value,
      currency: lead.deal.currency,
      stageId: lead.deal.stageId,
      companyId: company?.id,
      personIds: person ? [person.id] : [],
      leadSource: lead.deal.leadSource ?? source,
      score: lead.deal.score,
      nextStep: lead.deal.nextStep,
      nextStepAt: date(lead.deal.nextStepAt),
      lastContactAt: date(lead.deal.lastContactAt),
    },
    userId,
    source
  );
  return deal.id;
}

async function applyChange(dealId: string, change: DealChange, source: string, userId: string) {
  const { stageId, lostReason, nextStepAt, lastContactAt, ...fields } = change;
  if (stageId && !(await moveDeal(dealId, stageId, userId, { lostReason, source }))) {
    throw new CrmInputError("That deal no longer exists");
  }
  const data = {
    ...fields,
    ...(nextStepAt === undefined ? {} : { nextStepAt: date(nextStepAt) }),
    ...(lastContactAt === undefined ? {} : { lastContactAt: date(lastContactAt) }),
  };
  if (Object.keys(data).length > 0) await prisma.deal.update({ where: { id: dealId }, data });
}

/**
 * Approves or dismisses. Returns null when it was already decided. The row is
 * claimed before anything is applied, so two people approving at the same
 * moment cannot create the deal twice; a failed apply puts it back.
 */
export async function decideSuggestion(id: string, approve: boolean, userId: string) {
  const claimed = await prisma.suggestion.updateMany({
    where: { id, status: "PENDING" },
    data: { status: approve ? "APPROVED" : "DISMISSED", decidedById: userId, decidedAt: new Date() },
  });
  if (claimed.count === 0) return null;
  if (!approve) return { dealId: null };

  try {
    const row = await prisma.suggestion.findUniqueOrThrow({ where: { id } });
    if (row.kind === "NEW_LEAD") {
      const dealId = await applyLead(leadSchema.parse(JSON.parse(row.payload)), row.source, userId);
      // The deal exists now. Failing to link it must not reopen the suggestion.
      await prisma.suggestion.update({ where: { id }, data: { dealId } }).catch(console.error);
      return { dealId };
    }
    if (!row.dealId) throw new CrmInputError("That deal no longer exists");
    await applyChange(row.dealId, dealChangeSchema.parse(JSON.parse(row.payload)), row.source, userId);
    return { dealId: row.dealId };
  } catch (error) {
    await prisma.suggestion.update({
      where: { id },
      data: { status: "PENDING", decidedById: null, decidedAt: null },
    });
    if (error instanceof z.ZodError) throw new CrmInputError("This suggestion can't be read any more. Dismiss it.");
    throw error;
  }
}
