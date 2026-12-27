import { z } from "zod";

/** A project's own fields and saved views. Safe to import in the browser. */

export const FIELD_TYPES = { TEXT: "Text", NUMBER: "Number", DATE: "Date", SELECT: "Choice", CHECKBOX: "Checkbox", URL: "Link" } as const;
export type FieldType = keyof typeof FIELD_TYPES;
const TYPE_KEYS = Object.keys(FIELD_TYPES) as [FieldType, ...FieldType[]];

const name = z.string().trim().min(1, "Name is required").max(60);
const options = z
  .array(z.object({ id: z.string().min(1).max(40), name }))
  .max(50)
  .refine((all) => new Set(all.map((o) => o.name.toLowerCase())).size === all.length, "Two choices have the same name")
  .refine((all) => new Set(all.map((o) => o.id)).size === all.length, "Two choices have the same id");
export type FieldOption = z.infer<typeof options>[number];

export const createFieldSchema = z.object({ name, type: z.enum(TYPE_KEYS), options: options.default([]) });
export const updateFieldSchema = z.object({ name: name.optional(), options: options.optional() });

export interface BoardField { id: string; name: string; type: FieldType; options: FieldOption[] }

export const viewConfigSchema = z.object({
  layout: z.enum(["table", "board"]),
  /** "status", "priority" or a choice field's id. */
  groupBy: z.string().max(40),
  /** "" for the task order, "title", "dueDate", "priority" or a field's id. */
  sort: z.string().max(40),
  hideDone: z.boolean(),
  assigneeId: z.string().max(40),
  hidden: z.array(z.string().max(40)).max(100),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;
export const DEFAULT_VIEW: ViewConfig = { layout: "table", groupBy: "status", sort: "", hideDone: false, assigneeId: "", hidden: [] };

export const createViewSchema = z.object({ name, config: viewConfigSchema });
export const updateViewSchema = z.object({ name: name.optional(), config: viewConfigSchema.optional() });

export interface BoardData {
  fields: BoardField[];
  views: { id: string; name: string; config: ViewConfig }[];
  /** Task id, then field id. */
  values: Record<string, Record<string, string>>;
}

/** The value to store, null to clear it, or an error a person can act on. */
export function checkValue(field: BoardField, raw: string | null): { value: string | null } | { error: string } {
  const value = raw?.trim() ?? "";
  if (!value) return { value: null };
  if (value.length > 2000) return { error: "That is too long" };
  switch (field.type) {
    case "NUMBER": return Number.isFinite(Number(value)) ? { value: String(Number(value)) } : { error: `${field.name} has to be a number` };
    case "DATE": return z.iso.date().safeParse(value).success ? { value } : { error: `${field.name} has to be a date, YYYY-MM-DD` };
    case "SELECT": return field.options.some((o) => o.id === value) ? { value } : { error: `That is not one of the choices for ${field.name}` };
    case "CHECKBOX": return value === "true" ? { value } : value === "false" ? { value: null } : { error: `${field.name} is true or false` };
    case "URL": return z.url({ protocol: /^https?$/ }).safeParse(value).success ? { value } : { error: "Enter a full web address, starting with https://" };
    default: return { value };
  }
}
