import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";
import { getProjectRole } from "@/lib/project-access";
import { likeTerm } from "@/lib/d1-batch";
import { toPlainText } from "@/lib/utils";
import { listActivities, recordActivity } from "@/lib/crm/activity";
import { projectVisibility } from "@/lib/crm/http";
import { addSuggestion } from "@/lib/crm/suggestions";
import { dealChangeSchema, leadSchema } from "@/lib/crm/suggestion-schema";
import { normalizeDomain, normalizeEmail } from "@/lib/crm/identity";
import {
  COMPANY_SELECT,
  CrmInputError,
  DEAL_SELECT,
  PERSON_SELECT,
  PIPELINE_SELECT,
  createDeal,
  moveDeal,
  serializeCompany,
  serializeDeal,
  upsertCompany,
  upsertPerson,
} from "@/lib/crm/records";
import { LOGGABLE_ACTIVITY_TYPES } from "@/lib/crm/types";
import { McpToolError, enumOf, object, str, type McpTool } from "@/lib/mcp/tool";

/**
 * CRM over MCP. These are what lets an agent keep the CRM current from email,
 * meetings and chat, so the writes are built to be repeated: people and
 * companies are upserts, and log_activity takes the source's own id.
 *
 * There is no delete: removing a client record is done in the app.
 */

/** The coding agent works on tickets; client records are none of its business. */
function requireCrm(actor: AppUser) {
  if (actor.kind !== "HUMAN" || actor.role === "CLIENT") {
    throw new McpToolError("This account has no access to the CRM");
  }
}

export function crmTool<S extends z.ZodType>(tool: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  schema: S;
  run: (input: z.infer<S>, actor: AppUser) => Promise<unknown>;
}): McpTool {
  return {
    ...tool,
    async run(args, actor) {
      requireCrm(actor);
      try {
        return await tool.run(args as z.infer<S>, actor);
      } catch (error) {
        if (error instanceof CrmInputError) throw new McpToolError(error.message);
        throw error;
      }
    },
  };
}

/** For create_task: checks the CRM ids exist, and fills in a deal's company. */
export async function resolveCrmLinks(actor: AppUser, dealId?: string, companyId?: string) {
  if (!dealId && !companyId) return {};
  requireCrm(actor);
  const deal = dealId
    ? await prisma.deal.findUnique({ where: { id: dealId }, select: { companyId: true } })
    : null;
  if (dealId && !deal) throw new McpToolError(`No deal with id ${dealId}`);
  if (companyId) await mustExist("company", companyId);
  return { dealId: dealId ?? null, companyId: companyId ?? deal?.companyId ?? null };
}

async function mustExist(kind: "company" | "person", id: string) {
  const row =
    kind === "company"
      ? await prisma.company.findUnique({ where: { id }, select: { id: true } })
      : await prisma.person.findUnique({ where: { id }, select: { id: true } });
  if (!row) throw new McpToolError(`No ${kind} with id ${id}`);
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new McpToolError(`Could not read "${value}" as a date`);
  return date;
}

const plainTimeline = async (actor: AppUser, filter: Parameters<typeof listActivities>[1]) =>
  (await listActivities(actor, { ...filter, limit: 20 })).map((activity) => ({
    type: activity.type,
    title: activity.title,
    body: activity.body ? toPlainText(activity.body).slice(0, 1000) : null,
    occurredAt: activity.occurredAt,
    source: activity.source,
    by: activity.actor?.email ?? null,
  }));

const LIMIT = { type: "number", description: "How many to return (1-100, default 25)" };
const limitSchema = z.number().int().min(1).max(100).optional();
const OVERWRITE = {
  type: "boolean",
  description: "Replace values already on the record. Default false: only blanks are filled in.",
};

