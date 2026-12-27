import { NextResponse } from "next/server";
import { z } from "zod";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireProjectRole } from "@/lib/project-access";
import { formatZodError } from "@/lib/validation";
import { badRequest, notFound } from "@/lib/crm/http";
import { FIELD_SELECT, setFieldValue, toField } from "@/lib/board-data";

const schema = z.object({ fieldId: z.uuid(), value: z.string().nullable() });

/** Sets one of the project's own fields on a task; null clears it. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const task = await prisma.task.findUnique({ where: { id }, select: { projectId: true } });
  if (!task?.projectId) return notFound("Task");
  const rejection = await requireProjectRole(guard.user, task.projectId, "EDITOR");
  if (rejection) return rejection;
  const field = await prisma.field.findFirst({ where: { id: parsed.data.fieldId, projectId: task.projectId }, select: FIELD_SELECT });
  if (!field) return notFound("Field");
  const problem = await setFieldValue(id, toField(field), parsed.data.value);
  return problem ? badRequest(problem) : NextResponse.json({ success: true });
}
