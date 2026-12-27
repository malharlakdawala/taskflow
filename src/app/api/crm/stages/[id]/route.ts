import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { updateStageSchema } from "@/lib/crm/validation";
import { PIPELINE_SELECT } from "@/lib/crm/records";
import { badRequest, conflict, crmErrorResponse, notFound } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

/** Rename, reorder or re-classify a stage. Returns the whole pipeline. */
export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updateStageSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });

  try {
    const stage = await prisma.pipelineStage.update({
      where: { id },
      data: parsed.data,
      select: { pipelineId: true, kind: true },
    });
    // Deals already in the stage follow its new meaning: turning a stage into
    // "Won" closes them, turning it back reopens them.
    if (parsed.data.kind) {
      if (stage.kind === "OPEN") {
        await prisma.deal.updateMany({ where: { stageId: id }, data: { closedAt: null } });
      } else {
        await prisma.deal.updateMany({ where: { stageId: id, closedAt: null }, data: { closedAt: new Date() } });
      }
    }
    const pipeline = await prisma.pipeline.findUnique({
      where: { id: stage.pipelineId },
      select: PIPELINE_SELECT,
    });
    return NextResponse.json(pipeline);
  } catch (error) {
    return crmErrorResponse(error, "That stage already exists");
  }
}

/**
 * Deletes a stage. If it holds deals the caller says where they go
 * (`?moveTo=<stageId>`, same pipeline) — a deal is never deleted, or left
 * without a stage, as a side effect of tidying columns.
 */
export async function DELETE(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const stage = await prisma.pipelineStage.findUnique({
    where: { id },
    select: { pipelineId: true, _count: { select: { deals: true } } },
  });
  if (!stage) return notFound("Stage");

  const siblings = await prisma.pipelineStage.findMany({
    where: { pipelineId: stage.pipelineId, id: { not: id } },
    select: { id: true, kind: true },
  });
  if (siblings.length === 0) return conflict("A pipeline needs at least one stage");

  if (stage._count.deals > 0) {
    const moveTo = new URL(request.url).searchParams.get("moveTo");
    const target = siblings.find((sibling) => sibling.id === moveTo);
    if (!target) return badRequest("This stage has deals: choose a stage to move them to");
    await prisma.deal.updateMany({
      where: { stageId: id },
      data: { stageId: target.id, ...(target.kind === "OPEN" ? { closedAt: null } : {}) },
    });
    if (target.kind !== "OPEN") {
      await prisma.deal.updateMany({
        where: { stageId: target.id, closedAt: null },
        data: { closedAt: new Date() },
      });
    }
  }

  try {
    await prisma.pipelineStage.delete({ where: { id } });
  } catch (error) {
    return crmErrorResponse(error, "That stage still has deals");
  }
  const pipeline = await prisma.pipeline.findUnique({
    where: { id: stage.pipelineId },
    select: PIPELINE_SELECT,
  });
  return NextResponse.json(pipeline);
}
