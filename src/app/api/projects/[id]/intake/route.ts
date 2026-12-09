import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth";
import { appUrl } from "@/lib/email/client";

/**
 * A project's public report link.
 *
 *   GET    — is intake on, and the form and webhook URLs
 *   POST   — turn it on, or issue a new key (the old link stops working)
 *   DELETE — turn it off
 *
 * Admin only. The key is the credential in the public form and webhook URLs, so
 * whoever can read it can file tickets in this project.
 */

const notFound = () => NextResponse.json({ error: "Project not found" }, { status: 404 });

function describe(key: string | null) {
  if (!key) return { enabled: false as const };
  const base = appUrl();
  return { enabled: true as const, formUrl: `${base}/report/${key}`, webhookUrl: `${base}/api/intake/${key}` };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  const project = await prisma.project.findUnique({ where: { id }, select: { intakeKey: true } });
  if (!project) return notFound();
  return NextResponse.json(describe(project.intakeKey));
}

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  const key = randomBytes(24).toString("base64url");
  try {
    await prisma.project.update({ where: { id }, data: { intakeKey: key } });
  } catch {
    return notFound();
  }
  return NextResponse.json(describe(key));
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  try {
    await prisma.project.update({ where: { id }, data: { intakeKey: null } });
  } catch {
    return notFound();
  }
  return NextResponse.json(describe(null));
}