const listCompanies = crmTool({
  name: "list_companies",
  description: "List CRM companies, optionally searching name and domain.",
  inputSchema: object({ query: str("Words in the name or domain"), limit: LIMIT }),
  schema: z.object({ query: z.string().optional(), limit: limitSchema }),
  async run(input) {
    const q = likeTerm(input.query);
    const companies = await prisma.company.findMany({
      where: q ? { OR: [{ name: { contains: q } }, { domain: { contains: q } }] } : {},
      select: COMPANY_SELECT,
      orderBy: { name: "asc" },
      take: input.limit ?? 25,
    });
    return { count: companies.length, companies: companies.map(serializeCompany) };
  },
});

const getCompany = crmTool({
  name: "get_company",
  description: "One company with its people, deals and recent timeline. Pass company_id or domain.",
  inputSchema: object({ company_id: str("The company's UUID"), domain: str("Its domain, e.g. acme.com") }),
  schema: z.object({ company_id: z.uuid().optional(), domain: z.string().optional() }),
  async run(input, actor) {
    const domain = normalizeDomain(input.domain);
    if (!input.company_id && !domain) throw new McpToolError("Pass company_id or a domain like acme.com");
    const company = await prisma.company.findUnique({
      where: input.company_id ? { id: input.company_id } : { domain: domain! },
      select: COMPANY_SELECT,
    });
    if (!company) throw new McpToolError("No such company");
    const [people, deals, canSeeProject, timeline] = await Promise.all([
      prisma.person.findMany({ where: { companyId: company.id }, select: PERSON_SELECT, take: 100 }),
      prisma.deal.findMany({ where: { companyId: company.id }, select: DEAL_SELECT, take: 100 }),
      projectVisibility(actor),
      plainTimeline(actor, { companyId: company.id }),
    ]);
    return {
      company: serializeCompany(company),
      people,
      deals: deals.map((deal) => serializeDeal(deal, canSeeProject)),
      timeline,
    };
  },
});

const upsertCompanyTool = crmTool({
  name: "upsert_company",
  description:
    "Create a company, or update the one with the same domain (or name). Safe to repeat. " +
    "By default only empty fields on an existing company are filled in.",
  inputSchema: object({
    name: str("Company name"),
    domain: str("Website domain, e.g. acme.com. The best way to avoid duplicates."),
    website: str("Full website URL"),
    description: str("What they do, or anything worth knowing"),
    overwrite: OVERWRITE,
  }),
  schema: z.object({
    name: z.string().trim().max(200).optional(),
    domain: z.string().max(300).optional(),
    website: z.string().max(500).optional(),
    description: z.string().max(5000).optional(),
    overwrite: z.boolean().optional(),
  }),
  async run({ overwrite, ...input }) {
    const { id, created } = await upsertCompany(input, { overwrite });
    const company = await prisma.company.findUniqueOrThrow({ where: { id }, select: COMPANY_SELECT });
    return { created, company: serializeCompany(company) };
  },
});

const listPeople = crmTool({
  name: "list_people",
  description: "List CRM contacts, optionally searching name, email and company.",
  inputSchema: object({
    query: str("Words in the name, email or company"),
    company_id: str("Only people at this company"),
    limit: LIMIT,
  }),
  schema: z.object({ query: z.string().optional(), company_id: z.uuid().optional(), limit: limitSchema }),
  async run(input) {
    const q = likeTerm(input.query);
    const people = await prisma.person.findMany({
      where: {
        ...(input.company_id ? { companyId: input.company_id } : {}),
        ...(q
          ? { OR: [{ name: { contains: q } }, { email: { contains: q } }, { company: { name: { contains: q } } }] }
          : {}),
      },
      select: PERSON_SELECT,
      orderBy: { name: "asc" },
      take: input.limit ?? 25,
    });
    return { count: people.length, people };
  },
});

