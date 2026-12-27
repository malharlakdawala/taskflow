import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
import { recordActivityQuietly } from "@/lib/crm/activity";
import { CrmInputError, createDeal, moveDeal, upsertCompany, upsertPerson } from "@/lib/crm/records";
import { dealChangeSchema, leadSchema, type DealChange, type Lead } from "@/lib/crm/suggestion-schema";

/**
 * Leads and deal changes an agent found, applied as soon as they arrive. Each
 * is also kept as a row with the agent's reason: `source` + `externalId` is
 * unique, so a run that sees the same message twice changes nothing, and a
 * lead somebody deleted from the CRM is not added again.
 */

type NewSuggestion = {
  title: string;
  reason: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  source: string;
  externalId: string;
  createdById: string;
} & ({ kind: "NEW_LEAD"; payload: Lead } | { kind: "DEAL_CHANGE"; payload: DealChange; dealId: string });

/** Applies a finding once. `applied` is false when this source item was already handled. */
export async function applyFinding(input: NewSuggestion): Promise<{ applied: boolean; dealId: string | null }> {
  const row = await addSuggestion(input);
  // Still PENDING means an earlier attempt failed half way, so it is tried again.
  const result = row.status === "PENDING" ? await applySuggestion(row.id, input.createdById) : null;
  return result ? { applied: true, dealId: result.dealId } : { applied: false, dealId: row.dealId };
}

/** Keeps the finding. The same source item again returns the first row. */
async function addSuggestion(input: NewSuggestion) {
  const key = { source: input.source, externalId: input.externalId };
  const find = () =>
    prisma.suggestion.findUnique({ where: { source_externalId: key }, select: { id: true, status: true, dealId: true } });
  const existing = await find();
  if (existing) return existing;
  try {
    return await prisma.suggestion.create({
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
      select: { id: true, status: true, dealId: true },
    });
  } catch (error) {
    // Two runs at once: the other one's row is the answer.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const row = await find();
      if (row) return row;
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

/** Puts what changed and why on the timeline, so a person can check it and undo it. */
async function noteReason(row: { kind: string; reason: string; source: string }, dealId: string, userId: string) {
  const deal = await prisma.deal.findUnique({ where: { id: dealId }, select: { companyId: true, nextStep: true } });
  await recordActivityQuietly({
    type: "NOTE",
    title: row.kind === "NEW_LEAD" ? "Lead added automatically" : "Deal updated automatically",
    body: [row.reason, deal?.nextStep && `Next step: ${deal.nextStep}`].filter(Boolean).join("\n\n"),
    source: row.source,
    actorId: userId,
    dealId,
    companyId: deal?.companyId,
  });
}

/**
 * Returns null when it was already applied. The row is claimed before anything
 * changes, so two runs at the same moment cannot create the deal twice; a
 * failed apply puts it back.
 */
async function applySuggestion(id: string, userId: string): Promise<{ dealId: string } | null> {
  const claimed = await prisma.suggestion.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "APPROVED", decidedById: userId, decidedAt: new Date() },
  });
  if (claimed.count === 0) return null;

  try {
    const row = await prisma.suggestion.findUniqueOrThrow({ where: { id } });
    if (row.kind === "NEW_LEAD") {
      const dealId = await applyLead(leadSchema.parse(JSON.parse(row.payload)), row.source, userId);
      // The deal exists now. Failing to link it must not reopen the suggestion.
      await prisma.suggestion.update({ where: { id }, data: { dealId } }).catch(console.error);
      await noteReason(row, dealId, userId);
      return { dealId };
    }
    if (!row.dealId) throw new CrmInputError("That deal no longer exists");
    await applyChange(row.dealId, dealChangeSchema.parse(JSON.parse(row.payload)), row.source, userId);
    await noteReason(row, row.dealId, userId);
    return { dealId: row.dealId };
  } catch (error) {
    await prisma.suggestion.update({
      where: { id },
      data: { status: "PENDING", decidedById: null, decidedAt: null },
    });
    if (error instanceof z.ZodError) throw new CrmInputError("That finding can't be read any more");
    throw error;
  }
}
