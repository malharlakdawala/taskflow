import "server-only";

import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";
import { likeTerm } from "@/lib/d1-batch";
import { CrmInputError } from "@/lib/crm/records";

export const notFound = (what: string) =>
  NextResponse.json({ error: `${what} not found` }, { status: 404 });

export const conflict = (message: string) =>
  NextResponse.json({ error: message }, { status: 409 });

export const badRequest = (message: string) =>
  NextResponse.json({ error: message }, { status: 400 });

/**
 * Maps the failures a CRM write can raise onto responses; anything else is
 * rethrown so it reaches the error reporter as the fault it is.
 *
 * P2003 is a well-formed id for a row that is not there (a stale picker, an
 * MCP client working from an old list) — the caller's mistake, not ours.
 */
export function crmErrorResponse(error: unknown, duplicateMessage: string): NextResponse {
  if (error instanceof CrmInputError) return badRequest(error.message);
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return conflict(duplicateMessage);
    if (error.code === "P2003") return badRequest("A linked record was not found");
    if (error.code === "P2025") return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  throw error;
}

/**
 * Tells a CRM payload which linked projects this reader may be shown. CRM
 * records are workspace-wide but projects are not, so a deal must not reveal
 * the name of a restricted project it was won into.
 */
export async function projectVisibility(user: AppUser): Promise<(projectId: string) => boolean> {
  if (user.role === "ADMIN") return () => true;
  const memberships = await prisma.projectMember.findMany({
    where: { userId: user.id },
    select: { projectId: true },
  });
  const visible = new Set(memberships.map((m) => m.projectId));
  return (projectId) => visible.has(projectId);
}

/** Free-text search over a few columns. SQLite's LIKE is case-insensitive for ASCII. */
export function searchTerm(request: Request): string | null {
  return likeTerm(new URL(request.url).searchParams.get("q"));
}
