/**
 * TaskFlow agent worker.
 *
 * Runs on the agent VM. Receives jobs (from n8n, or from TaskFlow directly),
 * and for each one: clones the repository into a fresh directory, starts
 * Claude Code headless with TaskFlow's MCP server connected as the agent, and
 * reports the outcome to TaskFlow. One job at a time — one subscription, one
 * working copy, no two runs touching the same repository at once.
 *
 *   POST /jobs     a job from the dispatcher (Authorization: Bearer
 *                  AGENT_DISPATCH_SECRET). Answers 202 once it is queued.
 *   GET  /health   { ok, busy, queued }
 *
 * Configuration: see .env.example and README.md.
 */

import http from "node:http";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { buildPrompt } from "./prompt.mjs";
import { parseClaudeOutput } from "./result.mjs";
import { killTree } from "./kill.mjs";

const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? "127.0.0.1",
  taskflowUrl: required("TASKFLOW_URL").replace(/\/$/, ""),
  dispatchSecret: required("AGENT_DISPATCH_SECRET"),
  workerSecret: required("AGENT_WORKER_SECRET"),
  agentsFile: process.env.AGENT_TOKENS_FILE ?? "agents.json",
  allowedOwners: (process.env.ALLOWED_REPO_OWNERS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
  claudeBin: process.env.CLAUDE_BIN ?? "claude",
  claudeModel: process.env.CLAUDE_MODEL?.trim() || null,
  timeoutMs: Number(process.env.JOB_TIMEOUT_MINUTES ?? 30) * 60_000,
};

/**
 * What Claude Code may do without asking. Headless runs cannot answer a
 * permission prompt, so anything not listed here is simply refused.
 */
const ALLOWED_TOOLS = (
  process.env.ALLOWED_TOOLS ??
  [
    "mcp__taskflow",
    "Read",
    "Edit",
    "Write",
    "Glob",
    "Grep",
    "Bash(git status:*)",
    "Bash(git diff:*)",
    "Bash(git log:*)",
    "Bash(git show:*)",
    "Bash(git branch:*)",
    "Bash(git checkout:*)",
    "Bash(git switch:*)",
    "Bash(git add:*)",
    "Bash(git commit:*)",
    // Pushing to anything but its own branch is stopped by GitHub branch
    // protection on the base branch, not by this list — see README.
    "Bash(git push:*)",
    "Bash(npm:*)",
    "Bash(npx:*)",
    "Bash(pnpm:*)",
    "Bash(yarn:*)",
    "Bash(node:*)",
    "Bash(ls:*)",
    "Bash(cat:*)",
    "Bash(gh pr create:*)",
    "Bash(gh pr view:*)",
  ].join(",")
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** Refused even if something above would match. */
const DISALLOWED_TOOLS = [
  "Bash(git push --force:*)",
  "Bash(git push -f:*)",
  "Bash(gh pr merge:*)",
  "Bash(gh repo delete:*)",
  "Bash(gh api:*)",
  "Bash(curl:*)",
  "Bash(wget:*)",
  "Bash(rm -rf:*)",
  "WebFetch",
  "WebSearch",
];

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`${name} is not set. See .env.example.`);
    process.exit(1);
  }
  return value;
}

/* -------------------------------------------------------------------------- */
/* Queue                                                                       */
/* -------------------------------------------------------------------------- */

const queue = [];
let busy = false;

