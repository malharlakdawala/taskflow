import "server-only";

import { NextResponse } from "next/server";
import { getAppUser, forbidden, pendingApproval, unauthorized, type AppUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { TaskStatus } from "@/generated/prisma/enums";

/**
 * What a client may see: the tickets they raised themselves, in a project they
 * belong to. Nothing else in the workspace is reachable by a CLIENT. The rest
 * of the API is closed to them in requireMember, so a new route is closed by
 * default and only the routes that call this guard open a door.
 */

type ClientGuard =
  | { ok: true; user: AppUser }
  | { ok: false; response: NextResponse };

export async function requireClient(): Promise<ClientGuard> {
  const user = await getAppUser();
  if (!user) return { ok: false, response: unauthorized() };
  if (user.status !== "ACTIVE") return { ok: false, response: pendingApproval() };
  if (user.role !== "CLIENT") return { ok: false, response: forbidden("Client accounts only") };
  return { ok: true, user };
}

/** The projects a client has been given a window onto. */
export async function clientProjects(userId: string) {
  const memberships = await prisma.projectMember.findMany({
    where: { userId, project: { archived: false } },
    select: { project: { select: { id: true, name: true, color: true } } },
    orderBy: { project: { name: "asc" } },
  });
  return memberships.map((m) => m.project);
}

/**
 * `where` for every ticket query a client makes. Both halves matter: authored
 * by them AND in a project they still belong to, so removing a client from a
 * project closes the door on its tickets at once.
 */
export function clientTicketsWhere(userId: string): Prisma.TaskWhereInput {
  return {
    createdById: userId,
    parentId: null,
    project: { members: { some: { userId } } },
  };
}

/**
 * Task status in the client's words. The team's board has five columns; the
 * client needs to know only whether anyone has it, whether it is being worked
 * on, whether it is being checked, and whether it is done.
 */
export const CLIENT_STATUS: Record<TaskStatus, { label: string; tone: "neutral" | "active" | "review" | "done" }> = {
  BACKLOG: { label: "Received", tone: "neutral" },
  TODO: { label: "Received", tone: "neutral" },
  IN_PROGRESS: { label: "In progress", tone: "active" },
  IN_REVIEW: { label: "Being tested", tone: "review" },
  DONE: { label: "Done", tone: "done" },
};

export const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text a client typed, as the paragraphs the rest of the app renders. */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
