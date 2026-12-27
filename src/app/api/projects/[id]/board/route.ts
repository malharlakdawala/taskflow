import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireProjectRole } from "@/lib/project-access";
import { formatZodError } from "@/lib/validation";
import { badRequest } from "@/lib/crm/http";
import { createFieldSchema, createViewSchema } from "@/lib/board";
import { FIELD_SELECT, boardData, toField } from "@/lib/board-data";

type Context = { params: Promise<{ id: string }> };
const MAX_FIELDS = 40;

/** The project's fields, saved views and field values. Tasks come from /api/tasks. */
export async function GET(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const rejection = await requireProjectRole(guard.user, id, "VIEWER");
  return rejection ?? NextResponse.json(await boardData(id));
}

/** Adds `{ field }` or `{ view }`. */
export async function POST(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id: projectId } = await params;
  const rejection = await requireProjectRole(guard.user, projectId, "EDITOR");
  if (rejection) return rejection;
  if (!(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }))) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  const body = await request.json().catch(() => null);
  if (body?.view) {
    const parsed = createViewSchema.safeParse(body.view);
    if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
    const { name, config } = parsed.data;
    const view = await prisma.savedView.create({ data: { projectId, name, config: JSON.stringify(config) } });
    return NextResponse.json({ id: view.id, name, config }, { status: 201 });
  }
  const parsed = createFieldSchema.safeParse(body?.field);
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  if ((await prisma.field.count({ where: { projectId } })) >= MAX_FIELDS) return badRequest(`A project can have ${MAX_FIELDS} fields`);
  const { name, type, options } = parsed.data;
  const field = await prisma.field.create({
    data: { projectId, name, type, options: JSON.stringify(type === "SELECT" ? options : []) }, select: FIELD_SELECT,
  });
  return NextResponse.json(toField(field), { status: 201 });
}
