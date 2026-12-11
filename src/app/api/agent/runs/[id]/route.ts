import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isWorkerRequest } from "@/lib/agent/secrets";
import { applyRunReport, runReportSchema } from "@/lib/agent/runs";
import { formatZodError } from "@/lib/validation";
import { reportError } from "@/lib/report-error";

/**
 * The agent worker's line back into TaskFlow.
 *
 *   GET   — the run as TaskFlow sees it (lets a restarted worker check
 *           whether a job it was holding has been cancelled meanwhile)
 *   PATCH — report progress or the outcome: { status, summary?, error?,
 *           branch?, prUrl?, costUsd? }
 *
 * No user session: the worker proves itself with AGENT_WORKER_SECRET. A report
 * can move a task and hand it to a person, so nothing else may call this.
 */

export const dynamic = "force-dynamic";

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isWorkerRequest(request)) return unauthorized();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  const run = await prisma.agentRun.findUnique({
    where: { id },
    select: {
      id: true,
      taskId: true,
      status: true,
      mode: true,
      queuedAt: true,
      startedAt: true,
      finishedAt: true,
    },
  });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  return NextResponse.json(run);
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isWorkerRequest(request)) return unauthorized();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body is not valid JSON" }, { status: 400 });
  }

  const parsed = runReportSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  }

  try {
    const result = await applyRunReport(id, parsed.data);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.code });
    }
    return NextResponse.json({ ok: true, status: result.status });
  } catch (error) {
    console.error("[agent] applying run report failed:", error);
    reportError("agent.run-report", error, { extra: { runId: id } });
    return NextResponse.json({ error: "Could not apply the report" }, { status: 500 });
  }
}
