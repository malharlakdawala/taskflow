import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireProjectRole } from "@/lib/project-access";
import { formatZodError } from "@/lib/validation";
import { notFound } from "@/lib/crm/http";
import { updateViewSchema } from "@/lib/board";

type Context = { params: Promise<{ id: string }> };

async function open(id: string) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const row = await prisma.savedView.findUnique({ where: { id }, select: { projectId: true } });
  return row ? requireProjectRole(guard.user, row.projectId, "EDITOR") : notFound("View");
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  const rejection = await open(id);
  if (rejection) return rejection;
  const parsed = updateViewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { name, config } = parsed.data;
  await prisma.savedView.updateMany({ where: { id }, data: { name, ...(config ? { config: JSON.stringify(config) } : {}) } });
  return NextResponse.json({ success: true });
}

export async function DELETE(_request: Request, { params }: Context) {
  const { id } = await params;
  const rejection = await open(id);
  if (rejection) return rejection;
  await prisma.savedView.deleteMany({ where: { id } });
  return NextResponse.json({ success: true });
}
