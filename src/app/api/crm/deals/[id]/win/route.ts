import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { requireProjectRole } from "@/lib/project-access";
import { winDealSchema } from "@/lib/crm/validation";
import { DEAL_SELECT, moveDeal, serializeDeal } from "@/lib/crm/records";
import { recordActivityQuietly } from "@/lib/crm/activity";
import { conflict, crmErrorResponse, notFound } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

/**
 * Marks a deal won and, if asked, turns it into delivery work: a new project
 * (the caller becomes its first editor, the deal's company its client) or an
 * existing one. The deal keeps a link to the project either way.
 *
 * Safe to call on a deal that is already in a Won stage — dragging a card to
 * Won and then answering "create a project?" is two requests.
 */
export async function POST(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = winDealSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const choice = parsed.data.project;

  const deal = await prisma.deal.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      companyId: true,
      projectId: true,
      pipelineId: true,
      stage: { select: { kind: true } },
    },
  });
  if (!deal) return notFound("Deal");

  if (choice.mode !== "none" && deal.projectId) {
    return conflict("This deal is already linked to a project");
  }
  if (choice.mode === "existing") {
    const rejection = await requireProjectRole(guard.user, choice.projectId, "EDITOR");
    if (rejection) return rejection;
  }

  try {
    if (deal.stage.kind !== "WON") {
      const wonStage = await prisma.pipelineStage.findFirst({
        where: { pipelineId: deal.pipelineId, kind: "WON" },
        orderBy: { order: "asc" },
        select: { id: true },
      });
      if (!wonStage) return conflict("This pipeline has no Won stage. Add one first.");
      await moveDeal(id, wonStage.id, guard.user.id);
    }

    let projectId: string | null = null;
    let projectName: string | null = null;
    if (choice.mode === "new") {
      const project = await prisma.project.create({
        data: {
          name: choice.name,
          color: choice.color ?? null,
          description: `Won from the deal "${deal.title}".`,
          companyId: deal.companyId,
          createdById: guard.user.id,
          members: { create: { userId: guard.user.id, role: "EDITOR" } },
        },
        select: { id: true, name: true },
      });
      projectId = project.id;
      projectName = project.name;
    } else if (choice.mode === "existing") {
      const project = await prisma.project.findUnique({
        where: { id: choice.projectId },
        select: { id: true, name: true, companyId: true },
      });
      if (!project) return notFound("Project");
      // An internal project that turns out to be for this client gets the
      // client; one that already has a client keeps it.
      if (!project.companyId && deal.companyId) {
        await prisma.project.update({ where: { id: project.id }, data: { companyId: deal.companyId } });
      }
      projectId = project.id;
      projectName = project.name;
    }

    if (projectId) {
      await prisma.deal.update({ where: { id }, data: { projectId } });
      await recordActivityQuietly({
        type: "DEAL_WON",
        title:
          choice.mode === "new"
            ? `Project created from deal: ${projectName}`
            : `Deal linked to project: ${projectName}`,
        actorId: guard.user.id,
        dealId: id,
        companyId: deal.companyId,
        projectId,
      });
    }

    const updated = await prisma.deal.findUnique({ where: { id }, select: DEAL_SELECT });
    if (!updated) return notFound("Deal");
    return NextResponse.json(serializeDeal(updated));
  } catch (error) {
    return crmErrorResponse(error, "A project with that name already exists");
  }
}
