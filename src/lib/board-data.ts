import "server-only";

import { prisma } from "@/lib/prisma";
import { checkValue, viewConfigSchema, type BoardData, type BoardField, type FieldType } from "@/lib/board";

type Row = { id: string; name: string; type: string; options: string };
export const FIELD_SELECT = { id: true, name: true, type: true, options: true } as const;

export const toField = (row: Row): BoardField => ({ ...row, type: row.type as FieldType, options: JSON.parse(row.options) });

export async function projectFields(projectId: string): Promise<BoardField[]> {
  const rows = await prisma.field.findMany({ where: { projectId }, select: FIELD_SELECT, orderBy: { createdAt: "asc" } });
  return rows.map(toField);
}

export async function boardData(projectId: string): Promise<BoardData> {
  const [fields, views, rows] = await Promise.all([
    projectFields(projectId),
    prisma.savedView.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    // Both sides: a task moved to another project keeps its old values unseen.
    prisma.taskFieldValue.findMany({ where: { field: { projectId }, task: { projectId } } }),
  ]);
  const values: BoardData["values"] = {};
  for (const row of rows) (values[row.taskId] ??= {})[row.fieldId] = row.value;
  return {
    fields,
    values,
    views: views.flatMap(({ id, name, config }) => {
      const parsed = viewConfigSchema.safeParse(JSON.parse(config));
      return parsed.success ? [{ id, name, config: parsed.data }] : [];
    }),
  };
}

/** Saves one value. Returns what is wrong with it, or null when saved. */
export async function setFieldValue(taskId: string, field: BoardField, raw: string | null): Promise<string | null> {
  const checked = checkValue(field, raw);
  if ("error" in checked) return checked.error;
  const key = { taskId, fieldId: field.id };
  if (checked.value === null) await prisma.taskFieldValue.deleteMany({ where: key });
  else
    await prisma.taskFieldValue.upsert({
      where: { taskId_fieldId: key }, create: { ...key, value: checked.value }, update: { value: checked.value },
    });
  return null;
}