const getPerson = crmTool({
  name: "get_person",
  description: "One contact with their deals and recent timeline. Pass person_id or email.",
  inputSchema: object({ person_id: str("The person's UUID"), email: str("Their email address") }),
  schema: z.object({ person_id: z.uuid().optional(), email: z.string().optional() }),
  async run(input, actor) {
    const email = normalizeEmail(input.email);
    if (!input.person_id && !email) throw new McpToolError("Pass person_id or email");
    const person = await prisma.person.findUnique({
      where: input.person_id ? { id: input.person_id } : { email: email! },
      select: PERSON_SELECT,
    });
    if (!person) throw new McpToolError("No such person");
    const [deals, canSeeProject, timeline] = await Promise.all([
      prisma.deal.findMany({ where: { people: { some: { personId: person.id } } }, select: DEAL_SELECT, take: 100 }),
      projectVisibility(actor),
      plainTimeline(actor, { personId: person.id }),
    ]);
    return { person, deals: deals.map((deal) => serializeDeal(deal, canSeeProject)), timeline };
  },
});

const upsertPersonTool = crmTool({
  name: "upsert_person",
  description:
    "Create a contact, or update the one with the same email. Safe to repeat. A work email files " +
    "them under the matching company, creating it if needed. By default only empty fields on an " +
    "existing contact are filled in.",
  inputSchema: object({
    name: str("Full name"),
    email: str("Email address. The best way to avoid duplicates."),
    phone: str("Phone number"),
    title: str("Job title"),
    linkedin_url: str("LinkedIn profile URL"),
    company_id: str("Company UUID, if known"),
    company_name: str("Company name, if company_id is not known"),
    company_domain: str("Company domain, if company_id is not known"),
    overwrite: OVERWRITE,
  }),
  schema: z.object({
    name: z.string().trim().max(200).optional(),
    email: z.string().max(320).optional(),
    phone: z.string().max(60).optional(),
    title: z.string().max(200).optional(),
    linkedin_url: z.string().max(500).optional(),
    company_id: z.uuid().optional(),
    company_name: z.string().max(200).optional(),
    company_domain: z.string().max(300).optional(),
    overwrite: z.boolean().optional(),
  }),
  async run(input) {
    if (input.company_id) await mustExist("company", input.company_id);
    const { id, created } = await upsertPerson(
      {
        name: input.name,
        email: input.email,
        phone: input.phone,
        title: input.title,
        linkedinUrl: input.linkedin_url,
        companyId: input.company_id,
        companyName: input.company_name,
        companyDomain: input.company_domain,
      },
      { overwrite: input.overwrite }
    );
    return { created, person: await prisma.person.findUniqueOrThrow({ where: { id }, select: PERSON_SELECT }) };
  },
});

const listDeals = crmTool({
  name: "list_deals",
  description: "List deals, and the pipelines with their stage names.",
  inputSchema: object({
    query: str("Words in the deal title or company name"),
    company_id: str("Only deals with this company"),
    open_only: { type: "boolean", description: "Leave out won and lost deals" },
    limit: LIMIT,
  }),
  schema: z.object({
    query: z.string().optional(),
    company_id: z.uuid().optional(),
    open_only: z.boolean().optional(),
    limit: limitSchema,
  }),
  async run(input, actor) {
    const q = likeTerm(input.query);
    const [deals, pipelines, canSeeProject] = await Promise.all([
      prisma.deal.findMany({
        where: {
          ...(input.company_id ? { companyId: input.company_id } : {}),
          ...(input.open_only ? { stage: { kind: "OPEN" } } : {}),
          ...(q ? { OR: [{ title: { contains: q } }, { company: { name: { contains: q } } }] } : {}),
        },
        select: DEAL_SELECT,
        orderBy: { updatedAt: "desc" },
        take: input.limit ?? 25,
      }),
      prisma.pipeline.findMany({ select: PIPELINE_SELECT, orderBy: { order: "asc" } }),
      projectVisibility(actor),
    ]);
    return { count: deals.length, deals: deals.map((deal) => serializeDeal(deal, canSeeProject)), pipelines };
  },
});

