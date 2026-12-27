import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PROJECT_SUMMARY, serializeProjectSummary } from "@/lib/projects";
import {
  companyDomainFromEmail,
  nameFromDomain,
  normalizeDomain,
  normalizeEmail,
} from "@/lib/crm/identity";
import { recordActivityQuietly } from "@/lib/crm/activity";

/**
 * Query shapes and the write rules for CRM records, shared by the REST routes,
 * the CSV import and the MCP tools so all three agree on what a record looks
 * like and on when two inputs mean the same company or person.
 */

/** A reference to a record that does not exist. Routes turn it into a 400. */
export class CrmInputError extends Error {}

const USER = { id: true, email: true, name: true, avatarUrl: true } satisfies Prisma.UserSelect;
const COMPANY_REF = { id: true, name: true, domain: true } satisfies Prisma.CompanySelect;
const PERSON_REF = { id: true, name: true, email: true } satisfies Prisma.PersonSelect;
const STAGE = { id: true, name: true, order: true, kind: true } satisfies Prisma.PipelineStageSelect;

export const COMPANY_SELECT = {
  ...COMPANY_REF,
  website: true,
  description: true,
  owner: { select: USER },
  createdAt: true,
  updatedAt: true,
  _count: { select: { people: true, deals: true, projects: true } },
} satisfies Prisma.CompanySelect;

