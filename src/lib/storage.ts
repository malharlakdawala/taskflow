import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { atomicBatch, sqlValue } from "@/lib/d1-batch";
import { prisma } from "@/lib/prisma";

/**
 * Attachments and inline editor images live in a private R2 bucket (the `FILES`
 * binding) and are served by the app at /files/<key>
 * (src/app/files/[...key]/route.ts), after an access check. The bucket has no
 * public address of its own.
 *
 * Files uploaded before R2 was turned on are still in D1 (StoredFile +
 * StoredFileChunk), so reads and deletes look in both. Without the binding,
 * uploads go to D1 too, split into 1 MB chunks because D1 caps a value at
 * about 2 MB, and written in one atomic batch.
 */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // Held in memory while uploading; a Worker has 128 MB.
export const FILES_PATH = "/files/";
const CHUNK_BYTES = 1024 * 1024;

/** Strips anything that would be awkward or unsafe in an object key. */
function safeName(filename: string) {
  const cleaned = filename
    .normalize("NFKD")
    .replace(/[^\w.\-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned.slice(-100) || "file";
}

function db(): D1Database {
  const { env } = getCloudflareContext() as unknown as { env: { DB: D1Database } };
  return env.DB;
}

function bucket(): R2Bucket | undefined {
  const { env } = getCloudflareContext() as unknown as { env: { FILES?: R2Bucket } };
  return env.FILES;
}

/** The absolute URL a key is served at, from whichever hostname was used. */
export function fileUrl(origin: string, key: string): string {
  return `${origin}${FILES_PATH}${key.split("/").map(encodeURIComponent).join("/")}`;
}

/** Stores bytes under `key`, replacing any file already there. */
export async function putFile(key: string, bytes: ArrayBuffer, contentType: string): Promise<void> {
  const files = bucket();
  if (files) {
    await files.put(key, bytes, { httpMetadata: { contentType } });
    return;
  }
  const chunks: ArrayBuffer[] = [];
  for (let offset = 0; offset < bytes.byteLength || offset === 0; offset += CHUNK_BYTES) {
    chunks.push(bytes.slice(offset, offset + CHUNK_BYTES));
    if (bytes.byteLength === 0) break;
  }
  await atomicBatch([
    { sql: `DELETE FROM "StoredFile" WHERE "key" = ?`, params: [key] },
    {
      sql: `INSERT INTO "StoredFile" ("key", "contentType", "size", "createdAt") VALUES (?, ?, ?, ?)`,
      params: [key, contentType, bytes.byteLength, new Date()],
    },
    ...chunks.map((chunk, index) => ({
      sql: `INSERT INTO "StoredFileChunk" ("key", "index", "data") VALUES (?, ?, ?)`,
      params: [key, index, chunk],
    })),
  ]);
}

type UploadResult = { url: string; key: string } | { error: string };

/** Stores an upload under a per-user prefix with a random component. */
export async function uploadToBucket(origin: string, userId: string, file: File): Promise<UploadResult> {
  const key = `${userId}/${crypto.randomUUID()}-${safeName(file.name)}`;
  try {
    await putFile(key, await file.arrayBuffer(), file.type || "application/octet-stream");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Upload failed" };
  }
  return { url: fileUrl(origin, key), key };
}

/** The key behind a /files/ URL, or null for anything else. */
export function keyFromUrl(url: string): string | null {
  try {
    const { pathname } = new URL(url);
    if (!pathname.startsWith(FILES_PATH)) return null;
    return pathname.slice(FILES_PATH.length).split("/").map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

export interface StoredFileBody {
  bytes: Uint8Array;
  contentType: string;
  size: number;
}

/** D1 returns BLOB columns as ArrayBuffer, typed array or number[] depending on the path. */
function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  throw new Error("Unexpected BLOB value from D1");
}

export async function getFile(key: string): Promise<StoredFileBody | null> {
  const object = await bucket()?.get(key);
  if (object) {
    return {
      bytes: new Uint8Array(await object.arrayBuffer()),
      contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
      size: object.size,
    };
  }
  const [meta, chunks] = await db().batch([
    db().prepare(`SELECT "contentType", "size" FROM "StoredFile" WHERE "key" = ?`).bind(key),
    db().prepare(`SELECT "data" FROM "StoredFileChunk" WHERE "key" = ? ORDER BY "index"`).bind(key),
  ]);
  const file = (meta.results as { contentType: string; size: number }[])[0];
  if (!file) return null;
  const parts = (chunks.results as { data: unknown }[]).map((row) => toBytes(row.data));
  const bytes = new Uint8Array(file.size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return { bytes, contentType: file.contentType, size: file.size };
}

/** Removes a file from wherever it is; D1 chunks go with it (ON DELETE CASCADE). */
export async function deleteFile(key: string): Promise<void> {
  await bucket()?.delete(key);
  await db().prepare(`DELETE FROM "StoredFile" WHERE "key" = ?`).bind(sqlValue(key)).run();
}

/**
 * The stored-file keys attached to these tasks and their subtasks. Read before
 * deleting the tasks: the attachment rows cascade away with them, but the
 * files in StoredFile don't, and would otherwise be left taking up space.
 */
export async function attachmentKeysForTasks(taskIds: string[]): Promise<string[]> {
  if (taskIds.length === 0) return [];
  const attachments = await prisma.attachment.findMany({
    where: { OR: [{ taskId: { in: taskIds } }, { task: { parentId: { in: taskIds } } }] },
    select: { url: true },
  });
  return attachments.map((a) => keyFromUrl(a.url)).filter((key): key is string => key !== null);
}

/** Best effort: a leftover file is wasted space, never worth failing a delete over. */
export async function deleteFiles(keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => deleteFile(key).catch(() => {})));
}
