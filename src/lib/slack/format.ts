/**
 * Slack messages for a ticket's life: reported, agent working, PR to review,
 * handed over, merged, ready to verify, done. Pure (no database, no network),
 * so the wording is testable. src/lib/slack/notify.ts looks the ticket up and
 * sends it.
 *
 * Only what a teammate needs to act: the title, the area, who has it, and the
 * agent's own short summary. Never the reporter's email, the full description
 * or attachments: Slack is a wider audience than the ticket.
 */

export type SlackKind =
  | "reported"
  | "working"
  | "pr_opened"
  | "handed_over"
  | "needs_info"
  | "failed"
  | "merged"
  | "deployed"
  | "done";

export interface SlackInput {
  kind: SlackKind;
  title: string;
  project: string;
  taskUrl: string;
  /** Who has the ticket now, by name. */
  assignee?: string | null;
  /** The reporter's name, if they gave one. */
  reporter?: string | null;
  prUrl?: string | null;
  devUrl?: string | null;
  /** The agent's own summary or the failure reason. */
  detail?: string | null;
}

/** Slack's mrkdwn treats & < > as markup; user text must not inject links or mentions. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function clip(text: string | null | undefined, max = 300): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

const HEADLINE: Record<SlackKind, string> = {
  reported: "New issue reported",
  working: "The agent is working on it",
  pr_opened: "Pull request ready for your review",
  handed_over: "Handed over to a person",
  needs_info: "Waiting for the reporter's answer",
  failed: "The agent could not finish this",
  merged: "Pull request merged; waiting for the dev deploy",
  deployed: "On the dev site: please verify",
  done: "Done and the client has been told",
};

export function slackMessage(input: SlackInput) {
  const title = escapeSlack(clip(input.title, 150));
  const lines = [`*${HEADLINE[input.kind]}*`, `<${input.taskUrl}|${title}>`];

  const facts = [`Area: ${escapeSlack(input.project)}`];
  if (input.reporter) facts.push(`From: ${escapeSlack(clip(input.reporter, 60))}`);
  if (input.assignee) facts.push(`With: ${escapeSlack(clip(input.assignee, 60))}`);
  lines.push(facts.join("  ·  "));

  const detail = clip(input.detail);
  if (detail) lines.push(escapeSlack(detail));

  const buttons: { text: string; url: string }[] = [];
  if (input.kind === "pr_opened" && input.prUrl) buttons.push({ text: "Review the pull request", url: input.prUrl });
  if (input.kind === "deployed" && input.devUrl) buttons.push({ text: "Open the dev site", url: input.devUrl });
  if (input.kind === "merged" && input.prUrl) buttons.push({ text: "Pull request", url: input.prUrl });
  buttons.push({ text: "Open the ticket", url: input.taskUrl });

  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
    {
      type: "actions",
      elements: buttons
        .filter((b) => /^https?:\/\//i.test(b.url))
        .map((b) => ({ type: "button", text: { type: "plain_text", text: b.text }, url: b.url })),
    },
  ];

  // `text` is the fallback shown in notifications.
  return { text: `${HEADLINE[input.kind]}: ${clip(input.title, 100)}`, blocks };
}

/** Only Slack's own incoming-webhook host is ever called, so a bad setting cannot point this at an internal address. */
export function isSlackWebhook(url: string | undefined | null): url is string {
  return /^https:\/\/hooks\.slack\.com\/(services|workflows)\/[\w/-]+$/.test((url ?? "").trim());
}
