import "server-only";

import { z } from "zod";
import type { AppUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { accessibleProjectsFilter } from "@/lib/project-access";
import { toRichHtml } from "@/lib/rich-text";
import { sanitizeRichText } from "@/lib/sanitize";
import { toPlainText } from "@/lib/utils";
import {
  MAX_PAGE_LENGTH, PAGE_SUMMARY, RESOURCE_SELECT, linkKind, linkTitle, loadPage, pagesWhere, requirePlace, savePage, webUrl,
} from "@/lib/hub";
import { RESOURCE_LABEL_KEYS } from "@/lib/hub-types";
import { projectFields, setFieldValue } from "@/lib/board-data";
import { crmTool } from "@/lib/mcp/crm-tools";
import { McpToolError, enumOf, object, str, type McpTool } from "@/lib/mcp/tool";

const PLACE = {
  project: str("Project name"),
  company_id: str("Company UUID, for a client's own documents"),
};
const placeInput = { project: z.string().trim().optional(), company_id: z.uuid().optional() };

/** The named project or company, checked for access. Neither is the caller's private notes. */
async function resolvePlace(actor: AppUser, input: { project?: string; company_id?: string }, minRole: "VIEWER" | "EDITOR") {
  if (input.project && input.company_id) throw new McpToolError("Give a project or a company, not both");
  if (input.project) {
    const projects = await prisma.project.findMany({ where: accessibleProjectsFilter(actor), select: { id: true, name: true } });
    const wanted = input.project.toLowerCase();
    const project = projects.find((p) => p.name.toLowerCase() === wanted);
    if (!project) throw new McpToolError(`No project called "${input.project}"`);
    if (await requirePlace(actor, { projectId: project.id }, minRole)) {
      throw new McpToolError("You have read-only access to that project");
    }
    return { projectId: project.id, companyId: null };
  }
  if (input.company_id) {
    const company = await prisma.company.findUnique({ where: { id: input.company_id }, select: { id: true } });
    if (!company) throw new McpToolError(`No company with id ${input.company_id}`);
    return { projectId: null, companyId: company.id };
  }
  return { projectId: null, companyId: null };
}

async function openPage(actor: AppUser, id: string, minRole: "VIEWER" | "EDITOR") {
  const loaded = await loadPage(actor, id, minRole);
  if (!loaded.ok) throw new McpToolError(loaded.response.status === 403 ? "You have read-only access to that doc" : `No doc with id ${id}`);
  return loaded.page;
}

const listDocs = crmTool({
  name: "list_docs",
  description: "Docs in a project or on a company, most recently changed first. With neither, your own private notes.",
  inputSchema: object(PLACE),
  schema: z.object(placeInput),
  async run(input, actor) {
    const place = await resolvePlace(actor, input, "VIEWER");
    const docs = await prisma.page.findMany({
      where: pagesWhere(actor, place), select: PAGE_SUMMARY, orderBy: { updatedAt: "desc" }, take: 200,
    });
    return { count: docs.length, docs };
  },
});

const getDoc = crmTool({
  name: "get_doc",
  description: "Read one doc or note, as plain text.",
  inputSchema: object({ doc_id: str("The doc's UUID") }, ["doc_id"]),
  schema: z.object({ doc_id: z.uuid() }),
  async run(input, actor) {
    const { content, ...page } = await openPage(actor, input.doc_id, "VIEWER");
    return { doc: { ...page, text: toPlainText(content) } };
  },
});

const createDoc = crmTool({
  name: "create_doc",
  description: "Write a new doc in a project or on a company. With neither, a private note only you can see.",
  inputSchema: object({ title: str("Title"), content: str("Markdown"), ...PLACE }, ["title"]),
  schema: z.object({
    title: z.string().trim().min(1).max(200),
    content: z.string().max(MAX_PAGE_LENGTH / 2).optional(),
    ...placeInput,
  }),
  async run(input, actor) {
    const place = await resolvePlace(actor, input, "EDITOR");
    const doc = await prisma.page.create({
      data: {
        ...place,
        title: input.title,
        content: sanitizeRichText(toRichHtml(input.content) ?? ""),
        createdById: actor.id,
        updatedById: actor.id,
      },
      select: PAGE_SUMMARY,
    });
    return { doc };
  },
});

const appendToDoc = crmTool({
  name: "append_to_doc",
  description: "Add text to the end of a doc or note. What is already there is never changed.",
  inputSchema: object({ doc_id: str("The doc's UUID"), content: str("Markdown to add") }, ["doc_id", "content"]),
  schema: z.object({ doc_id: z.uuid(), content: z.string().trim().min(1).max(MAX_PAGE_LENGTH / 2) }),
  async run(input, actor) {
    const page = await openPage(actor, input.doc_id, "EDITOR");
    const content = page.content + sanitizeRichText(toRichHtml(input.content) ?? "");
    if (content.length > MAX_PAGE_LENGTH) throw new McpToolError("That doc is full. Start a new one.");
    if (!(await savePage(page.id, page.version, { content }, actor.id))) {
      throw new McpToolError("Someone changed the doc just now. Try again.");
    }
    return { success: true };
  },
});

const listFiles = crmTool({
  name: "list_files",
  description: "Files, links and code repositories kept with a project or a company.",
  inputSchema: object(PLACE),
  schema: z.object(placeInput),
  async run(input, actor) {
    const { projectId, companyId } = await resolvePlace(actor, input, "VIEWER");
    if (!projectId && !companyId) throw new McpToolError("Say which project or company");
    const files = await prisma.resource.findMany({
      where: projectId ? { projectId } : { companyId }, select: RESOURCE_SELECT, orderBy: { createdAt: "desc" }, take: 200,
    });
    return { count: files.length, files };
  },
});

const addLinkTool = crmTool({
  name: "add_link",
  description: "Keep a link (a Drive file, a design, a code repository) with a project or a company. The same address is only kept once.",
  inputSchema: object(
    { url: str("Full web address"), title: str("Name to show"), label: enumOf(RESOURCE_LABEL_KEYS, "What it is"), ...PLACE },
    ["url"]
  ),
  schema: z.object({
    url: webUrl, title: z.string().trim().max(200).optional(), label: z.enum(RESOURCE_LABEL_KEYS).optional(), ...placeInput,
  }),
  async run(input, actor) {
    const place = await resolvePlace(actor, input, "EDITOR");
    if (!place.projectId && !place.companyId) throw new McpToolError("Say which project or company");
    const existing = await prisma.resource.findFirst({ where: { ...place, url: input.url }, select: RESOURCE_SELECT });
    if (existing) return { created: false, link: existing };
    const link = await prisma.resource.create({
      data: {
        ...place,
        kind: linkKind(input.url),
        title: input.title || linkTitle(input.url),
        url: input.url,
        label: input.label ?? "OTHER",
        createdById: actor.id,
      },
      select: RESOURCE_SELECT,
    });
    return { created: true, link };
  },
});

const listFields = crmTool({
  name: "list_fields",
  description: "A project's own task fields, with the choices of each select field.",
  inputSchema: object({ project: PLACE.project }, ["project"]),
  schema: z.object({ project: z.string().trim().min(1) }),
  async run(input, actor) {
    const { projectId } = await resolvePlace(actor, input, "VIEWER");
    return { fields: await projectFields(projectId!) };
  },
});

const setField = crmTool({
  name: "set_task_field",
  description: "Fill in one of the project's own fields on a task. For a select field give the choice's name; a checkbox takes true or false; a date YYYY-MM-DD. Leave value out to clear it.",
  inputSchema: object({ task_id: str("The task's UUID"), field: str("Field name"), value: str("The new value") }, ["task_id", "field"]),
  schema: z.object({ task_id: z.uuid(), field: z.string().trim().min(1), value: z.string().optional() }),
  async run(input, actor) {
    const task = await prisma.task.findUnique({ where: { id: input.task_id }, select: { projectId: true } });
    if (!task?.projectId || (await requirePlace(actor, { projectId: task.projectId }, "EDITOR"))) {
      throw new McpToolError("No task with that id in a project you can edit");
    }
    const fields = await projectFields(task.projectId);
    const field = fields.find((f) => f.name.toLowerCase() === input.field.toLowerCase());
    if (!field) throw new McpToolError(`No field called "${input.field}". Fields: ${fields.map((f) => f.name).join(", ") || "none"}`);
    const option = field.options.find((o) => o.name.toLowerCase() === input.value?.trim().toLowerCase());
    const problem = await setFieldValue(input.task_id, field, option?.id ?? input.value ?? null);
    if (problem) throw new McpToolError(field.type === "SELECT" ? `Choices: ${field.options.map((o) => o.name).join(", ")}` : problem);
    return { success: true };
  },
});

export const HUB_TOOLS: McpTool[] = [listFields, setField, listDocs, getDoc, createDoc, appendToDoc, listFiles, addLinkTool];
