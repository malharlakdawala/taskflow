import { appUrl } from "@/lib/email/client";
import type { AreaAgent } from "@/lib/agent/area-settings";

const AGENT_SELECT = {
  mode: true,
  engine: true,
  repoUrl: true,
  baseBranch: true,
  installCommand: true,
  lintCommand: true,
  buildCommand: true,
  testCommand: true,
  instructions: true,
  blockedPaths: true,
  maxDiffLines: true,
  agentUser: { select: { email: true } },
  escalateTo: { select: { email: true } },
} as const;

export const FORM_SELECT = {
  id: true,
  title: true,
  key: true,
  projects: {
    select: { id: true, name: true, intakeLabel: true, agentSettings: { select: AGENT_SELECT } },
    orderBy: { name: "asc" },
  },
} as const;

type AgentRow = {
  mode: AreaAgent["mode"];
  engine: AreaAgent["engine"];
  repoUrl: string;
  baseBranch: string;
  installCommand: string | null;
  lintCommand: string | null;
  buildCommand: string | null;
  testCommand: string | null;
  instructions: string | null;
  blockedPaths: unknown;
  maxDiffLines: number;
  agentUser: { email: string };
  escalateTo: { email: string } | null;
};

type FormRow = {
  id: string;
  title: string;
  key: string;
  projects: { id: string; name: string; intakeLabel: string | null; agentSettings: AgentRow | null }[];
};

/** The stored settings as the Settings screen edits them; null when the area has no agent. */
export function serializeAgent(row: AgentRow | null): AreaAgent | null {
  if (!row) return null;
  return {
    mode: row.mode,
    engine: row.engine,
    repoUrl: row.repoUrl,
    baseBranch: row.baseBranch,
    installCommand: row.installCommand ?? "",
    lintCommand: row.lintCommand ?? "",
    buildCommand: row.buildCommand ?? "",
    testCommand: row.testCommand ?? "",
    instructions: row.instructions ?? "",
    agentEmail: row.agentUser.email,
    escalateToEmail: row.escalateTo?.email ?? "",
    blockedPaths: Array.isArray(row.blockedPaths) ? row.blockedPaths.filter((p): p is string => typeof p === "string") : [],
    maxDiffLines: row.maxDiffLines,
  };
}

/** The form as the admin screen sees it, with its shareable URLs. */
export function serializeForm(form: FormRow) {
  const base = appUrl();
  return {
    id: form.id,
    title: form.title,
    formUrl: `${base}/report/${form.key}`,
    webhookUrl: `${base}/api/intake/${form.key}`,
    areas: form.projects.map((p) => ({
      projectId: p.id,
      name: p.name,
      label: p.intakeLabel ?? "",
      agent: serializeAgent(p.agentSettings),
    })),
  };
}
