import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatZodError } from "@/lib/validation";
import { badRequest, crmErrorResponse } from "@/lib/crm/http";
import { MAX_UPLOAD_BYTES, deleteFile, uploadToBucket } from "@/lib/storage";
import { RESOURCE_SELECT, createLinkSchema, linkKind, linkTitle, placeSchema, requirePlace } from "@/lib/hub";
import { RESOURCE_LABEL_KEYS } from "@/lib/hub-types";

const DUPLICATE = "That already exists";

/** Files and links in `?projectId=` or `?companyId=`. */
export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const params = new URL(request.url).searchParams;
  const place = placeSchema.safeParse({ projectId: params.get("projectId"), companyId: params.get("companyId") });
  if (!place.success) return NextResponse.json(formatZodError(place.error), { status: 400 });
  const { projectId, companyId } = place.data;
  if (!projectId && !companyId) return badRequest("Say which project or company");
  const rejection = await requirePlace(guard.user, place.data, "VIEWER");
  if (rejection) return rejection;

  return NextResponse.json(
    await prisma.resource.findMany({
      where: projectId ? { projectId } : { companyId },
      select: RESOURCE_SELECT,
      orderBy: { createdAt: "desc" },
      take: 500,
    })
  );
}

/** JSON adds a link; multipart form data uploads a file. */
export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const isUpload = request.headers.get("content-type")?.startsWith("multipart/form-data");
  return isUpload ? addFile(request, guard.user) : addLink(request, guard.user);
}

type User = Parameters<typeof requirePlace>[0];

async function addLink(request: Request, user: User) {
  const parsed = createLinkSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { title, url, label, projectId, companyId } = parsed.data;
  const rejection = await requirePlace(user, { projectId, companyId }, "EDITOR");
  if (rejection) return rejection;
  try {
    const resource = await prisma.resource.create({
      data: { kind: linkKind(url), title: title || linkTitle(url), url, label, projectId, companyId, createdById: user.id },
      select: RESOURCE_SELECT,
    });
    return NextResponse.json(resource, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}

async function addFile(request: Request, user: User) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const place = placeSchema.safeParse({ projectId: form?.get("projectId"), companyId: form?.get("companyId") });
  if (!place.success) return NextResponse.json(formatZodError(place.error), { status: 400 });
  const { projectId, companyId } = place.data;
  if (!projectId && !companyId) return badRequest("Say which project or company");
  if (!(file instanceof File) || file.size === 0) return badRequest("No file provided");
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: `File exceeds the ${MAX_UPLOAD_BYTES / 1024 / 1024}MB limit` }, { status: 413 });
  }
  const rejection = await requirePlace(user, place.data, "EDITOR");
  if (rejection) return rejection;

  const stored = await uploadToBucket(new URL(request.url).origin, user.id, file);
  if ("error" in stored) return NextResponse.json({ error: stored.error }, { status: 500 });
  const label = RESOURCE_LABEL_KEYS.find((key) => key === form?.get("label")) ?? "OTHER";
  try {
    const resource = await prisma.resource.create({
      data: {
        kind: "FILE",
        title: file.name.slice(0, 200),
        url: stored.url,
        label,
        fileSize: file.size,
        mimeType: file.type || null,
        projectId,
        companyId,
        createdById: user.id,
      },
      select: RESOURCE_SELECT,
    });
    return NextResponse.json(resource, { status: 201 });
  } catch (error) {
    await deleteFile(stored.key).catch(console.error);
    return crmErrorResponse(error, DUPLICATE);
  }
}
