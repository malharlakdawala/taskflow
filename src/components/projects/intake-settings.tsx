"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { notify } from "@/lib/notify";

type Intake = { enabled: false } | { enabled: true; formUrl: string; webhookUrl: string };

/**
 * Admin-only panel in the project dialog: the public report form and webhook
 * for this project. Anyone holding the link can file tickets here, so rotating
 * it (which kills the old link) sits next to the copy buttons.
 */
export function IntakeSettings({ projectId }: { projectId: string }) {
  const [intake, setIntake] = useState<Intake | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/projects/${projectId}/intake`)
      .then((response) => (response.ok ? response.json() : null))
      .then(setIntake)
      .catch(() => setIntake(null));
  }, [projectId]);

  const change = async (method: "POST" | "DELETE") => {
    setBusy(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/intake`, { method });
      if (!response.ok) throw new Error("Request failed");
      setIntake(await response.json());
    } catch {
      notify.error("Could not change the report link");
    } finally {
      setBusy(false);
    }
  };

  const copy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1500);
  };

  if (!intake) return null;

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <Label>Public report form</Label>
      {intake.enabled ? (
        <>
          <p className="text-xs text-muted-foreground">
            Clients open the form, or your system posts to the webhook. No login. Reports go straight to this project&apos;s coding agent.
          </p>
          {([["Form link", intake.formUrl], ["Webhook URL (POST)", intake.webhookUrl]] as const).map(([label, value]) => (
            <div key={label} className="flex items-center gap-2">
              <input readOnly value={value} aria-label={label} onFocus={(event) => event.currentTarget.select()} className="h-8 w-full min-w-0 rounded-lg border bg-muted/40 px-2 text-xs" />
              <Button type="button" variant="outline" size="sm" onClick={() => copy(label, value)}>
                {copied === label ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
          ))}
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => change("POST")}>
              New link (old one stops working)
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => change("DELETE")}>
              Turn off
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">Off. Turn it on to get a form link and a webhook URL for this project.</p>
          <div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => change("POST")}>
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Turn on
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
