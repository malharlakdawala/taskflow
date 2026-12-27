import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { sanitizeRichText } from "@/lib/sanitize";
import { crmErrorResponse } from "@/lib/crm/http";
import { PAGE_SUMMARY, createPageSchema, loadPage, pagesWhere, placeSchema, requirePlace } from "@/lib/hub";

/** Docs in `?projectId=` or `?companyId=`; with neither, the caller's private notes. */
export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const params = new URL(request.url).searchParams;
  const place = placeSchema.safeParse({ projectId: params.get("projectId"), companyId: params.get("companyId") });
  if (!place.success) return NextResponse.json(formatZodError(place.error), { status: 400 });
  const rejection = await requirePlace(guard.user, place.data, "VIEWER");
  if (rejection) return rejection;

  return NextResponse.json(
    await prisma.page.findMany({
      where: pagesWhere(guard.user, place.data),
      select: PAGE_SUMMARY,
      orderBy: { updatedAt: "desc" },
      take: 500,
    })
  );
}

export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const parsed = createPageSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { title, content, parentId, projectId = null, companyId = null } = parsed.data;
  const rejection = await requirePlace(guard.user, { projectId }, "EDITOR");
  if (rejection) return rejection;

  if (parentId) {
    // A sub-page lives where its parent does.
    const parent = await loadPage(guard.user, parentId, "EDITOR");
    if (!parent.ok) return parent.response;
    if ((parent.page.project?.id ?? null) !== projectId || (parent.page.company?.id ?? null) !== companyId) {
      return NextResponse.json({ error: "A sub-page has to be in the same place as its parent" }, { status: 400 });
    }
  }
  try {
    const page = await prisma.page.create({
      data: {
        title,
        content: sanitizeRichText(content ?? ""),
        parentId: parentId ?? null,
        projectId,
        companyId,
        createdById: guard.user.id,
        updatedById: guard.user.id,
      },
      select: PAGE_SUMMARY,
    });
    return NextResponse.json(page, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "That doc already exists");
  }
}
