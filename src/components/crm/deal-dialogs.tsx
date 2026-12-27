"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { ProjectPicker } from "@/components/projects/project-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormDialog } from "@/components/crm/ui";
import { SimpleSelect } from "@/components/crm/simple-select";
import { notify } from "@/lib/notify";
import { invalidateProjects } from "@/lib/use-projects";
import { crmRequest, errorMessage } from "@/lib/crm/client";
import type { Deal, Pipeline, PipelineStage, StageKind } from "@/lib/crm/types";

/** Asked when a deal is won: what happens to the work? */
export function WinDialog({ deal, onClose, onSaved }: { deal: Deal; onClose: () => void; onSaved: (deal: Deal) => void }) {
  const [mode, setMode] = useState<"new" | "existing" | "none">("new");
  const [name, setName] = useState((deal.company ? `${deal.company.name}: ${deal.title}` : deal.title).slice(0, 120));
  const [projectId, setProjectId] = useState<string | null>(null);
  return (
    <FormDialog
      title={`Deal won: ${deal.title}`}
      description="Turn it into a project so the work can start."
      submitLabel={mode === "new" ? "Create project" : mode === "existing" ? "Link project" : "Mark as won"}
      canSubmit={mode === "none" || (mode === "new" ? Boolean(name.trim()) : Boolean(projectId))}
      onClose={onClose}
      onSubmit={async () => {
        const project = mode === "new" ? { mode, name } : mode === "existing" ? { mode, projectId } : { mode };
        onSaved(await crmRequest<Deal>(`/api/crm/deals/${deal.id}/win`, "POST", { project }));
        if (mode !== "none") invalidateProjects();
      }}
    >
      <Field label="Project">
        <SimpleSelect label="Project" value={mode} onChange={setMode} options={[
          { value: "new", label: "Create a new project" },
          { value: "existing", label: "Link an existing project" },
          { value: "none", label: "No project" },
        ]} />
      </Field>
      {mode === "new" && (
        <Field label="Project name" htmlFor="win-name">
          <Input id="win-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      {mode === "existing" && <Field label="Which one"><ProjectPicker value={projectId} onChange={setProjectId} /></Field>}
    </FormDialog>
  );
}

export function LostDialog({ deal, stageId, onClose, onSaved }: {
  deal: Deal; stageId: string; onClose: () => void; onSaved: (deal: Deal) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <FormDialog
      title={`Deal lost: ${deal.title}`}
      submitLabel="Mark as lost"
      onClose={onClose}
      onSubmit={async () =>
        onSaved(await crmRequest<Deal>(`/api/crm/deals/${deal.id}`, "PATCH", { stageId, lostReason: reason || null }))
      }
    >
      <Field label="Why? (optional)" htmlFor="lost-reason">
        <Textarea id="lost-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} autoFocus />
      </Field>
    </FormDialog>
  );
}

const KINDS: { value: StageKind; label: string }[] = [
  { value: "OPEN", label: "Open" }, { value: "WON", label: "Won" }, { value: "LOST", label: "Lost" },
];

/** Rename, reorder, add and delete a pipeline's stages. Every change saves at once. */
export function StagesDialog({ pipeline, onClose, onChanged }: { pipeline: Pipeline; onClose: () => void; onChanged: () => void }) {
  const [stages, setStages] = useState(pipeline.stages);
  const [pipelineName, setPipelineName] = useState(pipeline.name);
  const [newName, setNewName] = useState("");
  const [removing, setRemoving] = useState<PipelineStage | null>(null);
  const [moveTo, setMoveTo] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  const run = async (action: () => Promise<Pipeline | null>) => {
    setIsBusy(true);
    try {
      const next = await action();
      if (next) setStages(next.stages);
      onChanged();
      return true;
    } catch (error) {
      notify.error("Could not change the stages", errorMessage(error));
      return false;
    } finally {
      setIsBusy(false);
    }
  };
  const patch = (id: string, body: object) => run(() => crmRequest<Pipeline>(`/api/crm/stages/${id}`, "PATCH", body));
  const move = (index: number, by: -1 | 1) => {
    // Lands halfway between its new neighbours, so only this row changes.
    const rest = stages.filter((_, i) => i !== index);
    const before = rest[index + by - 1]?.order;
    const after = rest[index + by]?.order;
    const order = before === undefined ? after - 1000 : after === undefined ? before + 1000 : (before + after) / 2;
    void patch(stages[index].id, { order });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Pipeline stages</DialogTitle>
          <DialogDescription>Moving a deal into a Won or Lost stage closes it.</DialogDescription>
        </DialogHeader>
        <Field label="Pipeline name" htmlFor="pipeline-name">
          <Input id="pipeline-name" value={pipelineName} maxLength={100} onChange={(e) => setPipelineName(e.target.value)}
            onBlur={() => {
              const name = pipelineName.trim();
              if (name && name !== pipeline.name) void run(() => crmRequest<Pipeline>(`/api/crm/pipelines/${pipeline.id}`, "PATCH", { name }));
            }} />
        </Field>
        <ul className="space-y-2">
          {stages.map((stage, index) => (
            <li key={stage.id} className="flex items-center gap-1.5">
              <Input key={stage.name} defaultValue={stage.name} aria-label="Stage name" maxLength={100} onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== stage.name) void patch(stage.id, { name });
              }} />
              <div className="w-24 shrink-0"><SimpleSelect label="Stage kind" value={stage.kind} disabled={isBusy} onChange={(kind) => void patch(stage.id, { kind })} options={KINDS} /></div>
              <Button variant="ghost" size="icon" aria-label={`Move ${stage.name} up`} disabled={isBusy || index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" aria-label={`Move ${stage.name} down`} disabled={isBusy || index === stages.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
              <Button variant="ghost" size="icon" aria-label={`Delete ${stage.name}`} disabled={isBusy || stages.length === 1}
                onClick={() => { setRemoving(stage); setMoveTo(stages.find((s) => s.id !== stage.id)!.id); }}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
        {removing ? (
          <div className="grid gap-2 rounded-lg border p-3 text-sm">
            <p>Delete “{removing.name}”? Its deals move to:</p>
            <SimpleSelect label="Move deals to" value={moveTo} onChange={setMoveTo} options={stages.filter((s) => s.id !== removing.id).map((s) => ({ value: s.id, label: s.name }))} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setRemoving(null)}>Cancel</Button>
              <Button size="sm" variant="destructive" disabled={isBusy} onClick={async () => {
                if (await run(() => crmRequest<Pipeline>(`/api/crm/stages/${removing.id}?moveTo=${moveTo}`, "DELETE"))) setRemoving(null);
              }}>Delete stage</Button>
            </div>
          </div>
        ) : (
          <form className="flex gap-2" onSubmit={async (event) => {
            event.preventDefault();
            if (await run(() => crmRequest<Pipeline>(`/api/crm/pipelines/${pipeline.id}/stages`, "POST", { name: newName }))) setNewName("");
          }}>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New stage" aria-label="New stage" maxLength={100} />
            <Button type="submit" disabled={isBusy || !newName.trim()}>Add</Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
