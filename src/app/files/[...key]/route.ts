import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { getFile } from "@/lib/storage";

/**
 * Serves attachments and inline images stored in D1, to approved members only.
 * Not under /api/ so the URLs read naturally in pasted links.
 *
 * Files are served from the app's own origin, so anything a browser could run
 * (HTML, SVG, scripts) must not render inline here: only plain raster images
 * are inline; everything else is a download, sandboxed and never sniffed.
 */
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { key } = await params;
  const file = await getFile(key.map(decodeURIComponent).join("/"));
  if (!file) return NextResponse.json({ error: "File not found" }, { status: 404 });

  const inline = INLINE_TYPES.has(file.contentType);
  const filename = (key.at(-1) ?? "file").replace(/^[0-9a-f-]{36}-/, "").replace(/"/g, "");

  return new Response(file.bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": inline ? file.contentType : "application/octet-stream",
      "Content-Length": String(file.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