export const PERSON_SELECT = {
  ...PERSON_REF,
  phone: true,
  title: true,
  linkedinUrl: true,
  company: { select: COMPANY_REF },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PersonSelect;

export const DEAL_SELECT = {
  id: true,
  title: true,
  description: true,
  value: true,
  currency: true,
  pipelineId: true,
  stageId: true,
  stage: { select: STAGE },
  order: true,
  company: { select: COMPANY_REF },
  owner: { select: USER },
  people: { select: { person: { select: PERSON_REF } } },
  expectedCloseDate: true,
  closedAt: true,
  lostReason: true,
  leadSource: true,
  score: true,
  nextStep: true,
  nextStepAt: true,
  lastContactAt: true,
  project: { select: PROJECT_SUMMARY },
  createdAt: true,
  updatedAt: true,
  _count: { select: { tasks: { where: { status: { not: "DONE" } } } } },
} satisfies Prisma.DealSelect;

export const PIPELINE_SELECT = {
  id: true,
  name: true,
  order: true,
  stages: { select: STAGE, orderBy: { order: "asc" } },
} satisfies Prisma.PipelineSelect;

/** A task as a record page lists it under "Follow-ups". */
export const FOLLOW_UP_SELECT = {
  id: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  assignee: { select: USER },
} satisfies Prisma.TaskSelect;

type CompanyRow = Prisma.CompanyGetPayload<{ select: typeof COMPANY_SELECT }>;
type DealRow = Prisma.DealGetPayload<{ select: typeof DEAL_SELECT }>;

export function serializeCompany(company: CompanyRow) {
  const { _count, ...rest } = company;
  return {
    ...rest,
    peopleCount: _count.people,
    dealCount: _count.deals,
    projectCount: _count.projects,
  };
}

/**
 * `canSeeProject` hides the linked project's name from a member who is not on
 * it — the deal is workspace-wide, the project it became may not be.
 */
export function serializeDeal(deal: DealRow, canSeeProject: (projectId: string) => boolean = () => true) {
  const { _count, people, project, ...rest } = deal;
  return {
    ...rest,
    people: people.map((link) => link.person),
    project: project && canSeeProject(project.id) ? serializeProjectSummary(project) : null,
    openTaskCount: _count.tasks,
  };
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/* -------------------------------------------------------------------------- */
/* Companies                                                                   */
/* -------------------------------------------------------------------------- */

export interface CompanyInput {
  name?: string | null;
  domain?: string | null;
  website?: string | null;
  description?: string | null;
  ownerId?: string | null;
}

/** Exact name, ignoring ASCII case. SQLite has no case-insensitive `equals` in Prisma. */
async function findCompanyByName(name: string, onlyWithoutDomain: boolean) {
  const [match] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Company"
    WHERE lower("name") = lower(${name}) AND (${onlyWithoutDomain ? 1 : 0} = 0 OR "domain" IS NULL)
    ORDER BY "createdAt" LIMIT 1`;
  return match ? prisma.company.findUnique({ where: { id: match.id } }) : null;
}

/**
 * Finds the company an input refers to and creates it when there is none.
 * Domain first; then name, but a named company that already has a *different*
 * domain is a different company, so it is not a match.
 *
 * An existing record only has its blanks filled in, because an import or a
 * sync is a weaker source than what a person typed on the company's own page.
 * `overwrite` is for a caller who was explicitly asked to change the record.
 */
export async function upsertCompany(
  input: CompanyInput,
  { overwrite = false }: { overwrite?: boolean } = {}
): Promise<{ id: string; created: boolean; updated: boolean }> {
  const domain = normalizeDomain(input.domain) ?? normalizeDomain(input.website);
  const name = input.name?.trim() || (domain ? nameFromDomain(domain) : "");
  if (!name) throw new CrmInputError("A company needs a name or a domain");

  const existing =
    (domain ? await prisma.company.findUnique({ where: { domain } }) : null) ??
    (await findCompanyByName(name, domain !== null));

  if (existing) {
    const fill: Prisma.CompanyUncheckedUpdateInput = {};
    const set = (key: "name" | "website" | "description" | "ownerId", value: string | null | undefined) => {
      const next = value?.trim();
      if (next && next !== existing[key] && (overwrite || !existing[key])) fill[key] = next;
    };
    if (!existing.domain && domain) fill.domain = domain;
    set("name", input.name);
    set("website", input.website);
    set("description", input.description);
    set("ownerId", input.ownerId);
    if (Object.keys(fill).length === 0) return { id: existing.id, created: false, updated: false };
    await prisma.company.update({ where: { id: existing.id }, data: fill });
    return { id: existing.id, created: false, updated: true };
  }

  try {
    const company = await prisma.company.create({
      data: {
        name,
        domain,
        website: input.website?.trim() || null,
        description: input.description?.trim() || null,
        ownerId: input.ownerId ?? null,
      },
      select: { id: true },
    });
    return { id: company.id, created: true, updated: false };
  } catch (error) {
    // Lost a race to another writer with the same domain: use theirs.
    if (domain && isUniqueViolation(error)) {
      const winner = await prisma.company.findUnique({ where: { domain }, select: { id: true } });
      if (winner) return { id: winner.id, created: false, updated: false };
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* People                                                                      */
/* -------------------------------------------------------------------------- */

export interface PersonInput {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  linkedinUrl?: string | null;
  companyId?: string | null;
  /** Used when `companyId` is absent: resolved through `upsertCompany`. */
  companyName?: string | null;
  companyDomain?: string | null;
}

/** Letters and digits only, for comparing "Acme Inc." with "acme". */
const bare = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

async function resolvePersonCompany(input: PersonInput, email: string | null): Promise<string | null> {
  if (input.companyId) return input.companyId;
  const name = input.companyName?.trim() || null;
  const stated = normalizeDomain(input.companyDomain);
  const implied = companyDomainFromEmail(email);
  if (stated || !name) {
    const domain = stated ?? implied;
    return domain ? (await upsertCompany({ name, domain })).id : null;
  }
  // A company was named but no website given. The email's domain is only
  // believed to be *that* company's when the two look alike: a contractor at
  // "sam@freelance.dev" working for Globex must not turn freelance.dev into Globex.
  const label = implied ? bare(implied.split(".")[0]) : "";
  const alike = label.length > 1 && (bare(name).includes(label) || label.includes(bare(name) || "\0"));
  return (await upsertCompany({ name, domain: alike ? implied : null })).id;
}

/** Same name at the same company (or both at none), ignoring case. */
async function findPersonByName(name: string, companyId: string | null) {
  const [match] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Person"
    WHERE lower("name") = lower(${name}) AND "companyId" IS ${companyId}
    ORDER BY "createdAt" LIMIT 1`;
  return match ? prisma.person.findUnique({ where: { id: match.id } }) : null;
}

/**
 * Finds a person by email and creates them when there is none. A row with no
 * email falls back to the same name at the same company, so re-importing a
 * list without addresses does not double it.
 *
 * With no company given, a work email's domain decides it — which is how
 * "priya@acme.com" lands under Acme without anyone saying so.
 */
export async function upsertPerson(
  input: PersonInput,
  { overwrite = false }: { overwrite?: boolean } = {}
): Promise<{ id: string; created: boolean; updated: boolean }> {
  const email = normalizeEmail(input.email);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new CrmInputError(`"${input.email}" is not an email address`);
  }
  const name = input.name?.trim() || (email ? email.split("@")[0] : "");
  if (!name) throw new CrmInputError("A person needs a name or an email");

  const companyId = await resolvePersonCompany(input, email);

  const existing = email
    ? await prisma.person.findUnique({ where: { email } })
    : await findPersonByName(name, companyId);
  if (existing) {
    const fill: Prisma.PersonUncheckedUpdateInput = {};
    const set = (key: "name" | "phone" | "title" | "linkedinUrl", value: string | null | undefined) => {
      const next = value?.trim();
      if (next && next !== existing[key] && (overwrite || !existing[key])) fill[key] = next;
    };
    set("name", input.name);
    set("phone", input.phone);
    set("title", input.title);
    set("linkedinUrl", input.linkedinUrl);
    // Only a company the caller actually named may replace the current one.
    const named = Boolean(input.companyId || input.companyName || input.companyDomain);
    if (companyId && companyId !== existing.companyId && (!existing.companyId || (overwrite && named))) {
      fill.companyId = companyId;
    }
    if (Object.keys(fill).length === 0) return { id: existing.id, created: false, updated: false };
    await prisma.person.update({ where: { id: existing.id }, data: fill });
    return { id: existing.id, created: false, updated: true };
  }

  try {
    const person = await prisma.person.create({
      data: {
        name,
        email,
        phone: input.phone?.trim() || null,
        title: input.title?.trim() || null,
        linkedinUrl: input.linkedinUrl?.trim() || null,
        companyId,
      },
      select: { id: true },
    });
    return { id: person.id, created: true, updated: false };
  } catch (error) {
    if (email && isUniqueViolation(error)) {
      const winner = await prisma.person.findUnique({ where: { email }, select: { id: true } });
      if (winner) return { id: winner.id, created: false, updated: false };
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new CrmInputError("Company not found");
    }
    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* Deals                                                                       */
/* -------------------------------------------------------------------------- */

/** The pipeline and stage a new deal starts in when the caller names neither. */
export async function resolveDealStage(
  pipelineId?: string,
  stageId?: string
): Promise<{ pipelineId: string; stageId: string; kind: "OPEN" | "WON" | "LOST" }> {
  if (stageId) {
    const stage = await prisma.pipelineStage.findUnique({
      where: { id: stageId },
      select: { id: true, pipelineId: true, kind: true },
    });
    if (!stage || (pipelineId && stage.pipelineId !== pipelineId)) {
      throw new CrmInputError("Stage not found");
    }
    return { pipelineId: stage.pipelineId, stageId: stage.id, kind: stage.kind };
  }
  const stage = await prisma.pipelineStage.findFirst({
    where: pipelineId ? { pipelineId } : {},
    orderBy: [{ pipeline: { order: "asc" } }, { order: "asc" }],
    select: { id: true, pipelineId: true, kind: true },
  });
  if (!stage) throw new CrmInputError(pipelineId ? "That pipeline has no stages" : "Create a pipeline first");
  return { pipelineId: stage.pipelineId, stageId: stage.id, kind: stage.kind };
}

export interface DealInput {
  title: string;
  description?: string | null;
  value?: number | null;
  currency?: string;
  pipelineId?: string;
  stageId?: string;
  companyId?: string | null;
  ownerId?: string | null;
  expectedCloseDate?: Date | null;
  personIds?: string[];
  leadSource?: string | null;
  score?: number | null;
  nextStep?: string | null;
  nextStepAt?: Date | null;
  lastContactAt?: Date | null;
}

export async function createDeal(input: DealInput, actorId: string, source = "app") {
  const target = await resolveDealStage(input.pipelineId, input.stageId);
  const last = await prisma.deal.findFirst({
    where: { stageId: target.stageId },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  let deal;
  try {
    deal = await prisma.deal.create({
      data: {
        title: input.title,
        description: input.description?.trim() || null,
        value: input.value ?? null,
        currency: (input.currency ?? "USD").toUpperCase(),
        pipelineId: target.pipelineId,
        stageId: target.stageId,
        order: (last?.order ?? 0) + 1000,
        companyId: input.companyId ?? null,
        ownerId: input.ownerId === undefined ? actorId : input.ownerId,
        expectedCloseDate: input.expectedCloseDate ?? null,
        leadSource: input.leadSource?.trim() || null,
        score: input.score ?? null,
        nextStep: input.nextStep?.trim() || null,
        nextStepAt: input.nextStepAt ?? null,
        lastContactAt: input.lastContactAt ?? null,
        closedAt: target.kind === "OPEN" ? null : new Date(),
        people: input.personIds?.length
          ? { create: [...new Set(input.personIds)].map((personId) => ({ personId })) }
          : undefined,
      },
      select: DEAL_SELECT,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      throw new CrmInputError("Company, owner or person not found");
    }
    throw error;
  }

  await recordActivityQuietly({
    type: "DEAL_CREATED",
    title: `Deal created: ${deal.title}`,
    actorId,
    source,
    dealId: deal.id,
    companyId: deal.company?.id,
  });
  return deal;
}

/**
 * Moves a deal to a stage (of its own pipeline or another) and writes the
 * timeline row for it. Entering a WON or LOST stage closes the deal; leaving
 * one reopens it. Returns null when the deal does not exist.
 */
export async function moveDeal(
  dealId: string,
  stageId: string,
  actorId: string,
  options: { order?: number; lostReason?: string | null; source?: string } = {}
) {
  const [deal, stage] = await Promise.all([
    prisma.deal.findUnique({
      where: { id: dealId },
      select: { id: true, title: true, stageId: true, closedAt: true, stage: { select: { name: true } } },
    }),
    prisma.pipelineStage.findUnique({
      where: { id: stageId },
      select: { id: true, name: true, kind: true, pipelineId: true },
    }),
  ]);
  if (!deal) return null;
  if (!stage) throw new CrmInputError("Stage not found");

  const changed = deal.stageId !== stage.id;
  let order = options.order;
  if (order === undefined && changed) {
    const last = await prisma.deal.findFirst({
      where: { stageId: stage.id },
      orderBy: { order: "desc" },
      select: { order: true },
    });
    order = (last?.order ?? 0) + 1000;
  }

  const updated = await prisma.deal.update({
    where: { id: dealId },
    data: {
      stageId: stage.id,
      pipelineId: stage.pipelineId,
      ...(order === undefined ? {} : { order }),
      closedAt: stage.kind === "OPEN" ? null : (deal.closedAt ?? new Date()),
      ...(stage.kind === "LOST" && options.lostReason !== undefined ? { lostReason: options.lostReason } : {}),
      ...(stage.kind !== "LOST" && changed ? { lostReason: null } : {}),
    },
    select: DEAL_SELECT,
  });

  if (changed) {
    await recordActivityQuietly({
      type: stage.kind === "WON" ? "DEAL_WON" : stage.kind === "LOST" ? "DEAL_LOST" : "STAGE_CHANGE",
      title:
        stage.kind === "WON"
          ? `Deal won: ${deal.title}`
          : stage.kind === "LOST"
            ? `Deal lost: ${deal.title}`
            : `${deal.title} moved from ${deal.stage.name} to ${stage.name}`,
      body: stage.kind === "LOST" && options.lostReason ? options.lostReason : null,
      actorId,
      source: options.source ?? "app",
      dealId,
      companyId: updated.company?.id,
    });
  }
  return updated;
}
