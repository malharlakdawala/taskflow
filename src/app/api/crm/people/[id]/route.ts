import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { accessibleTasksFilter } from "@/lib/project-access";
import { updatePersonSchema } from "@/lib/crm/validation";
import { normalizeEmail } from "@/lib/crm/identity";
import { DEAL_SELECT, FOLLOW_UP_SELECT, PERSON_SELECT, serializeDeal } from "@/lib/crm/records";
import { crmErrorResponse, notFound, projectVisibility } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

const DUPLICATE = "A person with that email already exists";

export async function GET(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const person = await prisma.person.findUnique({ where: { id }, select: PERSON_SELECT });
  if (!person) return notFound("Person");

  const [deals, tickets, canSeeProject] = await Promise.all([
    prisma.deal.findMany({
      where: { people: { some: { personId: id } } },
      select: DEAL_SELECT,
      orderBy: { createdAt: "desc" },
    }),
    // Tickets raised through the report form or the client portal carry the
    // reporter's address; that is the link to this contact, so no column
    // duplicates it. Still gated by project access, like any task.
    person.email
      ? prisma.task.findMany({
          where: { reporterEmail: person.email, ...accessibleTasksFilter(guard.user) },
          select: FOLLOW_UP_SELECT,
          orderBy: { createdAt: "desc" },
          take: 50,
        })
      : [],
    projectVisibility(guard.user),
  ]);

  return NextResponse.json({
    ...person,
    deals: deals.map((deal) => serializeDeal(deal, canSeeProject)),
    tickets,
  });
}

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updatePersonSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { email, phone, title, linkedinUrl, ...rest } = parsed.data;

  try {
    const person = await prisma.person.update({
      where: { id },
      data: {
        ...rest,
        ...(email === undefined ? {} : { email: normalizeEmail(email) }),
        ...(phone === undefined ? {} : { phone: phone || null }),
        ...(title === undefined ? {} : { title: title || null }),
        ...(linkedinUrl === undefined ? {} : { linkedinUrl: linkedinUrl || null }),
      },
      select: PERSON_SELECT,
    });
    return NextResponse.json(person);
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  try {
    await prisma.person.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
