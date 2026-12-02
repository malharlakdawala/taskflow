import { NextResponse, after } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { atomicBatch, chunked, isForeignKeyError, placeholders, type D1Statement } from "@/lib/d1-batch";
import { requireMember } from "@/lib/auth";
import { bulkUpdateSchema, bulkDeleteSchema, formatZodError } from "@/lib/validation";
import { getProjectRole, requireTaskProjectRole } from "@/lib/project-access";
import { attachmentKeysForTasks, deleteFiles } from "@/lib/storage";
import type { AppUser } from "@/lib/auth";
import {
  describeTaskValues,
  notifyTasksAssigned,
  notifyTasksUpdated,
  summarizeTaskChanges,
  type TaskSnapshot,
} from "@/lib/notifications/dispatch";

/**
 * A bulk selection is chosen from an already-filtered list, so this only ever
 * fires for a client working from a stale or tampered selection — but it's
 * still checked, all-or-nothing, rather than silently applying to the subset
 * that's allowed. Admin bypasses entirely, as everywhere else.
 */
async function forbiddenProject(
  user: AppUser,
  projectIds: Array<string | null>
): Promise<NextResponse | null> {
  if (user.role === "ADMIN") return null;
  const distinct = [...new Set(projectIds)].filter((id): id is string => id !== null);
  for (const projectId of distinct) {
    const role = await getProjectRole(user.id, projectId);
    if (role !== "EDITOR") {
      return NextResponse.json(
        { error: "You don't have edit access to one or more of these tasks" },
        { status: 403 }
      );
    }
  }
  return null;
}

/**
 * Applies one change to many tasks in a single request. The list view's bulk
 * bar would otherwise fire N requests, each paying the full round-trip to a
 * distant database.
 */
