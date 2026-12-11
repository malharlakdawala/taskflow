"use client";

import { useState } from "react";
import { Bot, ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { notify } from "@/lib/notify";
import { blankAgent, draftProblem, inheritFrom, toRequest, type AgentEngine, type AgentMode, type AreaAgent } from "@/lib/agent/area-settings";

export interface Account { email: string; name: string | null }
export interface AreaOption { projectId: string; name: string; agent: AreaAgent | null }

const MODES: { value: AgentMode; label: string; hint: string }[] = [
  { value: "OFF", label: "Off", hint: "Reports go to a person; no agent." },
  { value: "TRIAGE_ONLY", label: "Triage only", hint: "The agent reads the report, labels it and hands it over. It never changes code." },
  { value: "FIX", label: "Fix", hint: "Small, safe fixes become a pull request for a person to approve. Anything else is handed over." },
  { value: "AUTO_MERGE", label: "Fix and merge", hint: "Like Fix, but safe changes may merge without waiting. Use only once Fix has been reliable." },
];

const ENGINES: { value: AgentEngine; label: string; hint: string }[] = [
  { value: "DEVIN", label: "Devin (hosted agent)", hint: "Devin works in its own sandbox through its API. It needs access to this repository in Devin's GitHub connection." },
  { value: "CLAUDE_WORKER", label: "Claude agent on our VM", hint: "Our own worker runs Claude Code on the agent VM, using the credentials set up there." },
];

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

/**
 * One area's coding-agent setup: the repository, branch, checks and mode.
 * Turning on a new product is: tick it on the form, open this panel, copy the
 * setup from a sibling product in the same repo (or fill it in), and save.
 * Everything else (routing, the client updates, the PR hand-off) follows from
 * the saved settings, with no change to the worker.
 */
export function AreaAgentPanel({
  projectId,
  name,
  current,
  siblings,
  agents,
  people,
  onSaved,
}: {
  projectId: string;
  name: string;
  current: AreaAgent | null;
  /** Other areas that already have an agent, to copy from. */
  siblings: AreaOption[];
  agents: Account[];
  people: Account[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const firstSibling = siblings.find((s) => s.agent)?.agent ?? null;
  const [draft, setDraft] = useState<AreaAgent>(
    () => current ?? (firstSibling ? inheritFrom(firstSibling) : blankAgent({ agentEmail: agents[0]?.email }))
  );
  const set = <K extends keyof AreaAgent>(key: K, value: AreaAgent[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const problem = draftProblem(draft);
  const mode = MODES.find((m) => m.value === draft.mode);

  const save = async () => {
    if (problem) return notify.error(problem);
    setBusy(true);
    const response = await fetch(`/api/projects/${projectId}/agent`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(toRequest(draft)),
    });
    setBusy(false);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      return notify.error(body?.error ?? "Could not save the agent settings");
    }
    notify.success(`${name}: agent settings saved`);
    onSaved();
  };

  return (
    <div className="ml-6 rounded-md border bg-muted/20">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs"
      >
        <Bot className="h-3.5 w-3.5" />
        <span className="font-medium">AI agent</span>
        <span className="text-muted-foreground">
          {current ? MODES.find((m) => m.value === current.mode)?.label : "Not set up: reports go to a person"}
        </span>
        <ChevronDown className={`ml-auto h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="space-y-3 border-t p-3">
          {siblings.some((s) => s.agent) && (
            <label className="block text-xs">
              <span className="mb-1 block text-muted-foreground">Copy the setup from another product in the same repo</span>
              <select
                className={selectClass}
                value=""
                onChange={(event) => {
                  const source = siblings.find((s) => s.projectId === event.target.value)?.agent;
                  if (source) setDraft(inheritFrom(source));
                }}
              >
                <option value="">Choose…</option>
                {siblings.filter((s) => s.agent).map((s) => (
                  <option key={s.projectId} value={s.projectId}>{s.name}</option>
                ))}
              </select>
            </label>
          )}

          <label className="block text-xs">
            <span className="mb-1 block font-medium">What the agent may do</span>
            <select className={selectClass} value={draft.mode} onChange={(event) => set("mode", event.target.value as AgentMode)}>
              {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
            <span className="mt-1 block text-muted-foreground">{mode?.hint}</span>
          </label>

          {draft.mode !== "OFF" && (
            <>
              <label className="block text-xs">
                <span className="mb-1 block font-medium">Who does the work</span>
                <select className={selectClass} value={draft.engine} onChange={(event) => set("engine", event.target.value as AgentEngine)}>
                  {ENGINES.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                </select>
                <span className="mt-1 block text-muted-foreground">{ENGINES.find((e) => e.value === draft.engine)?.hint}</span>
              </label>

              <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
                <label className="block text-xs">
                  <span className="mb-1 block font-medium">GitHub repository</span>
                  <Input value={draft.repoUrl} onChange={(e) => set("repoUrl", e.target.value)} placeholder="https://github.com/org/repo" className="h-8 text-sm" />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block font-medium">Branch to work against</span>
                  <Input value={draft.baseBranch} onChange={(e) => set("baseBranch", e.target.value)} placeholder="dev" className="h-8 text-sm" />
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1 block font-medium">Agent account</span>
                  <select className={selectClass} value={draft.agentEmail} onChange={(e) => set("agentEmail", e.target.value)}>
                    <option value="">Choose…</option>
                    {agents.map((a) => <option key={a.email} value={a.email}>{a.name ? `${a.name} (${a.email})` : a.email}</option>)}
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block font-medium">Hand over to</span>
                  <select className={selectClass} value={draft.escalateToEmail} onChange={(e) => set("escalateToEmail", e.target.value)}>
                    <option value="">Nobody (stays with the agent)</option>
                    {people.map((p) => <option key={p.email} value={p.email}>{p.name ? `${p.name} (${p.email})` : p.email}</option>)}
                  </select>
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {([
                  ["installCommand", "Install command", "npm ci"],
                  ["lintCommand", "Lint command", "npm run lint"],
                  ["buildCommand", "Build or typecheck command", "npm run typecheck"],
                  ["testCommand", "Test command", "npm test"],
                ] as const).map(([key, label, placeholder]) => (
                  <label key={key} className="block text-xs">
                    <span className="mb-1 block font-medium">{label}</span>
                    <Input value={draft[key]} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} className="h-8 text-sm" />
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                The agent runs these before and after its change and reports the result in the pull request. Without them it cannot verify a fix.
              </p>

              <label className="block text-xs">
                <span className="mb-1 block font-medium">Notes for the agent about this product</span>
                <Textarea
                  value={draft.instructions}
                  onChange={(e) => set("instructions", e.target.value)}
                  rows={3}
                  placeholder="Where this product lives in the repo, e.g. “US Private Equity pages are under src/app/uspe”. Anything it must never touch."
                  className="text-sm"
                />
              </label>
            </>
          )}

          {problem && draft.mode !== "OFF" && <p className="text-xs text-destructive">{problem}</p>}
          <Button type="button" size="sm" disabled={busy || !!problem} onClick={save}>
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Save agent settings
          </Button>
        </div>
      )}
    </div>
  );
}
