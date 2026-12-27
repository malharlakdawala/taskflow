import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pure logic for GitHub's webhooks: no database, no network, so it can be
 * tested on its own. src/lib/github/handle.ts does the writing.
 *
 * Three events matter to a ticket the agent fixed (the third, workflow_run, is
 * for repos whose dev deploy is a GitHub Actions workflow that records no
 * Deployment, e.g. one called "Deploy dev"):
 *   pull_request (closed and merged)  → the PR reached the base branch
 *   deployment_status (success)       → that commit is live on the dev site
 * Together they let TaskFlow tell the client "the fix is on our test site and
 * being verified" without a person relaying it, while a person still approves
 * the PR and verifies the result.
 */

/** True when `signature` is GitHub's HMAC-SHA256 of the raw body under `secret`. */
export function verifySignature(secret: string, rawBody: string, signature: string | null): boolean {
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  let presented: Buffer;
  try {
    presented = Buffer.from(signature.slice("sha256=".length), "hex");
  } catch {
    return false;
  }
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/** https://github.com/Org/Repo(.git)(/) in any case, down to "org/repo". */
export function repoKey(url: string | null | undefined): string | null {
  const match = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url ?? "");
  return match ? `${match[1]}/${match[2]}`.toLowerCase() : null;
}

/**
 * Which ticket a pull request is for. The agent names its branch
 * `agent/task-<first 8 of the task id>` and puts the task link in the PR body
 * (agent-worker/src/prompt.mjs), so either identifies it. A full task id in the
 * body wins; the branch gives a prefix to look up.
 */
export function taskKeyFromPullRequest(headRef: string | null | undefined, body: string | null | undefined) {
  const full = /\/tasks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(body ?? "");
  if (full) return { taskId: full[1].toLowerCase(), shortId: full[1].slice(0, 8).toLowerCase() };
  const branch = /^agent\/task-([0-9a-f]{8})$/i.exec(headRef ?? "");
  if (branch) return { taskId: null, shortId: branch[1].toLowerCase() };
  return null;
}

export type GithubAction =
  | {
      kind: "merged";
      repo: string;
      baseRef: string;
      prUrl: string;
      mergeSha: string;
      /** From the branch name or the PR body; null when neither names a ticket, and the PR's URL is then matched to a run. */
      task: { taskId: string | null; shortId: string } | null;
    }
  | { kind: "deployed"; repo: string; sha: string; environment: string; url: string | null; branch: string | null }
  | { kind: "ignore"; reason: string };

/** Environments that count as the dev site. Production is never one of them. */
export const DEV_ENVIRONMENTS = (process.env.GITHUB_DEV_ENVIRONMENTS ?? "dev,development,staging,preview,test")
  .split(",")
  .map((name) => name.trim().toLowerCase())
  .filter(Boolean);

export function isDevEnvironment(environment: string | null | undefined): boolean {
  const name = (environment ?? "").trim().toLowerCase();
  if (!name || /prod/.test(name)) return false;
  // "Preview – my-project" (Vercel) and "dev-eu" style names still count.
  return DEV_ENVIRONMENTS.some((dev) => name === dev || name.startsWith(`${dev}-`) || name.startsWith(`${dev} `) || name.startsWith(`${dev}/`));
}

/** A workflow that deploys the dev site: "Deploy dev", "Dev deploy", "Deploy to staging". Never one that mentions prod. */
export function isDevDeployWorkflow(name: string | null | undefined): boolean {
  const text = (name ?? "").trim().toLowerCase();
  if (!text || /prod|live/.test(text)) return false;
  return /deploy/.test(text) && /\b(dev|development|staging|preview|test)\b/.test(text);
}

/** The parts of GitHub's payloads this code reads. Everything may be absent: the body is untrusted until read. */
interface Payload {
  action?: string;
  repository?: { html_url?: string; clone_url?: string };
  pull_request?: {
    merged?: boolean;
    merge_commit_sha?: string | null;
    html_url?: string;
    base?: { ref?: string };
    head?: { ref?: string };
    body?: string | null;
  };
  deployment?: { sha?: string; environment?: string };
  workflow_run?: { name?: string; conclusion?: string | null; head_sha?: string; head_branch?: string | null; html_url?: string };
  deployment_status?: { state?: string; environment?: string; environment_url?: string; target_url?: string };
}

/** Turns a webhook delivery into the one thing TaskFlow should do about it, if any. */
export function classify(event: string | null, body: unknown): GithubAction {
  const payload = (body && typeof body === "object" ? body : {}) as Payload;
  const repo = repoKey(payload?.repository?.html_url ?? payload?.repository?.clone_url);
  if (!repo) return { kind: "ignore", reason: "no repository" };

  if (event === "pull_request") {
    const pr = payload.pull_request;
    if (!pr || payload.action !== "closed" || !pr.merged) return { kind: "ignore", reason: "not a merge" };
    const task = taskKeyFromPullRequest(pr.head?.ref, pr.body);
    if (typeof pr.merge_commit_sha !== "string" || !pr.merge_commit_sha) return { kind: "ignore", reason: "no merge commit" };
    return {
      kind: "merged",
      repo,
      baseRef: String(pr.base?.ref ?? ""),
      prUrl: String(pr.html_url ?? ""),
      mergeSha: pr.merge_commit_sha.toLowerCase(),
      task: task ? { taskId: task.taskId, shortId: task.shortId } : null,
    };
  }

  if (event === "deployment_status") {
    const status = payload.deployment_status;
    if (!status || status.state !== "success") return { kind: "ignore", reason: "deployment not successful" };
    const environment = String(status.environment ?? payload.deployment?.environment ?? "");
    if (!isDevEnvironment(environment)) return { kind: "ignore", reason: `environment "${environment}" is not a dev environment` };
    const sha = String(payload.deployment?.sha ?? "").toLowerCase();
    if (!sha) return { kind: "ignore", reason: "no commit" };
    const url = String(status.environment_url ?? status.target_url ?? "");
    return { kind: "deployed", repo, sha, environment, url: /^https?:\/\//i.test(url) ? url : null, branch: null };
  }

  if (event === "workflow_run") {
    const run = payload.workflow_run;
    if (!run || payload.action !== "completed" || run.conclusion !== "success") return { kind: "ignore", reason: "workflow did not succeed" };
    if (!isDevDeployWorkflow(run.name)) return { kind: "ignore", reason: `workflow "${run.name ?? ""}" is not a dev deploy` };
    const sha = String(run.head_sha ?? "").toLowerCase();
    if (!sha) return { kind: "ignore", reason: "no commit" };
    return { kind: "deployed", repo, sha, environment: "dev", url: null, branch: run.head_branch ?? null };
  }

  return { kind: "ignore", reason: `event "${event}" is not handled` };
}
