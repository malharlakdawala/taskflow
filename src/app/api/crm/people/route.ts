import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { createPersonSchema } from "@/lib/crm/validation";
import { companyDomainFromEmail, normalizeEmail } from "@/lib/crm/identity";
import { PERSON_SELECT, upsertCompany } from "@/lib/crm/records";
import { crmErrorResponse, searchTerm } from "@/lib/crm/http";

const DUPLICATE = "A person with that email already exists";

export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const q = searchTerm(request);
  const companyId = new URL(request.url).searchParams.get("companyId");
  const people = await prisma.person.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q } },
              { email: { contains: q } },
              { company: { name: { contains: q } } },
            ],
          }
        : {}),
    },
    select: PERSON_SELECT,
    orderBy: { name: "asc" },
  });
  return NextResponse.json(people);
}

export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createPersonSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { name, phone, title, linkedinUrl } = parsed.data;
  const email = normalizeEmail(parsed.data.email);

  try {
    // No company chosen: a work address says which one, so file them there
    // (creating it if this is the first person we have met from that domain).
    let companyId = parsed.data.companyId ?? null;
    if (parsed.data.companyId === undefined) {
      const domain = companyDomainFromEmail(email);
      if (domain) companyId = (await upsertCompany({ domain })).id;
    }

    const person = await prisma.person.create({
      data: {
        name,
        email,
        phone: phone || null,
        title: title || null,
        linkedinUrl: linkedinUrl || null,
        companyId,
      },
      select: PERSON_SELECT,
    });
    return NextResponse.json(person, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
