import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { updatePipelineSchema } from "@/lib/crm/validation";
import { PIPELINE_SELECT } from "@/lib/crm/records";
import { conflict, crmErrorResponse } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

const DUPLICATE = "A pipeline with that name already exists";

export async function PATCH(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updatePipelineSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });

  try {
    const pipeline = await prisma.pipeline.update({
      where: { id },
      data: { name: parsed.data.name },
      select: PIPELINE_SELECT,
    });
    return NextResponse.json(pipeline);
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}

/**
 * Only an empty pipeline can go. Deleting one with deals in it would delete
 * the deals (they cascade), and losing a sales history to a stray click is not
 * something a confirm dialog makes acceptable.
 */
export async function DELETE(_request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const [deals, pipelines] = await Promise.all([
    prisma.deal.count({ where: { pipelineId: id } }),
    prisma.pipeline.count(),
  ]);
  if (deals > 0) return conflict("Move or delete this pipeline's deals first");
  if (pipelines <= 1) return conflict("The last pipeline can't be deleted");

  try {
    await prisma.pipeline.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
