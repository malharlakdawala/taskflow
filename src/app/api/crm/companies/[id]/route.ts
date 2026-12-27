import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hasDocuments } from "@/lib/hub";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { accessibleProjectsFilter, accessibleTasksFilter } from "@/lib/project-access";
import { PROJECT_SUMMARY, serializeProjectSummary } from "@/lib/projects";
import { updateCompanySchema } from "@/lib/crm/validation";
import { normalizeDomain } from "@/lib/crm/identity";
import {
  COMPANY_SELECT,
  DEAL_SELECT,
  FOLLOW_UP_SELECT,
  PERSON_SELECT,
  serializeCompany,
  serializeDeal,
} from "@/lib/crm/records";
import { crmErrorResponse, notFound, projectVisibility } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

const DUPLICATE = "A company with that domain already exists";

export async function GET(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  // Projects and tasks are filtered to what this member may open: the company
  // is workspace-wide, the delivery work under it is not.
  const [company, people, deals, projects, tasks, canSeeProject] = await Promise.all([
    prisma.company.findUnique({ where: { id }, select: COMPANY_SELECT }),
    prisma.person.findMany({ where: { companyId: id }, select: PERSON_SELECT, orderBy: { name: "asc" } }),
    prisma.deal.findMany({ where: { companyId: id }, select: DEAL_SELECT, orderBy: { createdAt: "desc" } }),
    prisma.project.findMany({
      where: { companyId: id, ...accessibleProjectsFilter(guard.user) },
      select: PROJECT_SUMMARY,
      orderBy: { name: "asc" },
    }),
    prisma.task.findMany({
      where: { companyId: id, status: { not: "DONE" }, ...accessibleTasksFilter(guard.user) },
      select: FOLLOW_UP_SELECT,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      take: 50,
    }),
    projectVisibility(guard.user),
  ]);
  if (!company) return notFound("Company");

  return NextResponse.json({
    ...serializeCompany(company),
    people,
    deals: deals.map((deal) => serializeDeal(deal, canSeeProject)),
    projects: projects.map(serializeProjectSummary),
    tasks,
  });
}

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updateCompanySchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { domain, website, description, ...rest } = parsed.data;

  try {
    const company = await prisma.company.update({
      where: { id },
      data: {
        ...rest,
        ...(domain === undefined ? {} : { domain: normalizeDomain(domain) }),
        ...(website === undefined ? {} : { website: website || null }),
        ...(description === undefined ? {} : { description: description || null }),
      },
      select: COMPANY_SELECT,
    });
    return NextResponse.json(serializeCompany(company));
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}

/**
 * Removes the company and its timeline. Its people, deals, projects and tasks
 * stay, with the company cleared — deleting a client record must never delete
 * delivered work.
 */
export async function DELETE(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  // Its docs and files would go with it, so they have to be dealt with first.
  if (await hasDocuments({ companyId: id })) {
    return NextResponse.json(
      { error: "This company still has docs or files. Delete them first." },
      { status: 409 }
    );
  }

  try {
    await prisma.company.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
