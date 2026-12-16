import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * The two shared secrets between TaskFlow and the agent VM.
 *
 *   AGENT_DISPATCH_SECRET  TaskFlow → dispatcher (n8n or the worker). Sent as
 *                          a bearer token so the receiver knows a job really
 *                          came from TaskFlow.
 *   AGENT_WORKER_SECRET    worker → TaskFlow. Guards the run-report endpoint,
 *                          which can change a task's status and owner, so it
 *                          must never be callable by anyone else.
 *
 * Kept separate so a leaked n8n workflow export cannot be used to forge run
 * results, and the other way round.
 */

export function dispatchSecret(): string | null {
  return process.env.AGENT_DISPATCH_SECRET?.trim() || null;
}

/**
 * True when the request carries the worker secret. An unset secret refuses
 * everything — same rule as CRON_SECRET: a missing variable in production must
 * close the endpoint, not open it.
 */
export function isWorkerRequest(request: Request): boolean {
  const secret = process.env.AGENT_WORKER_SECRET?.trim();
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  const presented = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}
