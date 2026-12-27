"use client";

import { useRef, useState } from "react";
import { FileIcon, FolderGit2, Link2, Plus, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { SimpleSelect } from "@/components/crm/simple-select";
import { Empty, Field, FormDialog, Section } from "@/components/crm/ui";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import { RESOURCE_LABELS, RESOURCE_LABEL_KEYS, type HubPlace, type HubResource, type ResourceLabel } from "@/lib/hub-types";
import { notify } from "@/lib/notify";

const ICONS = { FILE: FileIcon, LINK: Link2, REPO: FolderGit2 };
const LABEL_OPTIONS = RESOURCE_LABEL_KEYS.map((value) => ({ value, label: RESOURCE_LABELS[value] }));

function size(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Uploaded files, links and code repositories of a project or a company. */
export function ResourceList({ place, canEdit = true }: { place: HubPlace; canEdit?: boolean }) {
  const { data, error, reload } = useCrm<HubResource[]>(
    `/api/resources?${place.projectId ? `projectId=${place.projectId}` : `companyId=${place.companyId}`}`
  );
  const [adding, setAdding] = useState<"file" | "link" | null>(null);
  const [removing, setRemoving] = useState<HubResource | null>(null);

  return (
    <Section title="Files & links" action={canEdit && (
      <div className="flex gap-1">
        <Button variant="ghost" size="sm" className="gap-1" onClick={() => setAdding("file")}><Upload className="h-3.5 w-3.5" /> Upload</Button>
        <Button variant="ghost" size="sm" className="gap-1" onClick={() => setAdding("link")}><Plus className="h-3.5 w-3.5" /> Add link</Button>
      </div>
    )}>
      {error ? <Empty>{error}</Empty> : !data ? <Skeleton className="h-16" /> : data.length === 0 ? <Empty>No files or links yet.</Empty> : (
        <ul>
          {data.map((item) => {
            const Icon = ICONS[item.kind] ?? Link2;
            return (
              <li key={item.id} className="group flex items-center gap-2 rounded-lg py-1.5 pl-2 pr-1 hover:bg-muted/60">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                <a href={item.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">{item.title}</a>
                {item.fileSize !== null && <span className="shrink-0 text-xs text-muted-foreground">{size(item.fileSize)}</span>}
                {item.label !== "OTHER" && <Badge variant="secondary">{RESOURCE_LABELS[item.label as ResourceLabel] ?? item.label}</Badge>}
                {canEdit && (
                  <Button variant="ghost" size="icon" className="h-6 w-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Remove ${item.title}`} onClick={() => setRemoving(item)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddDialog mode={adding} place={place} onClose={() => setAdding(null)} onSaved={reload} />}
      <ConfirmDialog
        open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} destructive confirmLabel="Remove"
        title={`Remove ${removing?.title ?? "this"}?`}
        description={removing?.kind === "FILE" ? "The file is deleted for everyone." : "Only the link is removed, not what it points to."}
        onConfirm={async () => {
          try {
            await crmRequest(`/api/resources/${removing!.id}`, "DELETE");
            reload();
          } catch (e) {
            notify.error("Could not remove it", errorMessage(e));
          }
        }}
      />
    </Section>
  );
}

function AddDialog({ mode, place, onClose, onSaved }: { mode: "file" | "link"; place: HubPlace; onClose: () => void; onSaved: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [hasFile, setHasFile] = useState(false);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [label, setLabel] = useState<ResourceLabel>("OTHER");

  const submit = async () => {
    if (mode === "link") {
      const address = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
      await crmRequest("/api/resources", "POST", { ...place, url: address, title: title || undefined, label });
    } else {
      const form = new FormData();
      form.append("file", input.current!.files![0]);
      form.append("label", label);
      if (place.projectId) form.append("projectId", place.projectId);
      if (place.companyId) form.append("companyId", place.companyId);
      const response = await fetch("/api/resources", { method: "POST", body: form });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Upload failed");
    }
    onSaved();
  };

  return (
    <FormDialog
      title={mode === "link" ? "Add a link" : "Upload a file"}
      description={mode === "link" ? "A Drive file, a design, a code repository or any web page." : "Up to 25 MB."}
      submitLabel={mode === "link" ? "Add" : "Upload"} canSubmit={mode === "link" ? Boolean(url.trim()) : hasFile}
      onSubmit={submit} onClose={onClose}
    >
      {mode === "link" ? (
        <>
          <Field label="Address" htmlFor="link-url"><Input id="link-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/acme/site" autoFocus /></Field>
          <Field label="Name (optional)" htmlFor="link-title"><Input id="link-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></Field>
        </>
      ) : (
        <Field label="File" htmlFor="resource-file"><Input id="resource-file" ref={input} type="file" onChange={(e) => setHasFile(Boolean(e.target.files?.length))} /></Field>
      )}
      <Field label="Type"><SimpleSelect label="Type" value={label} onChange={setLabel} options={LABEL_OPTIONS} /></Field>
    </FormDialog>
  );
}
