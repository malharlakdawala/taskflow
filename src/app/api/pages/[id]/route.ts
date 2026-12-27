import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { sanitizeRichText } from "@/lib/sanitize";
import { conflict } from "@/lib/crm/http";
import { loadPage, requirePlace, savePage, updatePageSchema } from "@/lib/hub";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const loaded = await loadPage(guard.user, (await params).id, "VIEWER");
  if (!loaded.ok) return loaded.response;
  const readOnly = await requirePlace(guard.user, { projectId: loaded.page.project?.id }, "EDITOR");
  return NextResponse.json({ ...loaded.page, canEdit: readOnly === null });
}

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = updatePageSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const loaded = await loadPage(guard.user, id, "EDITOR");
  if (!loaded.ok) return loaded.response;

  const { title, content, version } = parsed.data;
  const saved = await savePage(
    id,
    version,
    { title, ...(content === undefined ? {} : { content: sanitizeRichText(content) }) },
    guard.user.id
  );
  if (!saved) return conflict("Someone else changed this doc while you were editing");
  return NextResponse.json({ version: version + 1 });
}

/** Deletes one doc. Its sub-pages stay, and move to the top level. */
export async function DELETE(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const loaded = await loadPage(guard.user, id, "EDITOR");
  if (!loaded.ok) return loaded.response;
  await prisma.page.deleteMany({ where: { id } });
  return NextResponse.json({ success: true });
}
