import { NextResponse } from "next/server";
import { pollDevinRuns } from "@/lib/agent/devin";
import { reportError } from "@/lib/report-error";

/**
 * Reads the live Devin sessions and applies any result that has arrived.
 *
 * Devin offers no webhook for a session finishing, so this runs on a Cron
 * Trigger every couple of minutes (see custom-worker.ts). It is cheap when
 * nothing is running: one indexed query.
 *
 * Same proof as the daily digest: the scheduler sends CRON_SECRET as a bearer
 * token, and an unset secret refuses everything rather than running open.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ success: true, ...(await pollDevinRuns()) });
  } catch (error) {
    console.error("[cron] agent poll failed:", error);
    reportError("cron.agent-poll", error);
    return NextResponse.json({ error: "Poll failed" }, { status: 500 });
  }
}
