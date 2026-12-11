import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { serializeForm, FORM_SELECT } from "@/lib/intake/forms";

const notFound = () => NextResponse.json({ error: "Form not found" }, { status: 404 });

const patchSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  /** Replaces the form's areas: which projects it offers, and how each is labelled. */
  areas: z
    .array(z.object({ projectId: z.uuid(), label: z.string().trim().max(60).optional() }))
    .max(30)
    .optional(),
  /** Issue a new key; the old link stops working. */
  rotate: z.boolean().optional(),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { title, areas, rotate } = parsed.data;

  const existing = await prisma.intakeForm.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return notFound();

  if (title !== undefined || rotate) {
    await prisma.intakeForm.update({
      where: { id },
      data: { ...(title !== undefined && { title }), ...(rotate && { key: randomBytes(24).toString("base64url") }) },
    });
  }

  if (areas) {
    const wanted = new Map(areas.map((area) => [area.projectId, area.label?.trim() || null]));
    // A project is in at most one form: drop this form's old areas first,
    // then claim the chosen ones (which also takes them from another form).
    await prisma.project.updateMany({
      where: { intakeFormId: id, id: { notIn: [...wanted.keys()] } },
      data: { intakeFormId: null, intakeLabel: null },
    });
    for (const [projectId, label] of wanted) {
      await prisma.project.updateMany({
        where: { id: projectId, archived: false },
        data: { intakeFormId: id, intakeLabel: label },
      });
    }
  }

  const form = await prisma.intakeForm.findUnique({ where: { id }, select: FORM_SELECT });
  return NextResponse.json(serializeForm(form!));
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return notFound();

  try {
    // The projects keep existing; their link to the form is cleared (ON DELETE SET NULL).
    await prisma.intakeForm.delete({ where: { id } });
  } catch {
    return notFound();
  }
  return NextResponse.json({ success: true });
}
