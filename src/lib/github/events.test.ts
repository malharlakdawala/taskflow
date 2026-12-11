import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { classify, isDevDeployWorkflow, isDevEnvironment, repoKey, taskKeyFromPullRequest, verifySignature } from "./events";

const TASK = "0f1e2d3c-4b5a-4968-8776-655443322110";
const repository = { html_url: "https://github.com/Acme/Shop" };
const merged = (over: Record<string, unknown> = {}) => ({
  action: "closed",
  repository,
  pull_request: {
    merged: true,
    merge_commit_sha: "ABCDEF1234567890",
    html_url: "https://github.com/Acme/Shop/pull/7",
    base: { ref: "dev" },
    head: { ref: "agent/task-0f1e2d3c" },
    body: `Fixes the label. Task: https://taskflow.example.com/tasks/${TASK}`,
    ...over,
  },
});

test("signature: accepts a correct HMAC and rejects everything else", () => {
  const body = '{"a":1}';
  const good = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
  assert.equal(verifySignature("s3cret", body, good), true);
  assert.equal(verifySignature("s3cret", body + " ", good), false);
  assert.equal(verifySignature("other", body, good), false);
  assert.equal(verifySignature("s3cret", body, null), false);
  assert.equal(verifySignature("s3cret", body, "sha256=zz"), false);
  assert.equal(verifySignature("s3cret", body, good.replace("sha256=", "sha1=")), false);
  assert.equal(verifySignature("", body, good), false, "an unset secret must refuse everything");
});

test("repoKey normalises URLs", () => {
  assert.equal(repoKey("https://github.com/Acme/Shop.git"), "acme/shop");
  assert.equal(repoKey("https://github.com/acme/shop/"), "acme/shop");
  assert.equal(repoKey("https://example.com/acme/shop"), null);
  assert.equal(repoKey(null), null);
});

test("task key: body link beats branch, branch alone gives a prefix, others are not ours", () => {
  assert.deepEqual(taskKeyFromPullRequest("whatever", `see /tasks/${TASK}`), { taskId: TASK, shortId: "0f1e2d3c" });
  assert.deepEqual(taskKeyFromPullRequest("agent/task-0f1e2d3c", "no link"), { taskId: null, shortId: "0f1e2d3c" });
  assert.equal(taskKeyFromPullRequest("feature/login", "hello"), null);
  assert.equal(taskKeyFromPullRequest("agent/task-xyz", ""), null);
});

test("merged pull request becomes a merged action", () => {
  const action = classify("pull_request", merged());
  assert.equal(action.kind, "merged");
  if (action.kind !== "merged") return;
  assert.equal(action.repo, "acme/shop");
  assert.equal(action.baseRef, "dev");
  assert.equal(action.mergeSha, "abcdef1234567890");
  assert.equal(action.task?.taskId, TASK);
});

test("closed-without-merge, other actions and non-agent PRs are ignored", () => {
  assert.equal(classify("pull_request", merged({ merged: false })).kind, "ignore");
  assert.equal(classify("pull_request", { ...merged(), action: "opened" }).kind, "ignore");
  // A PR that names no ticket is not ignored here: the handler matches its URL to a run (a hosted agent may name its branch its own way).
  const unnamed = classify("pull_request", merged({ head: { ref: "devin/123-fix" }, body: "" }));
  assert.equal(unnamed.kind === "merged" && unnamed.task, null);
  assert.equal(unnamed.kind === "merged" && unnamed.prUrl, "https://github.com/Acme/Shop/pull/7");
  assert.equal(classify("pull_request", merged({ merge_commit_sha: null })).kind, "ignore");
  assert.equal(classify("push", {}).kind, "ignore");
  assert.equal(classify("pull_request", { action: "closed" }).kind, "ignore");
});

const deployed = (env: string, state = "success") => ({
  repository,
  deployment: { sha: "ABCDEF1234567890", environment: env },
  deployment_status: { state, environment: env, environment_url: "https://dev.acme.example" },
});

test("dev deployments count, production never does", () => {
  for (const env of ["dev", "Development", "staging", "Preview – shop", "dev-eu", "preview/pr-7"]) {
    assert.equal(classify("deployment_status", deployed(env)).kind, "deployed", env);
  }
  for (const env of ["production", "Production", "prod", "prod-eu", "", "live"]) {
    assert.equal(classify("deployment_status", deployed(env)).kind, "ignore", env);
  }
  assert.equal(isDevEnvironment("production-preview"), false, "anything containing prod is refused");
});

test("only successful deployments, and the url must be http(s)", () => {
  assert.equal(classify("deployment_status", deployed("dev", "pending")).kind, "ignore");
  assert.equal(classify("deployment_status", deployed("dev", "failure")).kind, "ignore");
  const ok = classify("deployment_status", deployed("dev"));
  assert.equal(ok.kind === "deployed" && ok.url, "https://dev.acme.example");
  const bad = classify("deployment_status", { ...deployed("dev"), deployment_status: { state: "success", environment: "dev", environment_url: "javascript:alert(1)" } });
  assert.equal(bad.kind === "deployed" && bad.url, null);
});

const workflowRun = (name: string, conclusion: string | null = "success", branch = "dev") => ({
  action: "completed",
  repository,
  workflow_run: { name, conclusion, head_sha: "ABCDEF1234567890", head_branch: branch },
});

test("workflow runs: a successful dev deploy counts, production and failures never do", () => {
  for (const name of ["Deploy dev", "Dev deploy", "Deploy to staging"]) assert.equal(isDevDeployWorkflow(name), true, name);
  for (const name of ["Deploy production", "Deploy prod", "Deploy dev and prod", "CI", "Lint dev", ""]) assert.equal(isDevDeployWorkflow(name), false, name);
  const ok = classify("workflow_run", workflowRun("Deploy dev"));
  assert.deepEqual(ok.kind === "deployed" && [ok.sha, ok.branch, ok.url], ["abcdef1234567890", "dev", null]);
  assert.equal(classify("workflow_run", workflowRun("Deploy dev", "failure")).kind, "ignore");
  assert.equal(classify("workflow_run", workflowRun("Deploy dev", null)).kind, "ignore");
  assert.equal(classify("workflow_run", { ...workflowRun("Deploy dev"), action: "requested" }).kind, "ignore");
  assert.equal(classify("workflow_run", workflowRun("Deploy production")).kind, "ignore");
});
