import { NextResponse, after } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { likeTerm } from "@/lib/d1-batch";
import { requireMember } from "@/lib/auth";
import { sanitizeOrNull } from "@/lib/sanitize";
import { TASK_PRIORITIES, TASK_STATUSES, createTaskSchema, formatZodError } from "@/lib/validation";
import { notifyTaskAssigned } from "@/lib/notifications/dispatch";
import { checkParent } from "@/lib/tasks-parent";
import { phaseBelongsTo } from "@/lib/phase-access";
import { accessibleTasksFilter, requireTaskProjectRole } from "@/lib/project-access";
import {
  TASK_LIST_SELECT,
  TASK_DETAIL_INCLUDE,
  serializeTaskRow,
  serializeTask,
} from "@/lib/tasks";

const unknownProject = () =>
  NextResponse.json({ error: "Project, deal or company not found" }, { status: 400 });

const NONE = "none";

/**
 * Optional filters, named as the list page names them in its own URL:
 * `status`, `priority`, `project`, `phase`, `assignee` (an id, or "none" for
 * unfiled / unphased / unassigned), `due=overdue`, `q`, plus `deal` and
 * `company` for CRM follow-ups. `limit` and `offset` page the result, and the
 * full count comes back in `X-Total-Count`.
 *
 * With no parameters this returns every task the member can see, exactly as
 * before, so the existing screens keep working while they move to
 * server-side filtering one at a time.
 */
function taskFilters(params: URLSearchParams): Prisma.TaskWhereInput | NextResponse {
  const where: Prisma.TaskWhereInput = {};
  const idOrNone = (value: string) => (value === NONE ? null : value);

  const status = params.get("status");
  if (status) {
    const statuses = status.split(",").filter((s): s is (typeof TASK_STATUSES)[number] =>
      (TASK_STATUSES as readonly string[]).includes(s)
    );
    if (statuses.length === 0) return NextResponse.json({ error: "Unknown status" }, { status: 400 });
    where.status = { in: statuses };
  }
  const priority = params.get("priority");
  if (priority) {
    const priorities = priority.split(",").filter((p): p is (typeof TASK_PRIORITIES)[number] =>
      (TASK_PRIORITIES as readonly string[]).includes(p)
    );
    if (priorities.length === 0) return NextResponse.json({ error: "Unknown priority" }, { status: 400 });
    where.priority = { in: priorities };
  }
  const project = params.get("project");
  if (project) where.projectId = idOrNone(project);
  const phase = params.get("phase");
  if (phase) where.phaseId = idOrNone(phase);
  const assignee = params.get("assignee");
  if (assignee) where.assigneeId = idOrNone(assignee);
  const deal = params.get("deal");
  if (deal) where.dealId = deal;
  const company = params.get("company");
  if (company) where.companyId = company;
  if (params.get("due") === "overdue") {
    where.dueDate = { lt: new Date() };
    where.status = where.status ?? { not: "DONE" };
  }
  const q = likeTerm(params.get("q"));
  if (q) where.title = { contains: q };
  return where;
}

export async function GET(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const params = new URL(request.url).searchParams;
  const filters = taskFilters(params);
  if (filters instanceof NextResponse) return filters;

  const where: Prisma.TaskWhereInput = {
    AND: [
      filters,
      // A task filed in a project this member isn't on doesn't exist as far
      // as the board, list or calendar are concerned.
      accessibleTasksFilter(guard.user),
    ],
    // Subtasks live on their parent's detail page, not here — otherwise
    // every board, list and calendar count would double up on them.
    parentId: null,
  };

  const limitParam = Number(params.get("limit"));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 500) : undefined;
  const offset = Math.max(0, Math.trunc(Number(params.get("offset")) || 0));

  const [tasks, total] = await Promise.all([
    prisma.task.findMany({
      where,
      select: TASK_LIST_SELECT,
      orderBy: [{ order: "asc" }, { createdAt: "desc" }],
      ...(limit ? { take: limit, skip: offset } : {}),
    }),
    // Only counted when paging: an unpaged response is its own total.
    limit ? prisma.task.count({ where }) : null,
  ]);

  return NextResponse.json(tasks.map(serializeTaskRow), {
    headers: total === null ? undefined : { "X-Total-Count": String(total) },
  });
}

export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = createTaskSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const { title, description, status, priority, startDate, dueDate, assigneeId, projectId, phaseId, parentId, dealId } =
    parsed.data;
  // A follow-up on a deal is also a follow-up with that deal's company, so it
  // shows on both pages without the caller having to say so twice.
  let companyId = parsed.data.companyId ?? null;
  if (dealId && !companyId) {
    const deal = await prisma.deal.findUnique({ where: { id: dealId }, select: { companyId: true } });
    if (!deal) return NextResponse.json({ error: "Deal not found" }, { status: 400 });
    companyId = deal.companyId;
  }
  const resolvedStatus = status ?? "TODO";

  // A subtask is filed wherever its parent is — never separately — so this
  // overrides any projectId the caller sent alongside parentId.
  let resolvedProjectId = projectId ?? null;
  if (parentId) {
    const parentCheck = await checkParent(parentId);
    if (!parentCheck.ok) return parentCheck.response;
    resolvedProjectId = parentCheck.parentProjectId;
  }

  const accessRejection = await requireTaskProjectRole(
    guard.user,
    resolvedProjectId,
    "EDITOR"
  );
  if (accessRejection) return accessRejection;

  if (phaseId && !(await phaseBelongsTo(phaseId, resolvedProjectId))) {
    return NextResponse.json(
      { error: "That phase isn't part of the task's project" },
      { status: 400 }
    );
  }

  const last = await prisma.task.findFirst({
    where: { status: resolvedStatus },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  let task;
  try {
    task = await prisma.task.create({
      data: {
        title,
        description: sanitizeOrNull(description) ?? undefined,
        status: resolvedStatus,
        priority: priority ?? "NONE",
        startDate: startDate ? new Date(startDate) : undefined,
        dueDate: dueDate ? new Date(dueDate) : undefined,
        order: (last?.order ?? 0) + 1000,
        // Null is the default: a task filed nowhere is unfiled, not invalid.
        projectId: resolvedProjectId,
        phaseId: phaseId ?? null,
        assigneeId: assigneeId ?? guard.user.id,
        createdById: guard.user.id,
        parentId: parentId ?? null,
        dealId: dealId ?? null,
        companyId,
      },
      include: TASK_DETAIL_INCLUDE,
    });
  } catch (error) {
    // A well-formed uuid for a project that does not exist is a client mistake,
    // not a server fault — and an MCP client working from a stale list is the
    // likeliest source of one.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      return unknownProject();
    }
    throw error;
  }

  // A task created straight onto someone else's plate is an assignment; one
  // that defaults to the creator is not, and notifyTaskAssigned skips it.
  after(() =>
    notifyTaskAssigned({
      taskId: task.id,
      assigneeId: task.assigneeId,
      previousAssigneeId: null,
      actorId: guard.user.id,
    })
  );

  return NextResponse.json(serializeTask(task), { status: 201 });
}
