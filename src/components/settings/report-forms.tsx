"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { notify } from "@/lib/notify";
import type { AreaAgent } from "@/lib/agent/area-settings";
import { AreaAgentPanel, type Account } from "@/components/settings/area-agent";

interface Area { projectId: string; name: string; label: string; agent: AreaAgent | null }
interface Form { id: string; title: string; formUrl: string; webhookUrl: string; areas: Area[] }
interface FreeProject { id: string; name: string }
interface Listing { forms: Form[]; availableProjects: FreeProject[]; agents: Account[]; people: Account[] }

/**
 * Settings → Report forms (admin).
 *
 * A form is one public link a client opens to report an issue. Each project
 * ticked on it becomes an option in the "which area" dropdown, so a client of
 * two products picks the right one and the ticket goes to that project's coding
 * agent. The same URL, with /api/intake/ in place of /report/, is a webhook.
 */
export function ReportForms() {
  const [forms, setForms] = useState<Form[] | null>(null);
  const [free, setFree] = useState<FreeProject[]>([]);
  const [agents, setAgents] = useState<Account[]>([]);
  const [people, setPeople] = useState<Account[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = useCallback((body: Listing | null) => {
    if (!body) return;
    setForms(body.forms);
    setFree(body.availableProjects);
    setAgents(body.agents ?? []);
    setPeople(body.people ?? []);
  }, []);

  /** Reloads after a change. */
  const load = useCallback(
    () => fetch("/api/intake-forms").then((response) => (response.ok ? response.json() : null)).then(apply),
    [apply]
  );

  // The first load is a promise chain rather than a call to `load()`, so state
  // is only set from the response, never synchronously inside the effect.
  useEffect(() => {
    let live = true;
    fetch("/api/intake-forms")
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => live && apply(body))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [apply]);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    const response = await fetch("/api/intake-forms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) });
    setBusy(false);
    if (!response.ok) return notify.error("Could not create the form");
    setTitle("");
    load();
  };

  if (!forms) return <p className="text-sm text-muted-foreground">Loading…</p>;

  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-sm text-muted-foreground">
        A report form is a public link for clients to report an issue, with screenshots. No login. Each area on the form is a project, and a report goes
        straight to that project&apos;s coding agent.
      </p>

      {forms.map((form) => (
        <FormCard key={form.id} form={form} free={free} agents={agents} people={people} onChanged={load} />
      ))}

      <form onSubmit={create} className="flex gap-2">
        <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="New form, e.g. Acme support" maxLength={100} />
        <Button type="submit" variant="outline" disabled={busy || !title.trim()}>
          {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
          Add form
        </Button>
      </form>
    </div>
  );
}

function FormCard({ form, free, agents, people, onChanged }: { form: Form; free: FreeProject[]; agents: Account[]; people: Account[]; onChanged: () => void }) {
  // Every project this form could offer: its current areas plus any not yet in a form.
  const options: { id: string; name: string }[] = [
    ...form.areas.map((a) => ({ id: a.projectId, name: a.name })),
    ...free,
  ];
  const [selected, setSelected] = useState<Record<string, string>>(
    Object.fromEntries(form.areas.map((a) => [a.projectId, a.label]))
  );
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const patch = async (body: object, failure: string) => {
    setBusy(true);
    const response = await fetch(`/api/intake-forms/${form.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!response.ok) return notify.error(failure);
    onChanged();
  };

  const remove = async () => {
    if (!window.confirm(`Delete "${form.title}"? Its link stops working. The projects are not affected.`)) return;
    const response = await fetch(`/api/intake-forms/${form.id}`, { method: "DELETE" });
    if (!response.ok) return notify.error("Could not delete the form");
    onChanged();
  };

  const copy = async (label: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-base font-semibold">{form.title}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={remove} aria-label={`Delete ${form.title}`}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium">Areas on this form</p>
        {options.length === 0 && <p className="text-xs text-muted-foreground">No projects available. Create a project first.</p>}
        {options.map((option) => {
          const on = option.id in selected;
          // The agent panel appears once the area is saved on the form: it needs a real project.
          const saved = form.areas.find((a) => a.projectId === option.id);
          return (
            <div key={option.id} className="space-y-1.5">
            <div className="flex items-center gap-2">
              <label className="flex w-48 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(event) => {
                    const next = { ...selected };
                    if (event.target.checked) next[option.id] = "";
                    else delete next[option.id];
                    setSelected(next);
                  }}
                />
                <span className="truncate">{option.name}</span>
              </label>
              {on && (
                <Input
                  value={selected[option.id]}
                  onChange={(event) => setSelected({ ...selected, [option.id]: event.target.value })}
                  placeholder={`Shown as (default: ${option.name})`}
                  maxLength={60}
                  className="h-7 text-xs"
                />
              )}
            </div>
            {saved && (
              <AreaAgentPanel
                projectId={option.id}
                name={option.name}
                current={saved.agent}
                siblings={form.areas.filter((a) => a.projectId !== option.id).map((a) => ({ projectId: a.projectId, name: a.name, agent: a.agent }))}
                agents={agents}
                people={people}
                onSaved={onChanged}
              />
            )}
            </div>
          );
        })}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => patch({ areas: Object.entries(selected).map(([projectId, label]) => ({ projectId, label })) }, "Could not save the areas")}
        >
          Save areas
        </Button>
      </div>

      {form.areas.length > 0 ? (
        <div className="space-y-1.5">
          {([["Form link", form.formUrl], ["Webhook URL (POST)", form.webhookUrl]] as const).map(([label, value]) => (
            <div key={label} className="flex items-center gap-2">
              <span className="w-32 shrink-0 text-xs text-muted-foreground">{label}</span>
              <input readOnly value={value} aria-label={label} onFocus={(event) => event.currentTarget.select()} className="h-8 w-full min-w-0 rounded-lg border bg-muted/40 px-2 text-xs" />
              <Button type="button" variant="outline" size="sm" onClick={() => copy(label, value)}>
                {copied === label ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
          ))}
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => patch({ rotate: true }, "Could not issue a new link")}>
            New link (the old one stops working)
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Add at least one area and save to get the link.</p>
      )}
    </div>
  );
}
