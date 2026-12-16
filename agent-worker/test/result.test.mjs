import { test } from "node:test";
import assert from "node:assert/strict";
import { parseClaudeOutput } from "../src/result.mjs";
import { buildPrompt } from "../src/prompt.mjs";

const envelope = (fields) => JSON.stringify({ type: "result", subtype: "success", ...fields });

test("reads the outcome block from a successful run", () => {
  const stdout = envelope({
    is_error: false,
    total_cost_usd: 0.42,
    result:
      "Done.\n```json\n" +
      JSON.stringify({
        status: "PR_OPENED",
        summary: "Fixed the label.",
        branch: "agent/task-1234abcd",
        pr_url: "https://github.com/org/repo/pull/7",
      }) +
      "\n```",
  });
  assert.deepEqual(parseClaudeOutput(stdout, 0), {
    status: "PR_OPENED",
    summary: "Fixed the label.",
    branch: "agent/task-1234abcd",
    prUrl: "https://github.com/org/repo/pull/7",
    costUsd: 0.42,
  });
});

test("uses the last json block and ignores nulls", () => {
  const stdout = envelope({
    is_error: false,
    result:
      '```json\n{"status":"FAILED"}\n```\nthen\n```json\n{"status":"TRIAGED","summary":"Minor bug","branch":null,"pr_url":"null"}\n```',
  });
  const report = parseClaudeOutput(stdout, 0);
  assert.equal(report.status, "TRIAGED");
  assert.equal(report.branch, undefined);
  assert.equal(report.prUrl, undefined);
});

test("a run without an outcome block is a failure", () => {
  const report = parseClaudeOutput(envelope({ is_error: false, result: "All good!" }), 0);
  assert.equal(report.status, "FAILED");
});

test("an unknown status is a failure", () => {
  const stdout = envelope({ is_error: false, result: '```json\n{"status":"MERGED"}\n```' });
  assert.equal(parseClaudeOutput(stdout, 0).status, "FAILED");
});

test("the usage limit is recognised", () => {
  const stdout = envelope({ is_error: true, result: "Claude usage limit reached. Your limit resets at 5pm." });
  assert.equal(parseClaudeOutput(stdout, 1).status, "LIMIT_REACHED");
});

test("garbage output is a failure, not a crash", () => {
  const report = parseClaudeOutput("not json at all", 1, "boom");
  assert.equal(report.status, "FAILED");
  assert.match(report.error, /boom/);
});

test("a non-https PR url is dropped", () => {
  const stdout = envelope({
    is_error: false,
    result: '```json\n{"status":"PR_OPENED","pr_url":"javascript:alert(1)"}\n```',
  });
  assert.equal(parseClaudeOutput(stdout, 0).prUrl, undefined);
});

const job = {
  runId: "11111111-1111-1111-1111-111111111111",
  taskId: "22222222-2222-2222-2222-222222222222",
  taskUrl: "https://taskflow.example.com/tasks/22222222-2222-2222-2222-222222222222",
  mode: "FIX",
  project: { name: "Demo" },
  agent: { email: "agent@example.com" },
  repo: { url: "https://github.com/org/repo", baseBranch: "dev" },
};

test("shadow mode stops after triage", () => {
  const prompt = buildPrompt({ ...job, mode: "TRIAGE_ONLY" });
  assert.match(prompt, /TRIAGE_ONLY \(shadow\) mode/);
  assert.doesNotMatch(prompt, /Step 3/);
});

test("fix mode includes the fix steps and the branch name", () => {
  const prompt = buildPrompt(job);
  assert.match(prompt, /Step 3/);
  assert.match(prompt, /agent\/task-22222222/);
  assert.match(prompt, /gh pr create --base dev/);
});