/** Stages are named, as projects and phases are. Null pipeline means the first one. */
async function stageByName(name: string, pipelineId?: string): Promise<string> {
  const pipelines = await prisma.pipeline.findMany({ select: PIPELINE_SELECT, orderBy: { order: "asc" } });
  const pipeline = pipelineId ? pipelines.find((p) => p.id === pipelineId) : pipelines[0];
  const stage = pipeline?.stages.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  if (!stage) {
    const names = pipeline?.stages.map((s) => s.name).join(", ") ?? "none";
    throw new McpToolError(`No stage called "${name}". Stages: ${names}`);
  }
  return stage.id;
}

const SIGNAL_FIELDS = {
  score: { type: "integer", description: "0-100: how likely and how good a fit" },
  next_step: str("The one thing to do next, e.g. Send pricing"),
  next_step_at: str("When that is due, YYYY-MM-DD or ISO 8601 with an offset"),
  last_contact_at: str("When you last spoke, YYYY-MM-DD or ISO 8601 with an offset"),
};

const DEAL_FIELDS = {
  value: { type: "number", description: "Expected value" },
  currency: str("3-letter code, e.g. USD or INR"),
  company_id: str("The company's UUID"),
  expected_close_date: str("YYYY-MM-DD"),
  description: str("Plain-text notes about the deal"),
  lead_source: str("Where it came from, e.g. whatsapp, gmail, or who referred it"),
  ...SIGNAL_FIELDS,
};
const signalFields = {
  score: z.number().int().min(0).max(100).optional(),
  next_step: z.string().trim().max(500).optional(),
  next_step_at: z.string().optional(),
  last_contact_at: z.string().optional(),
};

const dealFields = {
  value: z.number().finite().min(0).optional(),
  currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  company_id: z.uuid().optional(),
  expected_close_date: z.string().optional(),
  description: z.string().max(5000).optional(),
  lead_source: z.string().trim().max(100).optional(),
  ...signalFields,
};

const createDealTool = crmTool({
  name: "create_deal",
  description: "Create a deal, owned by you. Starts in the first stage unless a stage is named.",
  inputSchema: object(
    {
      title: str("What the deal is, e.g. Acme website redesign"),
      stage: str("Stage name, e.g. Proposal"),
      person_ids: { type: "array", items: { type: "string" }, description: "UUIDs of the contacts involved" },
      ...DEAL_FIELDS,
    },
    ["title"]
  ),
  schema: z.object({
    title: z.string().trim().min(1).max(300),
    stage: z.string().optional(),
    person_ids: z.array(z.uuid()).max(20).optional(),
    ...dealFields,
  }),
  async run(input, actor) {
    const deal = await createDeal(
      {
        title: input.title,
        stageId: input.stage ? await stageByName(input.stage) : undefined,
        description: input.description,
        value: input.value,
        currency: input.currency,
        companyId: input.company_id,
        expectedCloseDate: parseDate(input.expected_close_date),
        personIds: input.person_ids,
        leadSource: input.lead_source,
        score: input.score,
        nextStep: input.next_step,
        nextStepAt: parseDate(input.next_step_at),
        lastContactAt: parseDate(input.last_contact_at),
      },
      actor.id,
      "mcp"
    );
    return { deal: serializeDeal(deal) };
  },
});

const updateDealTool = crmTool({
  name: "update_deal",
  description: "Change a deal's details. Only the fields you pass are touched. Use move_deal for its stage.",
  inputSchema: object({ deal_id: str("The deal's UUID"), title: str("New title"), ...DEAL_FIELDS }, ["deal_id"]),
  schema: z.object({ deal_id: z.uuid(), title: z.string().trim().min(1).max(300).optional(), ...dealFields }),
  async run(input, actor) {
    if (input.company_id) await mustExist("company", input.company_id);
    const exists = await prisma.deal.findUnique({ where: { id: input.deal_id }, select: { id: true } });
    if (!exists) throw new McpToolError(`No deal with id ${input.deal_id}`);
    const deal = await prisma.deal.update({
      where: { id: input.deal_id },
      data: {
        title: input.title,
        description: input.description,
        value: input.value,
        currency: input.currency?.toUpperCase(),
        companyId: input.company_id,
        ...(input.expected_close_date === undefined
          ? {}
          : { expectedCloseDate: parseDate(input.expected_close_date) }),
        leadSource: input.lead_source,
        score: input.score,
        nextStep: input.next_step,
        ...(input.next_step_at === undefined ? {} : { nextStepAt: parseDate(input.next_step_at) }),
        ...(input.last_contact_at === undefined ? {} : { lastContactAt: parseDate(input.last_contact_at) }),
      },
      select: DEAL_SELECT,
    });
    return { deal: serializeDeal(deal, await projectVisibility(actor)) };
  },
});

