import { test } from "node:test";
import assert from "node:assert/strict";
import { HANDOVER_TEXT, handoverTextFor } from "./messages";

test("every outcome that gives the ticket to a person tells the client the same plain thing", () => {
  for (const status of ["TRIAGED", "ESCALATED", "FAILED", "TIMED_OUT"]) assert.equal(handoverTextFor(status), HANDOVER_TEXT, status);
});

test("outcomes that keep it with the agent, or have their own message, say nothing here", () => {
  for (const status of ["RUNNING", "PR_OPENED", "NEEDS_INFO", "LIMIT_REACHED", "CANCELLED", ""]) assert.equal(handoverTextFor(status), null, status);
});

test("the message is for a client: no agent, failure or escalation wording", () => {
  assert.doesNotMatch(HANDOVER_TEXT, /agent|claude|escalat|fail|error|timed/i);
});
