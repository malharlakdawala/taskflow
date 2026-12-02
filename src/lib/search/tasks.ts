import "server-only";

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { AppUser } from "@/lib/auth";
import { asProjectColor } from "@/lib/projects";
import { buildSnippet, parseSearchTerms } from "@/lib/search/terms";
import { toPlainText } from "@/lib/utils";
import type { SearchResult, TaskPriority, TaskStatus } from "@/lib/types";

/**
 * Keyword search over every task, whatever state it is in — a finished task is
 * the one people most often come looking for, so DONE is never filtered out and
 * never demoted.
 *
 * Why raw SQL rather than a Prisma query: `description` and `Comment.content`
 * are JSON columns, which Prisma can't filter by substring, and SQLite has no
 * case-insensitive `equals`. So the text is unwrapped with
 * `json_extract(…, '$')` and matched with LIKE, which SQLite already treats
 * case-insensitively for ASCII. Ranking then happens in the database,
 * *before* the limit: a title match cannot be pushed out of the results by a
 * more recently touched task that merely mentions the word in a comment.
 */

/** What the palette shows. One more is fetched, to know there are others. */
export const MAX_SEARCH_RESULTS = 25;

/**
 * How much text comes back per row for the snippet. Descriptions can run to
 * 100k characters and the window is centred on the match, so this is a display
 * budget rather than a limit on what is searched — matching happens over the
 * whole column, in SQL.
 */
const SNIPPET_WINDOW = 600;
const SNIPPET_LEAD = 120;

/** A JSON string column as plain text. Absent content reads as empty. */
const asText = (column: Prisma.Sql) => Prisma.sql`coalesce(json_extract(${column}, '$'), '')`;

const DESCRIPTION = asText(Prisma.sql`t."description"`);

/** `%` and `_` are wildcards to LIKE; someone searching "50%" means the character. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const like = (expression: Prisma.Sql, pattern: string) =>
  Prisma.sql`${expression} LIKE ${pattern} ESCAPE '\\'`;

/** SQLite has no boolean or date types: raw rows carry 0/1 and text. */
interface MatchRow {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | number | Date | null;
  updatedAt: string | number | Date;
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
  projectArchived: number | boolean | null;
  assigneeId: string | null;
  assigneeName: string | null;
  assigneeEmail: string | null;
  assigneeAvatarUrl: string | null;
  descriptionText: string;
  commentText: string;
  inTitle: number | boolean;
  inDescription: number | boolean;
  inComment: number | boolean;
  inProject: number | boolean;
  inAssignee: number | boolean;
}

export interface TaskSearchPage {
  results: SearchResult[];
  hasMore: boolean;
}

const EMPTY_PAGE: TaskSearchPage = { results: [], hasMore: false };

