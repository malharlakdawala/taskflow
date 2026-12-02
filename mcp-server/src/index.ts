#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

// MCP clients launch this server from an arbitrary working directory, so the
// .env file has to be resolved relative to the script rather than to cwd.
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../.env"), quiet: true });

/**
 * A stdio bridge to TaskFlow's hosted MCP endpoint (/api/mcp), for clients
 * that only speak stdio.
 *
 * It used to query Postgres directly. TaskFlow's data now lives in Cloudflare
 * D1, which has no network connection string, and going through the hosted
 * endpoint is better anyway: calls run as the token's owner through the same
 * code as the web app, so permissions, validation and notifications all apply.
 * Tools are listed from the endpoint, so the two can't drift apart.
 */

const TASKFLOW_URL = (process.env.TASKFLOW_URL ?? "https://taskflow.coldocean.io").replace(/\/$/, "");
const TASKFLOW_TOKEN = process.env.TASKFLOW_TOKEN;
if (!TASKFLOW_TOKEN) {
  console.error(
    "TASKFLOW_TOKEN is not set. Create a personal access token in TaskFlow " +
      "(Settings → MCP), then put it in mcp-server/.env — see .env.example."
  );
  process.exit(1);
}

const remote = new Client({ name: "taskflow-stdio-bridge", version: "2.0.0" });
await remote.connect(
  new StreamableHTTPClientTransport(new URL(`${TASKFLOW_URL}/api/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${TASKFLOW_TOKEN}` } },
  })
);

const server = new Server(
  { name: "todo-mcp-server", version: "2.0.0" },
  { capabilities: { tools: {} } }
);
server.setRequestHandler(ListToolsRequestSchema, (request) => remote.listTools(request.params));
server.setRequestHandler(CallToolRequestSchema, (request) => remote.callTool(request.params));

await server.connect(new StdioServerTransport());
