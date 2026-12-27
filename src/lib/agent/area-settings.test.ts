import { test } from "node:test";
import assert from "node:assert/strict";
import { blankAgent, draftProblem, inheritFrom, toRequest } from "./area-settings";

const mld = {
  ...blankAgent({ agentEmail: "claude@acme.io", escalateToEmail: "lead@acme.io" }),
  mode: "FIX" as const,
  repoUrl: "https://github.com/acme/products",
  lintCommand: "npm run lint",
  instructions: "MLD pages live under src/app/mlds",
  blockedPaths: [".env*"],
};

test("a new product in the same repo inherits the setup but restarts at triage-only", () => {
  const next = inheritFrom(mld);
  assert.equal(next.repoUrl, mld.repoUrl);
  assert.equal(next.lintCommand, "npm run lint");
  assert.equal(next.agentEmail, "claude@acme.io");
  assert.equal(next.mode, "TRIAGE_ONLY", "must be promoted on purpose");
  assert.equal(next.instructions, "", "notes are per product");
  next.blockedPaths.push("x");
  assert.deepEqual(mld.blockedPaths, [".env*"], "the copy is independent of the source");
});

test("a draft needs a GitHub repo, a branch and an agent unless the area is off", () => {
  assert.equal(draftProblem({ ...mld }), null);
  assert.match(draftProblem({ ...mld, repoUrl: "https://gitlab.com/a/b" }) ?? "", /GitHub/);
  assert.match(draftProblem({ ...mld, baseBranch: " " }) ?? "", /branch/);
  assert.match(draftProblem({ ...mld, agentEmail: "" }) ?? "", /agent account/);
  assert.equal(draftProblem({ ...mld, mode: "OFF", repoUrl: "" }), null);
});

test("fixing against a production branch is refused, watching it is fine", () => {
  assert.match(draftProblem({ ...mld, baseBranch: "main" }) ?? "", /not production/);
  assert.match(draftProblem({ ...mld, baseBranch: "Production", mode: "AUTO_MERGE" }) ?? "", /not production/);
  assert.equal(draftProblem({ ...mld, baseBranch: "main", mode: "TRIAGE_ONLY" }), null);
});

test("a new area defaults to Devin, and the engine is part of the request and of a copy", () => {
  assert.equal(blankAgent().engine, "DEVIN");
  assert.equal(toRequest({ ...mld, engine: "CLAUDE_WORKER" }).engine, "CLAUDE_WORKER");
  assert.equal(inheritFrom({ ...mld, engine: "CLAUDE_WORKER" }).engine, "CLAUDE_WORKER");
});

test("the request trims text and turns blanks into null", () => {
  const body = toRequest({ ...mld, repoUrl: " https://github.com/acme/products ", testCommand: "  ", escalateToEmail: "" });
  assert.equal(body.repoUrl, "https://github.com/acme/products");
  assert.equal(body.testCommand, null);
  assert.equal(body.escalateToEmail, null);
  assert.equal(body.lintCommand, "npm run lint");
});
