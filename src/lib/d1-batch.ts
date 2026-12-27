import "server-only";

import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";

/**
 * All-or-nothing writes on D1.
 *
 * Prisma's D1 adapter runs `prisma.$transaction([...])` as separate queries
 * (D1 has no interactive transactions), so a failure halfway leaves the earlier
 * writes in place. D1's own `batch()` is atomic: every statement commits, or
 * none do. Use this for multi-row writes that must not half-apply.
 *
 * Statements are plain SQL with `?` placeholders against the Prisma-managed
 * tables, so they must write values the way Prisma does — see `sqlValue`.
 */
export interface D1Statement {
  sql: string;
  params: unknown[];
}

/** D1 rejects a statement with more than 100 bound parameters. */
export const MAX_PARAMS = 90;

/** Values as Prisma's D1 adapter stores them: ISO dates ending +00:00, 0/1 booleans. */
export function sqlValue(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString().replace("Z", "+00:00");
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

/** `?, ?, ?` for a list, plus the list itself split into D1-safe chunks. */
export function chunked<T>(items: T[], size = MAX_PARAMS): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export const placeholders = (count: number) => Array.from({ length: count }, () => "?").join(", ");

/** Runs every statement in one D1 transaction. Returns rows changed per statement. */
export async function atomicBatch(statements: D1Statement[]): Promise<number[]> {
  if (statements.length === 0) return [];
  const { env } = getCloudflareContext() as unknown as { env: { DB: D1Database } };
  const results = await env.DB.batch(
    statements.map(({ sql, params }) => env.DB.prepare(sql).bind(...params.map(sqlValue)))
  );
  return results.map((result) => result.meta.changes ?? 0);
}

/** True for a D1 error raised by a foreign key that points at a missing row. */
export function isForeignKeyError(error: unknown): boolean {
  return error instanceof Error && /FOREIGN KEY constraint failed/i.test(error.message);
}

/**
 * A search word safe to hand to Prisma's `contains`. D1 refuses a LIKE pattern
 * over 50 bytes, wildcards included, so a longer term is cut (by bytes, since
 * one character can be four) and matches on its beginning.
 */
export function likeTerm(value: string | null | undefined): string | null {
  let term = value?.trim() ?? "";
  while (new TextEncoder().encode(term).length > 40) term = [...term].slice(0, -1).join("");
  return term || null;
}
