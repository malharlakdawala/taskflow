import { NextResponse } from "next/server";
import { verifySignature } from "@/lib/github/events";
import { handleGithubEvent } from "@/lib/github/handle";
import { reportError } from "@/lib/report-error";

export const dynamic = "force-dynamic";

/**
 * GitHub's webhook for the repositories the coding agent works on.
 * Subscribe it to "Pull requests", "Deployment statuses" and (for a dev deploy that is an Actions workflow) "Workflow runs" (see docs/VM_SETUP.md).
 *
 * No user session: GitHub proves itself by signing the body with
 * GITHUB_WEBHOOK_SECRET. Unset secret or bad signature is a 401 before the body
 * is parsed, so this can never be a public way to move tickets.
 */
export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim();
  const raw = await request.text();
  if (!secret || !verifySignature(secret, raw, request.headers.get("x-hub-signature-256"))) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = request.headers.get("x-github-event");
  if (event === "ping") return NextResponse.json({ ok: true, pong: true });

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Body is not valid JSON" }, { status: 400 });
  }

  try {
    return NextResponse.json({ ok: true, ...(await handleGithubEvent(event, payload)) });
  } catch (error) {
    reportError("github.webhook", error);
    // 500 so GitHub redelivers: both steps are idempotent.
    return NextResponse.json({ error: "Could not process the event" }, { status: 500 });
  }
}
