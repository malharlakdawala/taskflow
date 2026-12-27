import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { AppUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireProjectRole } from "@/lib/project-access";
import { RESOURCE_LABEL_KEYS, type HubPlace } from "@/lib/hub-types";

const AUTHOR = { id: true, name: true, email: true } satisfies Prisma.UserSelect;

export const PAGE_SUMMARY = {
  id: true,
  title: true,
  parentId: true,
  updatedAt: true,
  updatedBy: { select: AUTHOR },
} satisfies Prisma.PageSelect;

export const PAGE_DETAIL = {
  ...PAGE_SUMMARY,
  content: true,
  version: true,
  createdById: true,
  project: { select: { id: true, name: true } },
  company: { select: { id: true, name: true } },
} satisfies Prisma.PageSelect;

export const RESOURCE_SELECT = {
  id: true,
  kind: true,
  label: true,
  title: true,
  url: true,
  fileSize: true,
  createdBy: { select: AUTHOR },
  createdAt: true,
} satisfies Prisma.ResourceSelect;

const id = z.uuid().nullish();
const onePlace = (value: HubPlace) => !(value.projectId && value.companyId);
const onePlaceError = { message: "Choose a project or a company, not both" };

export const placeSchema = z.object({ projectId: id, companyId: id }).refine(onePlace, onePlaceError);

/** D1 holds at most 2 MB in a row; images are stored as files, not in here. */
export const MAX_PAGE_LENGTH = 500_000;
const title = z.string().trim().min(1, "Title is required").max(200);
const content = z.string().max(MAX_PAGE_LENGTH, "This doc is too long");

export const createPageSchema = z
  .object({ title, content: content.optional(), parentId: id, projectId: id, companyId: id })
  .refine(onePlace, onePlaceError);

export const updatePageSchema = z.object({
  title: title.optional(),
  content: content.optional(),
  /** The version this edit started from. */
  version: z.number().int(),
});

/** Only http(s): the value becomes a link other members click. */
export const webUrl = z.string().trim().max(2000).pipe(z.url({ protocol: /^https?$/, error: "Enter a full web address, starting with https://" }));

export const createLinkSchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    url: webUrl,
    label: z.enum(RESOURCE_LABEL_KEYS).default("OTHER"),
    projectId: id,
    companyId: id,
  })
  .refine(onePlace, onePlaceError)
  .refine((value) => value.projectId || value.companyId, { message: "Choose a project or a company" });

/**
 * May this member read or write documents here? Project documents follow the
 * project's roles; a company's are open to the team, like the rest of the CRM.
 */
export async function requirePlace(user: AppUser, place: HubPlace, minRole: "VIEWER" | "EDITOR") {
  if (place.projectId) return requireProjectRole(user, place.projectId, minRole);
  return null;
}

type Loaded = Prisma.PageGetPayload<{ select: typeof PAGE_DETAIL }>;
type PageResult = { ok: true; page: Loaded } | { ok: false; response: NextResponse };

const missing = () => NextResponse.json({ error: "Doc not found" }, { status: 404 });

/** Loads a page the member may see. A private note is its author's alone, admins included. */
export async function loadPage(user: AppUser, pageId: string, minRole: "VIEWER" | "EDITOR"): Promise<PageResult> {
  const page = await prisma.page.findUnique({ where: { id: pageId }, select: PAGE_DETAIL });
  if (!page) return { ok: false, response: missing() };
  if (!page.project && !page.company) {
    return page.createdById === user.id ? { ok: true, page } : { ok: false, response: missing() };
  }
  const rejection = await requirePlace(user, { projectId: page.project?.id }, minRole);
  return rejection ? { ok: false, response: rejection } : { ok: true, page };
}

export function pagesWhere(user: AppUser, place: HubPlace): Prisma.PageWhereInput {
  if (place.projectId) return { projectId: place.projectId };
  if (place.companyId) return { companyId: place.companyId };
  return { projectId: null, companyId: null, createdById: user.id };
}

/** Saves an edit made from `version`. False when someone saved in between. */
export async function savePage(
  pageId: string,
  version: number,
  data: { title?: string; content?: string },
  userId: string
): Promise<boolean> {
  const saved = await prisma.page.updateMany({
    where: { id: pageId, version },
    data: { ...data, version: { increment: 1 }, updatedById: userId },
  });
  return saved.count === 1;
}

/** github.com/owner/repo and the like are shown as code repositories. */
export function linkKind(url: string): "REPO" | "LINK" {
  const { hostname, pathname } = new URL(url);
  const isHost = ["github.com", "gitlab.com", "bitbucket.org"].includes(hostname.replace(/^www\./, ""));
  return isHost && pathname.split("/").filter(Boolean).length === 2 ? "REPO" : "LINK";
}

export function linkTitle(url: string): string {
  const { hostname, pathname } = new URL(url);
  const path = linkKind(url) === "REPO" ? pathname.replace(/^\/|\/$|\.git$/g, "") : "";
  return path || hostname.replace(/^www\./, "");
}

export async function hasDocuments(where: { projectId: string } | { companyId: string }): Promise<boolean> {
  const [page, resource] = await Promise.all([
    prisma.page.findFirst({ where, select: { id: true } }),
    prisma.resource.findFirst({ where, select: { id: true } }),
  ]);
  return Boolean(page || resource);
}
