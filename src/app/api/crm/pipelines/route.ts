import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { createPipelineSchema } from "@/lib/crm/validation";
import { PIPELINE_SELECT } from "@/lib/crm/records";
import { crmErrorResponse } from "@/lib/crm/http";

const DUPLICATE = "A pipeline with that name already exists";

export async function GET() {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const pipelines = await prisma.pipeline.findMany({
    select: PIPELINE_SELECT,
    orderBy: [{ order: "asc" }, { createdAt: "asc" }],
  });
  return NextResponse.json(pipelines);
}

/** A new pipeline starts with the three stages it cannot work without. */
export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createPipelineSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });

  const last = await prisma.pipeline.findFirst({ orderBy: { order: "desc" }, select: { order: true } });
  try {
    const pipeline = await prisma.pipeline.create({
      data: {
        name: parsed.data.name,
        order: (last?.order ?? 0) + 1000,
        stages: {
          create: [
            { name: "New", order: 1000, kind: "OPEN" },
            { name: "Won", order: 2000, kind: "WON" },
            { name: "Lost", order: 3000, kind: "LOST" },
          ],
        },
      },
      select: PIPELINE_SELECT,
    });
    return NextResponse.json(pipeline, { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, DUPLICATE);
  }
}