const moveDealTool = crmTool({
  name: "move_deal",
  description:
    "Move a deal to another stage of its pipeline, by stage name. Moving to a won or lost stage closes it.",
  inputSchema: object(
    {
      deal_id: str("The deal's UUID"),
      stage: str("Stage name, e.g. Negotiation or Won"),
      lost_reason: str("Why, when moving to a lost stage"),
    },
    ["deal_id", "stage"]
  ),
  schema: z.object({ deal_id: z.uuid(), stage: z.string().min(1), lost_reason: z.string().max(1000).optional() }),
  async run(input, actor) {
    const current = await prisma.deal.findUnique({ where: { id: input.deal_id }, select: { pipelineId: true } });
    if (!current) throw new McpToolError(`No deal with id ${input.deal_id}`);
    const stageId = await stageByName(input.stage, current.pipelineId);
    const deal = await moveDeal(input.deal_id, stageId, actor.id, { lostReason: input.lost_reason, source: "mcp" });
    if (!deal) throw new McpToolError(`No deal with id ${input.deal_id}`);
    return { deal: serializeDeal(deal, await projectVisibility(actor)) };
  },
});

const logActivity = crmTool({
  name: "log_activity",
  description:
    "Put a note, call, meeting, email or message on a client's timeline. Link it by id, or by " +
    "person_email / company_domain. When filing something from another system, pass source and " +
    "external_id: logging the same item again then does nothing.",
  inputSchema: object(
    {
      type: enumOf(LOGGABLE_ACTIVITY_TYPES, "What kind of thing happened"),
      title: str("One line, e.g. the meeting title or email subject"),
      body: str("Details or summary. Markdown is supported."),
      occurred_at: str("When it happened, ISO 8601. Defaults to now."),
      person_email: str("Email of an existing contact"),
      company_domain: str("Domain of an existing company"),
      person_id: str("The person's UUID"),
      company_id: str("The company's UUID"),
      deal_id: str("The deal's UUID"),
      project_id: str("A project's UUID"),
      source: str("Where it came from, e.g. fathom, gmail, whatsapp, slack"),
      external_id: str("That system's own id for it"),
    },
    ["type", "title"]
  ),
  schema: z.object({
    type: z.enum(LOGGABLE_ACTIVITY_TYPES),
    title: z.string().trim().min(1).max(300),
    body: z.string().max(100_000).optional(),
    occurred_at: z.string().optional(),
    person_email: z.string().optional(),
    company_domain: z.string().optional(),
    person_id: z.uuid().optional(),
    company_id: z.uuid().optional(),
    deal_id: z.uuid().optional(),
    project_id: z.uuid().optional(),
    source: z.string().trim().min(1).max(50).optional(),
    external_id: z.string().trim().min(1).max(500).optional(),
  }),
  async run(input, actor) {
    if (input.external_id && !input.source) throw new McpToolError("Pass source together with external_id");

    let personId = input.person_id ?? null;
    if (personId) await mustExist("person", personId);
    const email = normalizeEmail(input.person_email);
    if (!personId && email) {
      personId = (await prisma.person.findUnique({ where: { email }, select: { id: true } }))?.id ?? null;
      if (!personId) throw new McpToolError(`No contact with email ${email}. Add them with upsert_person first.`);
    }
    let companyId = input.company_id ?? null;
    if (companyId) await mustExist("company", companyId);
    const domain = normalizeDomain(input.company_domain);
    if (!companyId && domain) {
      companyId = (await prisma.company.findUnique({ where: { domain }, select: { id: true } }))?.id ?? null;
      if (!companyId) throw new McpToolError(`No company with domain ${domain}. Add it with upsert_company first.`);
    }
    if (input.deal_id) {
      const deal = await prisma.deal.findUnique({ where: { id: input.deal_id }, select: { id: true } });
      if (!deal) throw new McpToolError(`No deal with id ${input.deal_id}`);
    }
    if (input.project_id && actor.role !== "ADMIN") {
      const role = await getProjectRole(actor.id, input.project_id);
      if (role !== "EDITOR") throw new McpToolError("You can't add to that project");
    }
    if (!personId && !companyId && !input.deal_id && !input.project_id) {
      throw new McpToolError("Link it to a person, company, deal or project");
    }

    const { activity, created } = await recordActivity({
      type: input.type,
      title: input.title,
      body: input.body,
      occurredAt: parseDate(input.occurred_at) ?? undefined,
      source: input.source?.toLowerCase() ?? "mcp",
      externalId: input.external_id,
      actorId: actor.id,
      personId,
      companyId,
      dealId: input.deal_id,
      projectId: input.project_id,
    });
    return { created, activity_id: activity.id };
  },
});

