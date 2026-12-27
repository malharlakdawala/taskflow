import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { requireProjectRole } from "@/lib/project-access";
import { createActivitySchema } from "@/lib/crm/validation";
import { listActivities, recordActivity, serializeActivity } from "@/lib/crm/activity";
import { badRequest, crmErrorResponse } from "@/lib/crm/http";

/** One record's timeline: `?companyId=`, `?personId=`, `?dealId=` or `?projectId=`. */
export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const params = new URL(request.url).searchParams;
  const filter = {
    companyId: params.get("companyId") ?? undefined,
    personId: params.get("personId") ?? undefined,
    dealId: params.get("dealId") ?? undefined,
    projectId: params.get("projectId") ?? undefined,
  };
  // Never the whole workspace's history in one call: a timeline belongs to a record.
  if (!filter.companyId && !filter.personId && !filter.dealId && !filter.projectId) {
    return badRequest("Say which record's timeline you want");
  }
  if (filter.projectId) {
    const rejection = await requireProjectRole(guard.user, filter.projectId, "VIEWER");
    if (rejection) return rejection;
  }

  const before = params.get("before");
  const beforeDate = before ? new Date(before) : undefined;
  const limit = Number(params.get("limit")) || undefined;

  return NextResponse.json(
    await listActivities(guard.user, {
      ...filter,
      before: beforeDate && !Number.isNaN(beforeDate.getTime()) ? beforeDate : undefined,
      limit,
    })
  );
}

/** Logs a note, call, meeting, email or message by hand. */
export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createActivitySchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { occurredAt, projectId, ...rest } = parsed.data;

  if (projectId) {
    const rejection = await requireProjectRole(guard.user, projectId, "EDITOR");
    if (rejection) return rejection;
  }

  try {
    const { activity } = await recordActivity({
      ...rest,
      projectId,
      occurredAt: occurredAt ? new Date(occurredAt) : undefined,
      actorId: guard.user.id,
    });
    return NextResponse.json(serializeActivity(activity), { status: 201 });
  } catch (error) {
    return crmErrorResponse(error, "That activity was already logged");
  }
}
