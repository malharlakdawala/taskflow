/**
 * Prints fresh secrets for the coding-agent setup, and the exact commands that
 * install them. Nothing is written to disk and nothing is sent anywhere: copy
 * what you need, then close the terminal.
 *
 *   npm run agent:secrets -- --dispatch-url https://agent.example.com/webhook/agent-job
 *
 * Three secrets, kept separate on purpose so one leak cannot be used as another:
 *   AGENT_DISPATCH_SECRET   TaskFlow  → VM   (a job really came from TaskFlow)
 *   AGENT_WORKER_SECRET     VM → TaskFlow    (a result really came from the VM)
 *   GITHUB_WEBHOOK_SECRET   GitHub → TaskFlow (an event really came from GitHub)
 */
import { randomBytes } from "node:crypto";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
};
const secret = () => randomBytes(32).toString("hex");
const dispatch = secret(), worker = secret(), github = secret();
const url = arg("dispatch-url") ?? "<your n8n webhook or worker /jobs URL>";

console.log(`
=== Secrets (shown once) ===
AGENT_DISPATCH_SECRET=${dispatch}
AGENT_WORKER_SECRET=${worker}
GITHUB_WEBHOOK_SECRET=${github}

=== 1. TaskFlow (Cloudflare Workers). Run in the taskflow repo; each prompts for the value ===
npx wrangler secret put AGENT_DISPATCH_URL        # ${url}
npx wrangler secret put AGENT_DISPATCH_SECRET     # the AGENT_DISPATCH_SECRET above
npx wrangler secret put AGENT_WORKER_SECRET       # the AGENT_WORKER_SECRET above
npx wrangler secret put GITHUB_WEBHOOK_SECRET     # the GITHUB_WEBHOOK_SECRET above

=== 2. The VM: /opt/taskflow-agent-worker/.env ===
TASKFLOW_URL=https://<your taskflow host>
AGENT_DISPATCH_SECRET=${dispatch}
AGENT_WORKER_SECRET=${worker}
ALLOWED_REPO_OWNERS=<github org or user that owns the client repos>

=== 3. Each client repository: Settings → Webhooks → Add webhook ===
Payload URL:  https://<your taskflow host>/api/github/webhook
Content type: application/json
Secret:       the GITHUB_WEBHOOK_SECRET above
Events:       "Pull requests" and "Deployment statuses"
`);
