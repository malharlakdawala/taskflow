import type { z } from "zod";
import type { AppUser } from "@/lib/auth";

/**
 * MCP wants JSON Schema to advertise a tool; the handler wants a parser to
 * trust its input. Both are declared, and the endpoint runs `schema` over the
 * arguments before `run` ever sees them — so the cast at the top of each
 * handler is describing what validation already guaranteed.
 */
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  schema: z.ZodType;
  run: (args: unknown, actor: AppUser) => Promise<unknown>;
}

export const str = (description: string) => ({ type: "string", description });
export const enumOf = (values: readonly string[], description: string) => ({
  type: "string",
  enum: [...values],
  description,
});

export const object = (
  properties: Record<string, unknown>,
  required: string[] = []
) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
});

/** A failure the caller can act on, rendered as an MCP tool error. */
export class McpToolError extends Error {}
