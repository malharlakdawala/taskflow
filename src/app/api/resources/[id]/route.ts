import { after, NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { notFound } from "@/lib/crm/http";
import { requirePlace } from "@/lib/hub";
import { deleteFile, keyFromUrl } from "@/lib/storage";

/** Removes a link, or a file along with its stored copy. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const resource = await prisma.resource.findUnique({
    where: { id },
    select: { kind: true, url: true, projectId: true, companyId: true },
  });
  if (!resource) return notFound("File");
  const rejection = await requirePlace(guard.user, resource, "EDITOR");
  if (rejection) return rejection;

  await prisma.resource.deleteMany({ where: { id } });
  // Only uploads own a stored copy. A LINK may point at someone else's file.
  const key = resource.kind === "FILE" ? keyFromUrl(resource.url) : null;
  if (key) after(() => deleteFile(key).catch(console.error));
  return NextResponse.json({ success: true });
}
