import { FINAL_STATUSES } from "./prompt.mjs";

/**
 * Turns Claude Code's `--output-format json` output into a TaskFlow run
 * report: { status, summary?, error?, branch?, prUrl?, costUsd? }.
 *
 * Claude Code prints one JSON object: { type: "result", subtype, is_error,
 * result, total_cost_usd, ... }. `result` is the final message text, which the
 * prompt asks to end with a fenced json block carrying the outcome.
 */

const LIMIT_PATTERN = /usage limit|limit reached|rate limit|resets at|out of (extra )?usage/i;

export function parseClaudeOutput(stdout, exitCode, stderr = "") {
  let envelope = null;
  try {
    // Some versions print log lines first; the result object is the last line.
    const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
    envelope = JSON.parse(lines[lines.length - 1] ?? "");
  } catch {
    envelope = null;
  }

  const text = typeof envelope?.result === "string" ? envelope.result : "";
  const costUsd =
    typeof envelope?.total_cost_usd === "number" ? envelope.total_cost_usd : undefined;

  if (!envelope || envelope.is_error || exitCode !== 0) {
    const detail = (text || stderr || stdout || `exit code ${exitCode}`).trim().slice(-2_000);
    if (LIMIT_PATTERN.test(detail)) {
      return { status: "LIMIT_REACHED", error: detail, costUsd };
    }
    return { status: "FAILED", error: `Claude Code did not finish: ${detail}`, costUsd };
  }

  const outcome = lastJsonBlock(text);
  if (!outcome || !FINAL_STATUSES.includes(outcome.status)) {
    return {
      status: "FAILED",
      error: "Claude Code finished without reporting an outcome.",
      summary: text.slice(-2_000) || undefined,
      costUsd,
    };
  }

  return {
    status: outcome.status,
    summary: str(outcome.summary),
    branch: str(outcome.branch),
    prUrl: url(outcome.pr_url),
    costUsd,
  };
}

function lastJsonBlock(text) {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/g)];
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      const value = JSON.parse(blocks[i][1]);
      if (value && typeof value === "object") return value;
    } catch {
      // Try the one before.
    }
  }
  return null;
}

function str(value) {
  return typeof value === "string" && value.trim() && value !== "null"
    ? value.trim().slice(0, 20_000)
    : undefined;
}

function url(value) {
  const text = str(value);
  if (!text) return undefined;
  try {
    const parsed = new URL(text);
    return parsed.protocol === "https:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}
