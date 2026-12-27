import "server-only";

import { fileUrl, putFile } from "@/lib/storage";
import { prisma } from "@/lib/prisma";

/**
 * Files attached to a public report. The caller is anonymous, so the rules are
 * stricter than for a signed-in member: a short list of types that are checked
 * against the file's own bytes (the declared type is the uploader's say-so),
 * small sizes, and a handful per ticket.
 */
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, ...sig: number[]) => sig.every((byte, i) => bytes[i] === byte);

/**
 * What a file really is, from its first bytes. Null for anything not allowed.
 * Plain text (logs, a stack trace) is allowed when it has no control bytes
 * and no NULs, so a binary renamed to .txt is refused.
 */
export function sniffType(bytes: Uint8Array): string | null {
  if (startsWith(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (startsWith(bytes, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(bytes, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (bytes.length > 12 && startsWith(bytes, 0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  const head = bytes.subarray(0, 4096);
  const looksLikeText = head.length > 0 && head.every((b) => b === 9 || b === 10 || b === 13 || (b >= 32 && b !== 127));
  return looksLikeText ? "text/plain" : null;
}

const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

/** A name safe to show and to put in a storage key; the extension follows the real type. */
export function cleanFilename(original: string, type: string): string {
  const base = original
    .normalize("NFKD")
    .replace(/\.[^.]*$/, "")
    .replace(/[^\w\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${base || "attachment"}.${EXTENSION[type]}`;
}

export interface IncomingFile {
  name: string;
  bytes: ArrayBuffer;
}

export interface FileProblem {
  name: string;
  reason: string;
}

/** Checks a set of files up front, so nothing is stored for a request that will be refused. */
export function checkFiles(files: IncomingFile[]): { ok: { name: string; bytes: ArrayBuffer; type: string }[]; problems: FileProblem[] } {
  const ok: { name: string; bytes: ArrayBuffer; type: string }[] = [];
  const problems: FileProblem[] = [];
  let total = 0;

  files.forEach((file, index) => {
    if (index >= MAX_FILES) {
      problems.push({ name: file.name, reason: `Only ${MAX_FILES} files per report` });
      return;
    }
    if (file.bytes.byteLength === 0) {
      problems.push({ name: file.name, reason: "The file is empty" });
      return;
    }
    if (file.bytes.byteLength > MAX_FILE_BYTES) {
      problems.push({ name: file.name, reason: `Larger than ${MAX_FILE_BYTES / 1024 / 1024}MB` });
      return;
    }
    total += file.bytes.byteLength;
    if (total > MAX_TOTAL_BYTES) {
      problems.push({ name: file.name, reason: "The files together are too large" });
      return;
    }
    const type = sniffType(new Uint8Array(file.bytes));
    if (!type) {
      problems.push({ name: file.name, reason: "Only screenshots (PNG, JPG, GIF, WebP), PDFs and plain-text logs can be attached" });
      return;
    }
    ok.push({ name: cleanFilename(file.name, type), bytes: file.bytes, type });
  });

  return { ok, problems };
}

/** Stores checked files and records them against the task. */
export async function attachFiles(
  taskId: string,
  origin: string,
  files: { name: string; bytes: ArrayBuffer; type: string }[]
): Promise<void> {
  for (const file of files) {
    const key = `intake/${taskId}/${crypto.randomUUID()}-${file.name}`;
    await putFile(key, file.bytes, file.type);
    await prisma.attachment.create({
      data: {
        filename: file.name,
        url: fileUrl(origin, key),
        fileSize: file.bytes.byteLength,
        mimeType: file.type,
        taskId,
      },
    });
  }
}