export async function PATCH(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = bulkUpdateSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const { ids, status, priority, assigneeId, dueDate, projectId } = parsed.data;

  const data: Prisma.TaskUncheckedUpdateManyInput = {};
  if (status !== undefined) data.status = status;
  if (priority !== undefined) data.priority = priority;
  if (assigneeId !== undefined) data.assigneeId = assigneeId;
  if (dueDate !== undefined) data.dueDate = dueDate ? new Date(dueDate) : null;
  // Refiling in bulk is the point of this route for projects: selecting a
  // pile of unfiled tasks and giving them a home is a one-request operation.
  // Null moves them back to unfiled. A refile notifies nobody, deliberately —
  // summarizeTaskChanges ignores it, so nothing lands in anyone's inbox.
  if (projectId !== undefined) data.projectId = projectId;

  // What the rows looked like before, read once and reused for both the
  // "who is this newly on?" question, the change summary, and the access
  // check below. Only the columns this request writes are read (plus
  // projectId, always), so the pre-read stays proportional.
  const beforeSelect: Prisma.TaskSelect = { id: true, projectId: true };
  if (assigneeId !== undefined) beforeSelect.assigneeId = true;
  if (status !== undefined) beforeSelect.status = true;
  if (priority !== undefined) beforeSelect.priority = true;
  if (dueDate !== undefined) beforeSelect.dueDate = true;
  // Only needed to enforce the subtask-project invariant below, so only read
  // when a refile is actually part of this request.
  if (projectId !== undefined) beforeSelect.parentId = true;

  const before = (await prisma.task.findMany({
    where: { id: { in: ids } },
    select: beforeSelect,
  })) as Array<
    TaskSnapshot & {
      id: string;
      assigneeId?: string | null;
      projectId: string | null;
      parentId?: string | null;
    }
  >;

  const accessRejection = await forbiddenProject(
    guard.user,
    before.map((task) => task.projectId)
  );
  if (accessRejection) return accessRejection;
  if (projectId !== undefined) {
    const destinationRejection = await requireTaskProjectRole(guard.user, projectId, "EDITOR");
    if (destinationRejection) return destinationRejection;

    // A subtask is filed wherever its parent is — never separately. The list
    // view never selects one (subtasks aren't listed there), so this only
    // fires against a stale or tampered payload, same threat model as
    // forbiddenProject() above.
    if (before.some((task) => task.parentId)) {
      return NextResponse.json(
        { error: "Subtasks can't be refiled independently of their parent" },
        { status: 400 }
      );
    }
  }

  // Which rows are genuinely changing hands. Comparing in JS rather than with
  // a `not` filter because SQL's NULL <> x is NULL, so an unassigned task
  // would be missed by the query.
  // Held in its own const so the narrowing survives into the after() closure.
  const nextAssigneeId = assigneeId ?? null;
  const newlyAssigned =
    nextAssigneeId === null
      ? []
      : before
          .filter((task) => task.assigneeId !== nextAssigneeId)
          .map((task) => task.id);

  // A phase belongs to one project, so rows that are changing project lose
  // theirs. Rows already in the destination keep it.
  const changingProject =
    projectId === undefined
      ? []
      : before.filter((task) => task.projectId !== projectId).map((task) => task.id);

  // The field update and the phase clearing commit together or not at all
  // (src/lib/d1-batch.ts). Column names come only from the validated fields
  // above, never from the request.
  const now = new Date();
  const columns = Object.keys(data) as (keyof typeof data)[];
  const setClause = [...columns.map((column) => `"${column}" = ?`), `"updatedAt" = ?`].join(", ");
  const setValues = [...columns.map((column) => data[column]), now];
  const statements: D1Statement[] = [
    ...chunked(ids).map((chunk) => ({
      sql: `UPDATE "Task" SET ${setClause} WHERE "id" IN (${placeholders(chunk.length)})`,
      params: [...setValues, ...chunk],
    })),
    ...chunked(changingProject).map((chunk) => ({
      sql: `UPDATE "Task" SET "phaseId" = NULL WHERE "id" IN (${placeholders(chunk.length)})`,
      params: chunk,
    })),
  ];
  const updateStatementCount = chunked(ids).length;

  let updatedCount: number;
  try {
    const changes = await atomicBatch(statements);
    updatedCount = changes.slice(0, updateStatementCount).reduce((sum, n) => sum + n, 0);
  } catch (error) {
    if (isForeignKeyError(error)) {
      return NextResponse.json({ error: "Project not found" }, { status: 400 });
    }
    throw error;
  }

  // Every selected row ends up with the same values, so one summary describes
  // the whole operation. The per-row diff is only used to drop tasks that were
  // already in that state — reselecting fifty Done tasks and setting them Done
  // should notify nobody.
  const nextValues: TaskSnapshot = {
    ...(status !== undefined && { status }),
    ...(priority !== undefined && { priority }),
    ...(dueDate !== undefined && { dueDate: dueDate ? new Date(dueDate) : null }),
  };
  const changedIds = before
    .filter((task) => summarizeTaskChanges(task, nextValues).length > 0)
    .map((task) => task.id);
  const changes = describeTaskValues(nextValues);

  if (newlyAssigned.length > 0) {
    // One digest, not one email per task — a fifty-task reassignment should
    // not fill someone's inbox.
    after(() =>
      notifyTasksAssigned({
        taskIds: newlyAssigned,
        assigneeId: nextAssigneeId,
        actorId: guard.user.id,
      })
    );
  }

  if (changedIds.length > 0) {
    after(() =>
      notifyTasksUpdated({
        taskIds: changedIds,
        changes,
        actorId: guard.user.id,
      })
    );
  }

  return NextResponse.json({ success: true, updated: updatedCount });
}

export async function DELETE(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = bulkDeleteSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  const targets = await prisma.task.findMany({
    where: { id: { in: parsed.data.ids } },
    select: { projectId: true },
  });
  const accessRejection = await forbiddenProject(
    guard.user,
    targets.map((task) => task.projectId)
  );
  if (accessRejection) return accessRejection;

  const fileKeys = await attachmentKeysForTasks(parsed.data.ids);
  const result = await prisma.task.deleteMany({
    where: { id: { in: parsed.data.ids } },
  });
  await deleteFiles(fileKeys);

  return NextResponse.json({ success: true, deleted: result.count });
}
