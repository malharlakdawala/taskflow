import { NextResponse, after } from "next/server";
import { z } from "zod";
import { checkFiles, type IncomingFile } from "@/lib/intake/files";
import { createIntakeTicket, intakeAllowed } from "@/lib/intake/ticket";
import { routeNewTicket, triageNewTicket } from "@/lib/portal/triage";
import { appUrl } from "@/lib/email/client";
import { resolveIntakeKey } from "@/lib/intake/resolve";

/**
 * Public intake: the report form and any webhook post here. Reachable without a
 * session, so it is deliberately narrow: the project key in the URL is the only
 * credential and it can do exactly one thing (file a ticket in that project),
 * every field is length-limited, files are type-checked by content, and
 * submissions are rate-limited per project and per reporter.
 *
 * Accepts multipart/form-data (the form, or a webhook with files) or JSON. In
 * JSON, attachments are base64: { filename, data }.
 */

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: CORS });

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

const fieldsSchema = z.object({
  title: z.string().trim().min(3, "Give the issue a short title").max(200, "The title is too long"),
  description: z.string().trim().min(1, "Describe the issue").max(10_000, "The description is too long"),
  name: z.string().trim().min(1, "Tell us your name").max(100),
  email: z.email("That does not look like an email address").max(200),
});

/** Request bodies above this are refused before they are read into memory. */
const MAX_BODY_BYTES = 20 * 1024 * 1024;

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return json({ error: "That request is too large" }, 413);

  // An unknown key and a switched-off project look the same.
  const intake = await resolveIntakeKey(key);
  if (!intake) return json({ error: "This report link is not valid" }, 404);

  let raw: Record<string, unknown> = {};
  const incoming: IncomingFile[] = [];
  const type = request.headers.get("content-type") ?? "";

  try {
    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      for (const [name, value] of form.entries()) {
        if (typeof value === "string") raw[name] = value;
        else if (value instanceof File) incoming.push({ name: value.name, bytes: await value.arrayBuffer() });
      }
    } else if (type.includes("application/json")) {
      raw = (await request.json()) as Record<string, unknown>;
      const list = Array.isArray(raw.attachments) ? raw.attachments : [];
      for (const item of list.slice(0, 10)) {
        const entry = item as { filename?: unknown; data?: unknown };
        if (typeof entry?.data !== "string") continue;
        const bytes = Uint8Array.from(atob(entry.data.replace(/^data:[^,]*,/, "")), (c) => c.charCodeAt(0));
        incoming.push({ name: typeof entry.filename === "string" ? entry.filename : "attachment", bytes: bytes.buffer as ArrayBuffer });
      }
    } else {
      return json({ error: "Send multipart/form-data or JSON" }, 415);
    }
  } catch {
    return json({ error: "Could not read that request" }, 400);
  }

  // A field real people never see. Bots fill every input, so a value here means
  // a bot: answer as if it worked and keep nothing.
  if (typeof raw.website === "string" && raw.website.trim() !== "") {
    return json({ ok: true }, 201);
  }

  const parsed = fieldsSchema.safeParse(raw);
  if (!parsed.success) {
    const details: Record<string, string> = {};
    for (const issue of parsed.error.issues) details[String(issue.path[0])] ??= issue.message;
    return json({ error: Object.values(details)[0] ?? "Check the form and try again", details }, 400);
  }
  const fields = parsed.data;
  const email = fields.email.toLowerCase();

  // A shared form offers several areas and the reporter chooses one; a project
  // key has exactly one. Either way the ticket can only land in a project this
  // key opens, whatever `area` says.
  const requested = typeof raw.area === "string" ? raw.area : "";
  const area = intake.areas.length === 1 ? intake.areas[0] : intake.areas.find((a) => a.id === requested);
  if (!area) return json({ error: "Choose which area your report is about", details: { area: "Choose an area" } }, 400);
  const project = { id: area.id };

  const { ok: files, problems } = checkFiles(incoming);
  if (problems.length > 0) {
    return json({ error: `${problems[0].name}: ${problems[0].reason}`, problems }, 400);
  }

  if (!(await intakeAllowed(project.id, email))) {
    return json({ error: "That is a lot of reports in a short time. Please try again in a little while." }, 429);
  }

  const { taskId, statusToken } = await createIntakeTicket({
    projectId: project.id,
    ...fields,
    email,
    source: type.includes("multipart/form-data") ? "form" : "webhook",
    origin: new URL(request.url).origin,
    files,
  });

  // Assign and acknowledge after the response, so the reporter is not kept waiting.
  await routeNewTicket(taskId);
  after(() => triageNewTicket(taskId));

  return json({ ok: true, id: taskId, statusUrl: `${appUrl()}/report/status/${statusToken}` }, 201);
}
