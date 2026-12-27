import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { serializeForm, FORM_SELECT } from "@/lib/intake/forms";

/**
 * Public report forms. Admin only.
 *
 *   GET  — every form with its areas (and each area's coding-agent setup), the projects
 *          not yet in one, and the agent accounts and people those settings can name
 *   POST — create a form (it starts with no areas, so it is not yet reachable)
 */
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const [forms, free, agents, people] = await Promise.all([
    prisma.intakeForm.findMany({ select: FORM_SELECT, orderBy: { createdAt: "asc" } }),
    prisma.project.findMany({
      where: { archived: false, intakeFormId: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    // The accounts an area's agent can be, and the people a handed-over ticket can go to.
    prisma.user.findMany({ where: { kind: "AGENT", status: "ACTIVE" }, select: { email: true, name: true }, orderBy: { email: "asc" } }),
    prisma.user.findMany({ where: { kind: "HUMAN", status: "ACTIVE" }, select: { email: true, name: true }, orderBy: { email: "asc" } }),
  ]);
  return NextResponse.json({ forms: forms.map(serializeForm), availableProjects: free, agents, people });
}

const createSchema = z.object({ title: z.string().trim().min(1, "Give the form a name").max(100) });

export async function POST(request: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });

  const form = await prisma.intakeForm.create({
    data: { title: parsed.data.title, key: randomBytes(24).toString("base64url") },
    select: FORM_SELECT,
  });
  return NextResponse.json(serializeForm(form), { status: 201 });
}
