import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isWorkerRequest } from "@/lib/agent/secrets";
import { getFile, keyFromUrl } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * A screenshot or file attached to the task an agent run is working on, for the
 * worker to put beside the clone so Claude can look at it.
 *
 * Worker secret only, and only for an attachment of that run's own task: a
 * worker holding one run's id cannot read any other ticket's files.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> }
) {
  if (!isWorkerRequest(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, attachmentId } = await params;
  if (!z.uuid().safeParse(id).success || !z.uuid().safeParse(attachmentId).success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const run = await prisma.agentRun.findUnique({ where: { id }, select: { taskId: true } });
  if (!run) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const attachment = await prisma.attachment.findFirst({
    where: { id: attachmentId, taskId: run.taskId },
    select: { url: true, filename: true },
  });
  const key = attachment ? keyFromUrl(attachment.url) : null;
  const file = key ? await getFile(key) : null;
  if (!attachment || !file) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return new Response(file.bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.size),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
