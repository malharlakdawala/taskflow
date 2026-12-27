"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** The one thing a client can create: a request on a project they belong to. */
export function NewTicketForm({ projects }: { projects: { id: string; name: string }[] }) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/portal/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, title, description }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body?.details?.title?.[0] ?? body?.details?.description?.[0] ?? body?.error ?? "Could not send your request");
        return;
      }
      router.push(`/portal/tickets/${body.id}`);
    } catch {
      setError("Could not send your request. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (projects.length === 0) {
    return (
      <p className="rounded-lg border bg-background p-4 text-sm text-muted-foreground">
        You have not been added to a project yet. Ask your contact on the team to add you.
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border bg-background p-5">
      <div>
        <h2 className="font-display text-base font-semibold">Raise a new request</h2>
        <p className="text-sm text-muted-foreground">
          Describe what you are seeing or what you need. The more detail, the faster we can help.
        </p>
      </div>

      {projects.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor="portal-project">Project</Label>
          <select
            id="portal-project"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm"
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="portal-title">Short title</Label>
        <Input
          id="portal-title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="e.g. The submit button has a spelling mistake"
          maxLength={200}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="portal-description">Details</Label>
        <Textarea
          id="portal-description"
          rows={12}
          className="min-h-60 resize-y text-base leading-relaxed"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder="Which page, what you expected, and what happened instead."
          required
        />
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <Button type="submit" disabled={busy || !title.trim() || !description.trim()}>
        {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
        Send request
      </Button>
    </form>
  );
}
