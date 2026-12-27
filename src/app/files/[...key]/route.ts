import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { canReadFile } from "@/lib/file-access";
import { getFile } from "@/lib/storage";

/**
 * Serves attachments and inline images (src/lib/storage.ts), to approved members who
 * can see the place the file is used (src/lib/file-access.ts).
 * Not under /api/ so the URLs read naturally in pasted links.
 *
 * Files are served from the app's own origin, so anything a browser could run
 * (HTML, SVG, scripts) must not render inline here. Plain raster images and
 * PDFs open in the browser; everything else is a download, sandboxed and never
 * sniffed.
 *
 * PDFs get no `sandbox` CSP, because Chrome refuses to show a PDF under one.
 * That's safe only because the bytes are checked to really be a PDF (the
 * uploader chooses the content type) and `nosniff` stops the browser treating
 * them as anything else — a PDF's own scripts run inside the browser's PDF
 * viewer, never as this site.
 */
const INLINE_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);

const isPdf = (bytes: Uint8Array) =>
  bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d; // "%PDF-"

export async function GET(_request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const { key } = await params;
  const storedKey = key.map(decodeURIComponent).join("/");
  // Checked before the bytes are read, and answered like a missing file: a
  // refusal must not confirm that the file exists.
  const file = (await canReadFile(guard.user, storedKey)) ? await getFile(storedKey) : null;
  if (!file) return NextResponse.json({ error: "File not found" }, { status: 404 });

  const pdf = file.contentType === "application/pdf" && isPdf(file.bytes);
  const image = INLINE_IMAGES.has(file.contentType);
  const inline = pdf || image;
  const filename = (key.at(-1) ?? "file").replace(/^[0-9a-f-]{36}-/, "").replace(/"/g, "");

  return new Response(file.bytes as unknown as BodyInit, {
    headers: {
      "Content-Type": inline ? file.contentType : "application/octet-stream",
      "Content-Length": String(file.size),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      ...(pdf ? {} : { "Content-Security-Policy": "sandbox; default-src 'none'" }),
    },
  });
}
