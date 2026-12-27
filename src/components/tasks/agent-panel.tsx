"use client";

import { useCallback, useEffect, useState } from "react";
import { Bot, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { notify } from "@/lib/notify";

interface Run {
  id: string;
  status: string;
  mode: string;
  engine: string;
  prUrl: string | null;
  externalUrl: string | null;
  summary: string | null;
  error: string | null;
  queuedAt: string;
}

interface AgentView {
  triage: {
    size: string;
    type: string;
    confidence: number;
    reasoning: string;
    verdict: "AGREE" | "DISAGREE" | null;
  } | null;
  runs: Run[];
  agent: { mode: string; engine: string; assigned: boolean } | null;
}

const STATUS_TEXT: Record<string, string> = {
  QUEUED: "Waiting to start",
  RUNNING: "Working on it",
  TRIAGED: "Looked at it, needs a person",
  PR_OPENED: "Fix ready for review",
  ESCALATED: "Handed to a person",
  NEEDS_INFO: "Waiting for the reporter's answer",
  FAILED: "Failed",
  LIMIT_REACHED: "Hit its limit",
  TIMED_OUT: "Timed out",
  CANCELLED: "Cancelled",
};
const LIVE = ["QUEUED", "RUNNING"];

const MODE_TEXT: Record<string, string> = {
  TRIAGE_ONLY: "analyse only",
  FIX: "open a fix for review",
  AUTO_MERGE: "fix and merge",
};

function label(value: string) {
  return value.charAt(0) + value.slice(1).toLowerCase();
}

/**
 * What the AI agent did with this ticket, and the way to give it back.
 * Renders nothing for projects without an agent that never touched the task.
 */
export function AgentPanel({ taskId, canEdit }: { taskId: string; canEdit: boolean }) {
  const [view, setView] = useState<AgentView | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch(`/api/tasks/${taskId}/agent`);
    if (response.ok) setView(await response.json());
  }, [taskId]);

  // First load. The state is set from the fetch callback, and a late answer
  // for a task the panel has already left is dropped.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/tasks/${taskId}/agent`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: AgentView | null) => {
        if (data && !cancelled) setView(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [taskId]);

  const latest = view?.runs[0];
  const live = !!latest && LIVE.includes(latest.status);

  // Keep the status fresh while a run is going.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => load().catch(() => {}), 15_000);
    return () => clearInterval(timer);
  }, [live, load]);

  if (!view || (!view.agent && !view.triage && view.runs.length === 0)) return null;

  const run = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/tasks/${taskId}/agent`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        notify.error("Could not start the agent", body?.error);
        return;
      }
      notify.success("The agent is on it");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const verdict = async (value: "AGREE" | "DISAGREE") => {
    const response = await fetch(`/api/tasks/${taskId}/agent`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verdict: value }),
    });
    if (!response.ok) return notify.error("Could not save your answer");
    await load();
  };

  const mode = view.agent?.mode;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Bot className="h-4 w-4 text-muted-foreground" />
          AI agent
          {latest && (
            <span className="text-sm font-normal text-muted-foreground">
              {live && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
              {STATUS_TEXT[latest.status] ?? latest.status}
            </span>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {view.triage && (
          <div>
            <p>
              <strong>
                {label(view.triage.size)} · {label(view.triage.type)}
              </strong>{" "}
              <span className="text-muted-foreground">
                (confidence {Math.round(view.triage.confidence * 100)}%)
              </span>
            </p>
            <button
              type="button"
              className="mt-1 text-xs text-muted-foreground underline"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? "Hide the agent's notes" : "Show the agent's notes"}
            </button>
            {open && (
              <p className="mt-2 whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">
                {view.triage.reasoning}
              </p>
            )}
            {canEdit && (
              <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                Is this assessment right?
                <Button
                  size="sm"
                  variant={view.triage.verdict === "AGREE" ? "default" : "outline"}
                  onClick={() => verdict("AGREE")}
                >
                  Yes
                </Button>
                <Button
                  size="sm"
                  variant={view.triage.verdict === "DISAGREE" ? "default" : "outline"}
                  onClick={() => verdict("DISAGREE")}
                >
                  No
                </Button>
              </p>
            )}
          </div>
        )}

        {latest?.prUrl && (
          <a
            href={latest.prUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary underline"
          >
            Review the pull request <ExternalLink className="h-3 w-3" />
          </a>
        )}
        {latest?.error && <p className="text-destructive">{latest.error}</p>}
        {latest?.externalUrl && (
          <p className="text-xs">
            <a href={latest.externalUrl} target="_blank" rel="noreferrer" className="underline">
              Watch the session in Devin
            </a>
          </p>
        )}

        {canEdit && view.agent && mode !== "OFF" && (
          <div className="flex items-center gap-3 border-t pt-3">
            <Button size="sm" onClick={run} disabled={busy || live}>
              {busy ? "Starting…" : latest ? "Run the agent again" : "Hand to the agent"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Mode for this area: {MODE_TEXT[mode ?? ""] ?? mode}. The ticket moves to the agent
              until it reports back.
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
