import { z } from "zod";
import { PROJECT_COLORS } from "@/lib/types";
import { LOGGABLE_ACTIVITY_TYPES } from "@/lib/crm/types";

/** Request schemas for the CRM API. Explicit allow-lists, as in lib/validation.ts. */

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) => text(max).nullish();
const dateSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD"))
  .nullable();

const atLeastOne = { message: "No fields to update" };
const hasKeys = (data: object) => Object.keys(data).length > 0;

export const createCompanySchema = z.object({
  name: text(200).min(1, "Name is required"),
  /** A domain or a full URL; stored as the bare domain. */
  domain: optionalText(300),
  website: optionalText(500),
  description: optionalText(5000),
  ownerId: z.uuid().nullish(),
});

export const updateCompanySchema = z
  .object({
    name: text(200).min(1),
    domain: text(300).nullable(),
    website: text(500).nullable(),
    description: text(5000).nullable(),
    ownerId: z.uuid().nullable(),
  })
  .partial()
  .refine(hasKeys, atLeastOne);

export const createPersonSchema = z.object({
  name: text(200).min(1, "Name is required"),
  email: z.email().max(320).nullish().or(z.literal("")),
  phone: optionalText(60),
  title: optionalText(200),
  linkedinUrl: optionalText(500),
  companyId: z.uuid().nullish(),
});

export const updatePersonSchema = z
  .object({
    name: text(200).min(1),
    email: z.email().max(320).nullable().or(z.literal("")),
    phone: text(60).nullable(),
    title: text(200).nullable(),
    linkedinUrl: text(500).nullable(),
    companyId: z.uuid().nullable(),
  })
  .partial()
  .refine(hasKeys, atLeastOne);

const stageKind = z.enum(["OPEN", "WON", "LOST"]);

export const createPipelineSchema = z.object({
  name: text(100).min(1, "Name is required"),
});

export const updatePipelineSchema = z.object({
  name: text(100).min(1, "Name is required"),
});

export const createStageSchema = z.object({
  name: text(100).min(1, "Name is required"),
  kind: stageKind.optional(),
});

export const updateStageSchema = z
  .object({
    name: text(100).min(1),
    kind: stageKind,
    order: z.number().finite(),
  })
  .partial()
  .refine(hasKeys, atLeastOne);

const currency = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{3}$/, "Expected a 3-letter currency code");
const money = z.number().finite().min(0).max(1e12);

export const createDealSchema = z.object({
  title: text(300).min(1, "Title is required"),
  description: optionalText(5000),
  value: money.nullish(),
  currency: currency.optional(),
  /** Defaults to the first pipeline and its first stage. */
  pipelineId: z.uuid().optional(),
  stageId: z.uuid().optional(),
  companyId: z.uuid().nullish(),
  ownerId: z.uuid().nullish(),
  expectedCloseDate: dateSchema.optional(),
  personIds: z.array(z.uuid()).max(20).optional(),
  leadSource: optionalText(100),
  score: z.number().int().min(0).max(100).nullish(),
  nextStep: optionalText(500),
  nextStepAt: dateSchema.optional(),
});

export const updateDealSchema = z
  .object({
    title: text(300).min(1),
    description: text(5000).nullable(),
    value: money.nullable(),
    currency,
    /** Moving to a stage of another pipeline moves the deal to that pipeline. */
    stageId: z.uuid(),
    order: z.number().finite(),
    companyId: z.uuid().nullable(),
    ownerId: z.uuid().nullable(),
    expectedCloseDate: dateSchema,
    lostReason: text(1000).nullable(),
    leadSource: text(100).nullable(),
    score: z.number().int().min(0).max(100).nullable(),
    nextStep: text(500).nullable(),
    nextStepAt: dateSchema,
    personIds: z.array(z.uuid()).max(20),
  })
  .partial()
  .refine(hasKeys, atLeastOne);

/** What to do about delivery when a deal is won. */
export const winDealSchema = z.object({
  project: z
    .discriminatedUnion("mode", [
      z.object({ mode: z.literal("none") }),
      z.object({
        mode: z.literal("new"),
        name: text(120).min(1, "Project name is required"),
        color: z.enum(PROJECT_COLORS).nullish(),
      }),
      z.object({ mode: z.literal("existing"), projectId: z.uuid() }),
    ])
    .default({ mode: "none" }),
});

export const createActivitySchema = z
  .object({
    type: z.enum(LOGGABLE_ACTIVITY_TYPES).default("NOTE"),
    /** Optional for a note: the first words of the body stand in for it. */
    title: optionalText(300),
    body: z.string().max(100_000).nullish(),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    companyId: z.uuid().nullish(),
    personId: z.uuid().nullish(),
    dealId: z.uuid().nullish(),
    projectId: z.uuid().nullish(),
  })
  .refine((data) => data.companyId || data.personId || data.dealId || data.projectId, {
    message: "Link the activity to a company, person, deal or project",
  })
  .refine((data) => data.title || data.body, { message: "Write a title or a note" });

const importRow = z.object({
  name: optionalText(200),
  email: optionalText(320),
  phone: optionalText(60),
  title: optionalText(200),
  linkedinUrl: optionalText(500),
  /** For a person: the company's name. */
  company: optionalText(200),
  /** A domain or website, for either kind. */
  domain: optionalText(500),
  description: optionalText(5000),
});
export type ImportRow = z.infer<typeof importRow>;

/**
 * Small on purpose: every row costs a few D1 queries and a Worker invocation
 * has a query budget. The import dialog sends a large file as several requests.
 */
export const IMPORT_BATCH_SIZE = 8;

export const importSchema = z.object({
  kind: z.enum(["people", "companies"]),
  rows: z.array(importRow).min(1).max(IMPORT_BATCH_SIZE),
});