export async function searchTasks(
  query: string,
  user: Pick<AppUser, "id" | "role">
): Promise<TaskSearchPage> {
  const terms = parseSearchTerms(query);
  if (terms.length === 0) return EMPTY_PAGE;

  // Same rule as every other list: unfiled work is searchable by anyone, a
  // restricted project's tasks only by its members. An admin's query is
  // unconstrained, same as everywhere else.
  const accessible =
    user.role === "ADMIN"
      ? Prisma.sql`1`
      : Prisma.sql`(
          t."projectId" IS NULL
          OR EXISTS (
            SELECT 1 FROM "ProjectMember" pm
            WHERE pm."projectId" = t."projectId" AND pm."userId" = ${user.id}
          )
        )`;

  const patterns = terms.map(likePattern);
  /** The phrase as typed, for ranking an exact run in the title first. */
  const phrase = likePattern(terms.join(" "));

  const anyTerm = (expression: Prisma.Sql) =>
    Prisma.sql`(${Prisma.join(
      patterns.map((pattern) => like(expression, pattern)),
      " OR "
    )})`;

  const everyTerm = (expression: Prisma.Sql) =>
    Prisma.sql`(${Prisma.join(
      patterns.map((pattern) => like(expression, pattern)),
      " AND "
    )})`;

  /** The stretch of text a snippet is cut from, centred on the first keyword. */
  const window = (expression: Prisma.Sql) => Prisma.sql`
    substr(
      ${expression},
      max(1, instr(lower(${expression}), ${terms[0].toLowerCase()}) - ${SNIPPET_LEAD}),
      ${SNIPPET_WINDOW}
    )`;

  const commentContent = asText(Prisma.sql`cm."content"`);

  /** Every keyword must appear somewhere in the task, in any of these places. */
  const searchable = patterns.map(
    (pattern) => Prisma.sql`(
      ${like(Prisma.sql`t."title"`, pattern)}
      OR ${like(DESCRIPTION, pattern)}
      OR ${like(Prisma.sql`coalesce(p."name", '')`, pattern)}
      OR ${like(Prisma.sql`coalesce(u."name", '')`, pattern)}
      OR ${like(Prisma.sql`coalesce(u."email", '')`, pattern)}
      OR EXISTS (
        SELECT 1
        FROM "Comment" cm
        WHERE cm."taskId" = t."id"
          AND ${like(commentContent, pattern)}
      )
    )`
  );

  // The newest comment that mentions any keyword, for the snippet. SQLite has
  // no LATERAL join, so it's a correlated subquery, used twice below.
  const matchingComment = Prisma.sql`(
    SELECT ${commentContent}
    FROM "Comment" cm
    WHERE cm."taskId" = t."id"
      AND ${anyTerm(commentContent)}
    ORDER BY cm."createdAt" DESC
    LIMIT 1
  )`;

  const rows = await prisma.$queryRaw<MatchRow[]>`
    SELECT
      t."id",
      t."title",
      t."status",
      t."priority",
      t."dueDate",
      t."updatedAt",
      t."projectId",
      p."name" AS "projectName",
      p."color" AS "projectColor",
      p."archived" AS "projectArchived",
      t."assigneeId",
      u."name" AS "assigneeName",
      u."email" AS "assigneeEmail",
      u."avatarUrl" AS "assigneeAvatarUrl",
      ${window(DESCRIPTION)} AS "descriptionText",
      ${window(Prisma.sql`coalesce(${matchingComment}, '')`)} AS "commentText",
      ${anyTerm(Prisma.sql`t."title"`)} AS "inTitle",
      ${anyTerm(DESCRIPTION)} AS "inDescription",
      (${matchingComment} IS NOT NULL) AS "inComment",
      ${anyTerm(Prisma.sql`coalesce(p."name", '')`)} AS "inProject",
      ${anyTerm(
        Prisma.sql`(coalesce(u."name", '') || ' ' || coalesce(u."email", ''))`
      )} AS "inAssignee"
    FROM "Task" t
    LEFT JOIN "Project" p ON p."id" = t."projectId"
    LEFT JOIN "User" u ON u."id" = t."assigneeId"
    WHERE ${accessible} AND ${Prisma.join(searchable, " AND ")}
    ORDER BY
      CASE
        WHEN ${like(Prisma.sql`t."title"`, phrase)} THEN 3
        WHEN ${everyTerm(Prisma.sql`t."title"`)} THEN 2
        WHEN ${anyTerm(Prisma.sql`t."title"`)} THEN 1
        ELSE 0
      END DESC,
      t."updatedAt" DESC
    LIMIT ${MAX_SEARCH_RESULTS + 1}
  `;

  return {
    results: rows.slice(0, MAX_SEARCH_RESULTS).map((row) => toResult(row, terms)),
    hasMore: rows.length > MAX_SEARCH_RESULTS,
  };
}

/** D1 returns DateTime columns from raw SQL as text (or epoch ms), not Date. */
function toDate(value: string | number | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

function toResult(row: MatchRow, terms: string[]): SearchResult {
  // Descriptions and comments hold Tiptap HTML; a result row wants words.
  const description = toPlainText(row.descriptionText);
  const comment = toPlainText(row.commentText);

  // The task's own words come first. A comment extract is shown when that is
  // where the keywords actually are — otherwise it would explain nothing.
  const snippetSource = row.inDescription
    ? "description"
    : row.inComment && comment
      ? "comment"
      : description
        ? "description"
        : null;

  const snippet =
    snippetSource === "comment"
      ? buildSnippet(comment, terms)
      : snippetSource === "description"
        ? buildSnippet(description, terms)
        : null;

  return {
    id: row.id,
    title: row.title,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate == null ? null : toDate(row.dueDate).toISOString(),
    updatedAt: toDate(row.updatedAt).toISOString(),
    project:
      row.projectId && row.projectName !== null
        ? {
            id: row.projectId,
            name: row.projectName,
            color: asProjectColor(row.projectColor),
            archived: Boolean(row.projectArchived),
          }
        : null,
    assignee:
      row.assigneeId && row.assigneeEmail !== null
        ? {
            id: row.assigneeId,
            email: row.assigneeEmail,
            name: row.assigneeName,
            avatarUrl: row.assigneeAvatarUrl,
          }
        : null,
    snippet,
    snippetSource: snippet ? snippetSource : null,
    matched: {
      inTitle: Boolean(row.inTitle),
      inDescription: Boolean(row.inDescription),
      inComment: Boolean(row.inComment),
      inProject: Boolean(row.inProject),
      inAssignee: Boolean(row.inAssignee),
    },
  };
}
