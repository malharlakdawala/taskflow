import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { createStageSchema } from "@/lib/crm/validation";
import { PIPELINE_SELECT } from "@/lib/crm/records";
import { notFound } from "@/lib/crm/http";

type Context = { params: Promise<{ id: string }> };

/**
 * Adds a stage and returns the whole pipeline, since the caller redraws every
 * column. An OPEN stage goes after the last open one — before Won and Lost,
 * which is where someone adding "Contract sent" expects it.
 */
export async function POST(request: Request, { params }: Context) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = createStageSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const kind = parsed.data.kind ?? "OPEN";

  const stages = await prisma.pipelineStage.findMany({
    where: { pipelineId: id },
    orderBy: { order: "asc" },
    select: { order: true, kind: true },
  });
  if (stages.length === 0 && !(await prisma.pipeline.findUnique({ where: { id }, select: { id: true } }))) {
    return notFound("Pipeline");
  }

  const lastOpen = stages.filter((stage) => stage.kind === "OPEN").at(-1);
  const firstClosed = stages.find((stage) => stage.kind !== "OPEN");
  const last = stages.at(-1);
  const order =
    kind === "OPEN" && firstClosed
      ? ((lastOpen?.order ?? firstClosed.order - 2000) + firstClosed.order) / 2
      : (last?.order ?? 0) + 1000;

  await prisma.pipelineStage.create({ data: { pipelineId: id, name: parsed.data.name, kind, order } });
  const pipeline = await prisma.pipeline.findUnique({ where: { id }, select: PIPELINE_SELECT });
  return NextResponse.json(pipeline, { status: 201 });
}
