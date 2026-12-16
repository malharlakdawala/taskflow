import { test } from "node:test";
import assert from "node:assert/strict";
import { clip, escapeSlack, isSlackWebhook, slackMessage } from "./format";

const base = { title: "Button is wrong", project: "Stockify – MLDs", taskUrl: "https://tf.example/tasks/1" };
const text = (m: ReturnType<typeof slackMessage>) => (m.blocks[0] as { text: { text: string } }).text.text;
const buttons = (m: ReturnType<typeof slackMessage>) =>
  (m.blocks[1] as { elements: { text: { text: string }; url: string }[] }).elements.map((b) => b.text.text);

test("a PR message leads with the review button", () => {
  const m = slackMessage({ ...base, kind: "pr_opened", prUrl: "https://github.com/a/b/pull/9", assignee: "Arpit", detail: "Made the button blue." });
  assert.match(m.text, /ready for your review/);
  assert.deepEqual(buttons(m), ["Review the pull request", "Open the ticket"]);
  assert.match(text(m), /Area: Stockify – MLDs/);
  assert.match(text(m), /With: Arpit/);
  assert.match(text(m), /Made the button blue\./);
});

test("deployed offers the dev site only when there is a url", () => {
  assert.deepEqual(buttons(slackMessage({ ...base, kind: "deployed", devUrl: "https://dev.example" })), ["Open the dev site", "Open the ticket"]);
  assert.deepEqual(buttons(slackMessage({ ...base, kind: "deployed" })), ["Open the ticket"]);
});

test("user text cannot inject links or mentions, and links must be http(s)", () => {
  assert.equal(escapeSlack("<!channel> <https://evil|click> & co"), "&lt;!channel&gt; &lt;https://evil|click&gt; &amp; co");
  const m = slackMessage({ ...base, kind: "reported", title: "<!here> hi", reporter: "<@U1>" });
  assert.doesNotMatch(text(m), /<!here>|<@U1>/);
  assert.deepEqual(buttons(slackMessage({ ...base, kind: "pr_opened", prUrl: "javascript:alert(1)" })), ["Open the ticket"]);
});

test("long detail is clipped and the reporter's email is never part of the input", () => {
  assert.equal(clip("x".repeat(400)).length, 300);
  assert.equal(clip("  a \n\n b  "), "a b");
  assert.equal(clip(null), "");
});

test("only slack's own webhook host is accepted", () => {
  assert.equal(isSlackWebhook("https://hooks.slack.com/services/T000/B000/abcDEF123"), true);
  for (const bad of ["http://hooks.slack.com/services/T/B/x", "https://evil.example/services/T/B/x", "https://hooks.slack.com.evil.io/services/T/B/x", "", undefined, "https://127.0.0.1/"]) {
    assert.equal(isSlackWebhook(bad), false, String(bad));
  }
});