function enqueue(job) {
  if (queue.some((queued) => queued.runId === job.runId)) return;
  queue.push(job);
  void drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length > 0) {
      const job = queue.shift();
      try {
        await runJob(job);
      } catch (error) {
        console.error(`[worker] run ${job.runId} crashed:`, error);
        await report(job.runId, {
          status: "FAILED",
          error: `Worker error: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  } finally {
    busy = false;
  }
}

/* -------------------------------------------------------------------------- */
/* One job                                                                     */
/* -------------------------------------------------------------------------- */

async function runJob(job) {
  console.log(`[worker] run ${job.runId}: task ${job.taskId} (${job.mode}) on ${job.repo.url}`);

  // A job can sit in the queue for a while; it may have been cancelled since.
  const current = await taskflow("GET", `/api/agent/runs/${job.runId}`);
  if (!current.ok) {
    console.error(
      `[worker] run ${job.runId}: could not reach TaskFlow (${current.status}) — skipping. ` +
        "Check TASKFLOW_URL and AGENT_WORKER_SECRET; re-run the task from TaskFlow once fixed."
    );
    return;
  }
  if (current.body?.status !== "QUEUED") {
    console.log(`[worker] run ${job.runId} is ${current.body?.status}, not queued — skipping`);
    return;
  }

  const token = await agentToken(job.agent.email);
  if (!token) {
    await report(job.runId, {
      status: "FAILED",
      error: `No MCP token for ${job.agent.email} on the agent VM (${config.agentsFile}).`,
    });
    return;
  }

  await report(job.runId, { status: "RUNNING" });

  // Everything for this run lives under one temporary directory, removed at
  // the end: the clone, and the MCP config holding the agent's token, which
  // sits next to the clone rather than inside it so it can never be committed.
  // realpath: on Windows the temp dir can come back in 8.3 form
  // (C:UsersADMINI~1...). Claude Code compares paths in long form, sees
  // the clone as outside its working directory and refuses every edit.
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "taskflow-agent-")));
  const repoDir = path.join(root, "repo");
  const mcpConfigPath = path.join(root, "mcp.json");

  try {
    const clone = await exec(
      "git",
      ["clone", "--branch", job.repo.baseBranch, "--single-branch", job.repo.url, repoDir],
      { cwd: root, timeoutMs: 5 * 60_000 }
    );
    if (clone.code !== 0) {
      await report(job.runId, {
        status: "FAILED",
        error: `Could not clone ${job.repo.url} at ${job.repo.baseBranch}: ${clone.stderr.slice(-1_000)}`,
      });
      return;
    }

    // Screenshots and logs the reporter attached go in a folder beside the
    // clone, never inside it, so nothing the agent does can commit them.
    const attachmentsDir = path.join(root, "attachments");
    const saved = await fetchAttachments(job, attachmentsDir);

    // Commits carry the agent's name, so the history says who made them.
    await exec("git", ["config", "user.name", `TaskFlow agent (${job.project.name})`], { cwd: repoDir });
    await exec("git", ["config", "user.email", job.agent.email], { cwd: repoDir });

    await writeFile(
      mcpConfigPath,
      JSON.stringify({
        mcpServers: {
          taskflow: {
            type: "http",
            url: `${config.taskflowUrl}/api/mcp`,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      }),
      { mode: 0o600 }
    );

    const args = [
      "-p",
      "--output-format",
      "json",
      "--mcp-config",
      mcpConfigPath,
      "--strict-mcp-config",
      // File edits inside the clone are fine; anything else must be on the
      // allow list. Nobody is there to answer a prompt, so any action that
      // would ask is denied outright.
      ...(saved.length ? ["--add-dir", attachmentsDir] : []),
      "--permission-mode",
      "acceptEdits",
      "--permission-prompts",
      "none",
      "--allowedTools",
      ...ALLOWED_TOOLS,
      "--disallowedTools",
      ...DISALLOWED_TOOLS,
    ];
    if (config.claudeModel) args.push("--model", config.claudeModel);

    // The prompt goes in on stdin: no shell quoting, no length limits.
    const run = await exec(config.claudeBin, args, {
      cwd: repoDir,
      input: buildPrompt(job, saved.map((file) => ({ ...file, path: path.join(attachmentsDir, file.name) }))),
      timeoutMs: config.timeoutMs,
    });

    if (run.timedOut) {
      await report(job.runId, {
        status: "TIMED_OUT",
        error: `Stopped after ${config.timeoutMs / 60_000} minutes.`,
      });
      return;
    }

    const outcome = parseClaudeOutput(run.stdout, run.code, run.stderr);
    console.log(`[worker] run ${job.runId}: ${outcome.status}`);
    await report(job.runId, outcome);
  } finally {
    // Retries: on Windows a just-killed process can hold a file for a moment.
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Downloads the task's attachments into `dir`. A file that cannot be fetched is
 * skipped: Claude still has the written report, and a missing screenshot should
 * not fail the run. Names are rebuilt from the id, so nothing a reporter typed
 * becomes part of a path.
 */
async function fetchAttachments(job, dir) {
  const saved = [];
  const list = Array.isArray(job.attachments) ? job.attachments.slice(0, 10) : [];
  if (!list.length) return saved;
  await mkdir(dir, { recursive: true });
  for (const [index, item] of list.entries()) {
    if (!/^[0-9a-f-]{36}$/i.test(item?.id ?? "")) continue;
    try {
      const response = await fetch(`${config.taskflowUrl}/api/agent/runs/${job.runId}/attachments/${item.id}`, {
        headers: { authorization: `Bearer ${config.workerSecret}` },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) continue;
      const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "application/pdf": "pdf", "text/plain": "txt" }[item.mimeType] ?? "bin";
      const name = `attachment-${index + 1}.${ext}`;
      await writeFile(path.join(dir, name), Buffer.from(await response.arrayBuffer()));
      saved.push({ name, original: String(item.filename ?? "").slice(0, 100), mimeType: item.mimeType });
    } catch (error) {
      console.error(`[worker] attachment ${item.id} failed:`, error);
    }
  }
  return saved;
}

/** agents.json maps each agent's email to its MCP token. Read per job. */
async function agentToken(email) {
  try {
    const map = JSON.parse(await readFile(config.agentsFile, "utf8"));
    const token = map[email.toLowerCase()] ?? map[email];
    return typeof token === "string" && token.startsWith("tf_live_") ? token : null;
  } catch {
    return null;
  }
}

async function report(runId, payload) {
  const result = await taskflow("PATCH", `/api/agent/runs/${runId}`, payload);
  if (!result.ok) {
    console.error(`[worker] report for ${runId} failed: ${result.status}`, result.body);
  }
}

/** Calls TaskFlow. Always TASKFLOW_URL — never a URL taken from a job. */
async function taskflow(method, pathname, body) {
  try {
    const response = await fetch(`${config.taskflowUrl}${pathname}`, {
      method,
      headers: {
        authorization: `Bearer ${config.workerSecret}`,
        ...(body && { "content-type": "application/json" }),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { ok: response.ok, status: response.status, body: parsed };
  } catch (error) {
    return { ok: false, status: 0, body: String(error) };
  }
}

function exec(command, args, { cwd, input, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: process.env, windowsHide: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(() => killTree(child, { force: true }), 10_000).unref();
      // Last resort: if something outside the tree still holds the pipes,
      // "close" never comes. Stop waiting rather than hang the queue.
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish({ code: child.exitCode ?? -1, stdout, stderr, timedOut });
      }, 20_000).unref();
    }, timeoutMs);

    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      finish({ code: -1, stdout, stderr: stderr + String(error), timedOut });
    });
    child.on("close", (code) => {
      finish({ code: code ?? -1, stdout, stderr, timedOut });
    });

    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

/* -------------------------------------------------------------------------- */
/* HTTP                                                                        */
/* -------------------------------------------------------------------------- */

function authorized(request) {
  const presented = Buffer.from(request.headers.authorization ?? "");
  const expected = Buffer.from(`Bearer ${config.dispatchSecret}`);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/** Returns an error message, or null when the job is acceptable. */
function validateJob(job) {
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!job || typeof job !== "object") return "body must be a JSON object";
  if (!uuid.test(job.runId ?? "")) return "runId missing";
  if (!uuid.test(job.taskId ?? "")) return "taskId missing";
  if (!["TRIAGE_ONLY", "FIX", "AUTO_MERGE"].includes(job.mode)) return "mode invalid";
  if (typeof job.agent?.email !== "string") return "agent.email missing";
  if (typeof job.project?.name !== "string") return "project.name missing";
  if (typeof job.taskUrl !== "string") return "taskUrl missing";

  const match = /^https:\/\/github\.com\/([^/]+)\/[^/]+?(\.git)?\/?$/.exec(job.repo?.url ?? "");
  if (!match) return "repo.url must be a GitHub repository URL";
  if (config.allowedOwners.length && !config.allowedOwners.includes(match[1].toLowerCase())) {
    return `repository owner ${match[1]} is not in ALLOWED_REPO_OWNERS`;
  }
  if (!/^[\w./-]+$/.test(job.repo?.baseBranch ?? "") || job.repo.baseBranch.startsWith("-")) {
    return "repo.baseBranch invalid";
  }
  return null;
}

function send(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

const server = http.createServer((request, response) => {
  if (request.method === "GET" && request.url === "/health") {
    return send(response, 200, { ok: true, busy, queued: queue.length });
  }

  if (request.method !== "POST" || request.url !== "/jobs") {
    return send(response, 404, { error: "Not found" });
  }
  if (!authorized(request)) return send(response, 401, { error: "Unauthorized" });

  let raw = "";
  request.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > 64_000) request.destroy();
  });
  request.on("end", () => {
    let job;
    try {
      job = JSON.parse(raw);
      // n8n's Webhook node wraps the incoming request; accept either shape.
      if (job && job.body && !job.runId) job = job.body;
    } catch {
      return send(response, 400, { error: "Body is not valid JSON" });
    }
    const problem = validateJob(job);
    if (problem) return send(response, 400, { error: problem });

    enqueue(job);
    send(response, 202, { queued: true, position: queue.length, busy });
  });
});

server.listen(config.port, config.host, () => {
  console.log(`[worker] listening on http://${config.host}:${config.port}`);
});
