/**
 * Coding-agent settings for one report-form area (a project), as the Settings
 * screen edits them. Pure, so it can be tested without a database or browser.
 * The server still validates everything again (src/app/api/projects/[id]/agent).
 */

export type AgentMode = "OFF" | "TRIAGE_ONLY" | "FIX" | "AUTO_MERGE";
export type AgentEngine = "CLAUDE_WORKER" | "DEVIN";

export interface AreaAgent {
  mode: AgentMode;
  /** Who does the work: our Claude worker on the VM, or Devin through its API. */
  engine: AgentEngine;
  repoUrl: string;
  baseBranch: string;
  installCommand: string;
  lintCommand: string;
  buildCommand: string;
  testCommand: string;
  instructions: string;
  agentEmail: string;
  escalateToEmail: string;
  blockedPaths: string[];
  maxDiffLines: number;
}

/** A new area starts watching only: it triages and hands over, and never changes code. */
export function blankAgent(defaults: { agentEmail?: string; escalateToEmail?: string } = {}): AreaAgent {
  return {
    mode: "TRIAGE_ONLY",
    engine: "DEVIN",
    repoUrl: "",
    baseBranch: "dev",
    installCommand: "",
    lintCommand: "",
    buildCommand: "",
    testCommand: "",
    instructions: "",
    agentEmail: defaults.agentEmail ?? "",
    escalateToEmail: defaults.escalateToEmail ?? "",
    blockedPaths: [],
    maxDiffLines: 200,
  };
}

/**
 * Settings for a new product that lives in a repo another area already uses:
 * everything is copied except the notes (those say which part of the repo the
 * product is) and the mode, which always restarts at triage-only so a new area
 * has to be promoted on purpose.
 */
export function inheritFrom(source: AreaAgent): AreaAgent {
  return { ...source, mode: "TRIAGE_ONLY", instructions: "", blockedPaths: [...source.blockedPaths] };
}

const GITHUB_REPO = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+?(\.git)?\/?$/;

/** What is wrong with a draft, or null when it can be saved. Mirrors the server's rules. */
export function draftProblem(draft: AreaAgent): string | null {
  if (draft.mode === "OFF") return null;
  if (!GITHUB_REPO.test(draft.repoUrl.trim())) return "Enter the GitHub repository, e.g. https://github.com/org/repo";
  if (!draft.baseBranch.trim()) return "Enter the branch the agent should branch from";
  if (/^(main|master|production|prod)$/i.test(draft.baseBranch.trim()) && draft.mode !== "TRIAGE_ONLY") {
    return "Use a dev branch, not production: the agent opens pull requests against this branch";
  }
  if (!draft.agentEmail.trim()) return "Choose the agent account";
  return null;
}

/** The body PUT /api/projects/:id/agent expects. */
export function toRequest(draft: AreaAgent) {
  const text = (value: string) => value.trim() || null;
  return {
    agentEmail: draft.agentEmail.trim(),
    mode: draft.mode,
    engine: draft.engine,
    repoUrl: draft.repoUrl.trim(),
    baseBranch: draft.baseBranch.trim(),
    installCommand: text(draft.installCommand),
    lintCommand: text(draft.lintCommand),
    buildCommand: text(draft.buildCommand),
    testCommand: text(draft.testCommand),
    instructions: text(draft.instructions),
    escalateToEmail: text(draft.escalateToEmail),
    blockedPaths: draft.blockedPaths,
    maxDiffLines: draft.maxDiffLines,
  };
}