const suggestionBasics = {
  reason: z.string().trim().min(1).max(2000),
  confidence: z.enum(["HIGH", "MEDIUM", "LOW"]).optional(),
  source: z.string().trim().min(1).max(50),
  external_id: z.string().trim().min(1).max(300),
};
const SUGGESTION_FIELDS = {
  reason: str("Why, in one or two plain sentences a teammate can check. Say what is a guess."),
  confidence: enumOf(["HIGH", "MEDIUM", "LOW"], "Defaults to MEDIUM"),
  source: str("Where you found it: gmail, whatsapp, fathom"),
  external_id: str("That system's id for the thread, chat or meeting. Add the date for a later change to the same one."),
};

const checked = <T>(schema: z.ZodType<T>, value: unknown): T => {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new McpToolError(`${issue.path.join(".")}: ${issue.message}`);
};

const suggestLead = crmTool({
  name: "suggest_lead",
  description:
    "Propose a new lead for a person to approve. Nothing is added to the CRM until they do. Use this, not create_deal, for anything you found on your own. Check list_deals first. The same source and external_id is only ever queued once, and is ignored if it was dismissed.",
  inputSchema: object(
    {
      deal_title: str("What the deal is, e.g. Acme: website redesign"),
      company_name: str("Company name"),
      company_domain: str("Website domain, only if you know it"),
      person_name: str("Contact's name"),
      person_email: str("Contact's email"),
      person_phone: str("Contact's phone. WhatsApp @lid ids are not phone numbers."),
      person_title: str("Contact's job title"),
      stage: str("Stage name. Defaults to the first."),
      value: { type: "number", description: "Only if stated" },
      currency: str("3-letter code"),
      description: str("What they want"),
      lead_source: str("Channel, or who referred them. Defaults to source."),
      ...SIGNAL_FIELDS,
      ...SUGGESTION_FIELDS,
    },
    ["deal_title", "reason", "source", "external_id"]
  ),
  schema: z.object({
    deal_title: z.string(),
    company_name: z.string().optional(),
    company_domain: z.string().optional(),
    person_name: z.string().optional(),
    person_email: z.string().optional(),
    person_phone: z.string().optional(),
    person_title: z.string().optional(),
    stage: z.string().optional(),
    value: z.number().optional(),
    currency: z.string().optional(),
    description: z.string().optional(),
    lead_source: z.string().optional(),
    ...signalFields,
    ...suggestionBasics,
  }),
  async run(input, actor) {
    const personName = input.person_name || input.person_email;
    const payload = checked(leadSchema, {
      company: input.company_name ? { name: input.company_name, domain: input.company_domain } : undefined,
      person: personName
        ? { name: personName, email: input.person_email, phone: input.person_phone, title: input.person_title }
        : undefined,
      deal: {
        title: input.deal_title,
        description: input.description,
        stageId: input.stage ? await stageByName(input.stage) : undefined,
        leadSource: input.lead_source,
        value: input.value,
        currency: input.currency,
        score: input.score,
        nextStep: input.next_step,
        nextStepAt: parseDate(input.next_step_at)?.toISOString(),
        lastContactAt: parseDate(input.last_contact_at)?.toISOString(),
      },
    });
    const result = await addSuggestion({
      kind: "NEW_LEAD",
      title: input.deal_title,
      reason: input.reason,
      confidence: input.confidence ?? "MEDIUM",
      source: input.source.toLowerCase(),
      externalId: input.external_id,
      createdById: actor.id,
      payload,
    });
    return { created: result.created, status: result.status, suggestion_id: result.id };
  },
});

