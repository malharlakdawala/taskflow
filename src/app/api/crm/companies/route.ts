import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { createCompanySchema } from "@/lib/crm/validation";
import { normalizeDomain } from "@/lib/crm/identity";
import { COMPANY_SELECT, serializeCompany } from "@/lib/crm/records";
import { crmErrorResponse, searchTerm } from "@/lib/crm/http";

const DUPLICATE = "A company with that domain already exists";

export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const q = searchTerm(request);
  const companies = await prisma.company.findMany({
    where: q ? { OR: [{ name: { contains: q } }, { domain: { contains: q } }] } : {},
    select: COMPANY_SELECT,
    orderBy: { name: "asc" },
  });
  return NextResponse.json(companies.map(serializeCompany));
}

export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createCompanySchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { name, domain, website, description, ownerId } = parsed.data;

  try {
    const company = await prisma.company.create({
      data: {
        name,
        // Typing only a website is enough to make the company findable by domain.
        domain: normalizeDomain(domain) ?? normalizeDomain(website),
        website: website || null,
        description: description || null,
        ownerId: ownerId === undefined ? guard.user.id : ownerId,
      },
      select: COMPANY_SELECT,
    });
    return NextResponse.json(serializeCompany(company), { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
