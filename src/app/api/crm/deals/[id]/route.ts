import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { accessibleTasksFilter } from "@/lib/project-access";
import { updateDealSchema } from "@/lib/crm/validation";
import { DEAL_SELECT, FOLLOW_UP_SELECT, moveDeal, serializeDeal } from "@/lib/crm/records";
import { crmErrorResponse, notFound, projectVisibility } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const [deal, tasks, canSeeProject] = await Promise.all([
    prisma.deal.findUnique({ where: { id }, select: DEAL_SELECT }),
    prisma.task.findMany({
      where: { dealId: id, ...accessibleTasksFilter(guard.user) },
      select: FOLLOW_UP_SELECT,
      // Open follow-ups first; finished ones stay as the record of what was done.
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      take: 100,
    }),
    projectVisibility(guard.user),
  ]);
  if (!deal) return notFound("Deal");

  return NextResponse.json({ ...serializeDeal(deal, canSeeProject), tasks });
}

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updateDealSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { stageId, order, lostReason, personIds, expectedCloseDate, nextStepAt, currency, description, ...fields } = parsed.data;

  try {
    const canSeeProject = await projectVisibility(guard.user);

    // A stage change goes through moveDeal so closing, reopening and the
    // timeline row all happen in one place. A bare `order` is a reorder
    // within the column and writes no history.
    if (stageId !== undefined) {
      const moved = await moveDeal(id, stageId, guard.user.id, { order, lostReason });
      if (!moved) return notFound("Deal");
    }

    const data = {
      ...fields,
      ...(stageId === undefined && order !== undefined ? { order } : {}),
      ...(stageId === undefined && lostReason !== undefined ? { lostReason: lostReason || null } : {}),
      ...(currency === undefined ? {} : { currency: currency.toUpperCase() }),
      ...(description === undefined ? {} : { description: description || null }),
      ...(expectedCloseDate === undefined
        ? {}
        : { expectedCloseDate: expectedCloseDate ? new Date(expectedCloseDate) : null }),
      ...(nextStepAt === undefined ? {} : { nextStepAt: nextStepAt ? new Date(nextStepAt) : null }),
      ...(personIds === undefined
        ? {}
        : {
            people: {
              deleteMany: {},
              create: [...new Set(personIds)].map((personId) => ({ personId })),
            },
          }),
    };

    const deal =
      Object.keys(data).length > 0
        ? await prisma.deal.update({ where: { id }, data, select: DEAL_SELECT })
        : await prisma.deal.findUnique({ where: { id }, select: DEAL_SELECT });
    if (!deal) return notFound("Deal");
    return NextResponse.json(serializeDeal(deal, canSeeProject));
  } catch (error) {
    return crmErrorResponse(error, "That deal already exists");
  }
}

/** Deletes the deal and its timeline. Follow-up tasks and any project it became stay. */
export async function DELETE(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  try {
    await prisma.deal.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return crmErrorResponse(error, "That deal already exists");
  }
}