const suggestDealChange = crmTool({
  name: "suggest_deal_change",
  description:
    "Propose a change to an existing deal for a person to approve: a new stage, value, score or next step. Give only what should change.",
  inputSchema: object(
    {
      deal_id: str("The deal's UUID"),
      stage: str("Stage name to move it to"),
      lost_reason: str("Why, when the stage is a lost one"),
      value: { type: "number", description: "Only if stated" },
      currency: str("3-letter code"),
      ...SIGNAL_FIELDS,
      ...SUGGESTION_FIELDS,
    },
    ["deal_id", "reason", "source", "external_id"]
  ),
  schema: z.object({
    deal_id: z.uuid(),
    stage: z.string().optional(),
    lost_reason: z.string().optional(),
    value: z.number().optional(),
    currency: z.string().optional(),
    ...signalFields,
    ...suggestionBasics,
  }),
  async run(input, actor) {
    const deal = await prisma.deal.findUnique({
      where: { id: input.deal_id },
      select: { title: true, pipelineId: true },
    });
    if (!deal) throw new McpToolError(`No deal with id ${input.deal_id}`);
    const payload = checked(dealChangeSchema, {
      stageId: input.stage ? await stageByName(input.stage, deal.pipelineId) : undefined,
      lostReason: input.lost_reason,
      value: input.value,
      currency: input.currency,
      score: input.score,
      nextStep: input.next_step,
      nextStepAt: parseDate(input.next_step_at)?.toISOString(),
      lastContactAt: parseDate(input.last_contact_at)?.toISOString(),
    });
    if (Object.values(payload).every((value) => value === undefined)) {
      throw new McpToolError("Say what should change");
    }
    const result = await addSuggestion({
      kind: "DEAL_CHANGE",
      dealId: input.deal_id,
      title: input.stage ? `${deal.title}: move to ${input.stage}` : `${deal.title}: update`,
      reason: input.reason,
      confidence: input.confidence ?? "MEDIUM",
      source: input.source.toLowerCase(),
      externalId: `${input.deal_id}:${input.external_id}`,
      createdById: actor.id,
      payload,
    });
    return { created: result.created, status: result.status, suggestion_id: result.id };
  },
});

const listSuggestions = crmTool({
  name: "list_suggestions",
  description: "Leads and deal changes still waiting for a person's decision. They decide in TaskFlow, not here.",
  inputSchema: object({}),
  schema: z.object({}),
  async run() {
    const rows = await prisma.suggestion.findMany({
      where: { status: "PENDING" },
      select: { id: true, kind: true, title: true, reason: true, confidence: true, source: true, dealId: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { count: rows.length, suggestions: rows };
  },
});

export const CRM_TOOLS: McpTool[] = [
  suggestLead,
  suggestDealChange,
  listSuggestions,
  listCompanies,
  getCompany,
  upsertCompanyTool,
  listPeople,
  getPerson,
  upsertPersonTool,
  listDeals,
  createDealTool,
  updateDealTool,
  moveDealTool,
  logActivity,
];
