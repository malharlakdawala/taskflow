# Slack updates

TaskFlow posts a short message to one Slack channel as a client's report moves through the pipeline:

| Message | When |
|---|---|
| New issue reported | A client submits the form or webhook and the ticket has an owner |
| Claude is working on it | The agent starts its run |
| Pull request ready for your review | The agent opened a PR (button: **Review the pull request**) |
| Handed over to a person | The agent triaged it and gave it to a teammate, with its summary |
| Waiting for the reporter's answer | The agent asked the client a question |
| The agent could not finish this | The run failed, timed out or hit its limit |
| Pull request merged | The PR reached the base branch; waiting for the dev deploy |
| On the dev site: please verify | The merge is deployed to dev (button: **Open the dev site** when a URL is known) |
| Done | A person moved the ticket to Done and the client was told |

Each message has the title (linked to the ticket), the area, who has it, and the agent's own short summary. It never includes the reporter's email, the full description or attachments.

## Set up

1. In Slack: **Apps → Incoming Webhooks** (or create a Slack app with Incoming Webhooks on), add it to the channel (for example `#taskflow-agent`), and copy the webhook URL.
2. Store it as a secret on the live worker. It is a credential: anyone with it can post to the channel.
   ```
   npx wrangler secret put SLACK_WEBHOOK_URL
   ```
3. For local runs put `SLACK_WEBHOOK_URL=...` in the environment of `next dev`.

Unset, Slack is simply off. Only `https://hooks.slack.com/services/...` URLs are accepted, a failing or slow Slack never delays or breaks a ticket (4 second timeout, errors are logged), and message text is escaped so a report cannot mention `@channel` or inject links.

One channel for everything; per-product channels are a possible later step.
