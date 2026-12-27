import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { createDealSchema } from "@/lib/crm/validation";
import { DEAL_SELECT, createDeal, serializeDeal } from "@/lib/crm/records";
import { crmErrorResponse, projectVisibility, searchTerm } from "@/lib/crm/http";

export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const params = new URL(request.url).searchParams;
  const pipelineId = params.get("pipelineId");
  const companyId = params.get("companyId");
  const q = searchTerm(request);

  const [deals, canSeeProject] = await Promise.all([
    prisma.deal.findMany({
      where: {
        ...(pipelineId ? { pipelineId } : {}),
        ...(companyId ? { companyId } : {}),
        ...(q ? { OR: [{ title: { contains: q } }, { company: { name: { contains: q } } }] } : {}),
      },
      select: DEAL_SELECT,
      orderBy: [{ order: "asc" }, { createdAt: "desc" }],
    }),
    projectVisibility(guard.user),
  ]);
  return NextResponse.json(deals.map((deal) => serializeDeal(deal, canSeeProject)));
}

export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createDealSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { expectedCloseDate, nextStepAt, ...rest } = parsed.data;

  try {
    const deal = await createDeal(
      {
        ...rest,
        expectedCloseDate: expectedCloseDate ? new Date(expectedCloseDate) : null,
        nextStepAt: nextStepAt ? new Date(nextStepAt) : null,
      },
      guard.user.id
    );
    return NextResponse.json(serializeDeal(deal), { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "That deal already exists");
  }
}
