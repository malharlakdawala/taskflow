import type { z } from "zod";
import type { McpTool } from "./tools";

/**
 * Agents often guess an argument's name rather than read the schema: in
 * practice get_task/update_task were called with `taskId` or `id` instead of
 * `task_id` and failed with a bare "Invalid input". Before validation, rename
 * the guesses we can map unambiguously:
 *
 * - the camelCase form of a snake_case parameter (`taskId` → `task_id`);
 * - a bare `id`, when the tool has exactly one `*_id` parameter.
 *
 * The real name always wins: an alias never overwrites a key that is present.
 */
export function normalizeArguments(tool: McpTool, raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const props = Object.keys(
    ((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {})
  );
  const args: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  const rename = (alias: string, name: string) => {
    if (alias === name || props.includes(alias)) return;
    if (alias in args && !(name in args)) {
      args[name] = args[alias];
      delete args[alias];
    }
  };

  for (const name of props) {
    if (name.includes("_")) {
      rename(name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), name);
    }
  }
  const idParams = props.filter((name) => name.endsWith("_id"));
  if (idParams.length === 1) rename("id", idParams[0]);

  return args;
}

/** Turns validation issues into a message an agent can act on. */
export function describeIssues(tool: McpTool, raw: unknown, issues: z.core.$ZodIssue[]): string {
  const props =
    (tool.inputSchema as { properties?: Record<string, { description?: string }> }).properties ?? {};
  const given = raw && typeof raw === "object" ? Object.keys(raw) : [];

  return issues
    .map((issue) => {
      const key = issue.path.join(".");
      if (!key) return `arguments: ${issue.message}`;
      const about = props[key]?.description ? ` (${props[key].description})` : "";
      const input = (issue as { input?: unknown }).input;
      if (issue.code === "invalid_type" && input === undefined) {
        const sent = given.length ? `; you sent ${given.map((k) => `"${k}"`).join(", ")}` : "";
        return `missing required argument "${key}"${about}${sent}`;
      }
      if (issue.code === "invalid_format" && (issue as { format?: string }).format === "uuid") {
        return `"${key}" must be a UUID${about}, e.g. the id returned by list_tasks`;
      }
      return `"${key}"${about}: ${issue.message}`;
    })
    .join("; ");
}
