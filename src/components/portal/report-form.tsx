"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * The public issue form. No account: a name and email so we can reply, the
 * problem, and screenshots, which can be picked, dragged in, or pasted straight
 * from the clipboard (the usual way a screenshot is taken).
 */
export function ReportForm({ projectKey, title, areas }: { projectKey: string; title: string; areas: { id: string; label: string }[] }) {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ statusUrl: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const add = (incoming: File[]) => {
    setError(null);
    const next = [...files];
    for (const file of incoming) {
      if (next.length >= MAX_FILES) {
        setError(`You can attach up to ${MAX_FILES} files.`);
        break;
      }
      if (file.size > MAX_FILE_BYTES) {
        setError(`${file.name || "That file"} is larger than 5MB.`);
        continue;
      }
      next.push(file);
    }
    setFiles(next);
  };

  const onPaste = (event: React.ClipboardEvent) => {
    const pasted = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
    if (pasted.length === 0) return;
    // A pasted screenshot has no useful name, so give it one.
    add(pasted.map((file, i) => new File([file], `screenshot-${Date.now()}-${i}.png`, { type: file.type })));
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(event.currentTarget);
    files.forEach((file) => data.append("files", file, file.name));
    try {
      const response = await fetch(`/api/intake/${projectKey}`, { method: "POST", body: data });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(body?.error ?? "Could not send your report. Please try again.");
        return;
      }
      setDone({ statusUrl: body.statusUrl ?? "" });
    } catch {
      setError("Could not send your report. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="space-y-3 rounded-lg border bg-background p-6 text-center">
        <h2 className="font-display text-xl font-bold">Thanks, we have your report</h2>
        <p className="text-sm text-muted-foreground">
          We have emailed you a link to follow it. We will tell you as soon as there is news.
        </p>
        {done.statusUrl && (
          <a href={done.statusUrl} className="inline-block text-sm font-medium text-primary underline">
            View your report
          </a>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} onPaste={onPaste} className="space-y-4 rounded-lg border bg-background p-6">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight">Report an issue</h1>
        <p className="text-sm text-muted-foreground">{title}. Tell us what is wrong and we will look at it straight away.</p>
      </div>

      {areas.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor="r-area">Which area is this about?</Label>
          <select
            id="r-area"
            name="area"
            required
            defaultValue=""
            className="h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm"
          >
            <option value="" disabled>
              Choose an area
            </option>
            {areas.map((area) => (
              <option key={area.id} value={area.id}>
                {area.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="r-name">Your name</Label>
          <Input id="r-name" name="name" autoComplete="name" required maxLength={100} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="r-email">Your email</Label>
          <Input id="r-email" name="email" type="email" autoComplete="email" required maxLength={200} />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="r-title">Short title</Label>
        <Input id="r-title" name="title" required minLength={3} maxLength={200} placeholder="e.g. Checkout button does nothing" />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="r-description">What happened?</Label>
        <Textarea
          id="r-description"
          name="description"
          rows={14}
          required
          maxLength={10000}
          className="min-h-72 resize-y text-base leading-relaxed"
          placeholder={
            "Tell us everything you can:\n\n" +
            "• Which page or screen, and what you were doing\n" +
            "• What you expected to happen\n" +
            "• What actually happened (exact wording of any error)\n" +
            "• Whether it happens every time\n\n" +
            "You can paste a screenshot straight into this box."
          }
        />
        <p className="text-xs text-muted-foreground">The more detail you give, the faster and more accurately we can fix it.</p>
      </div>

      {/* Bots fill every field. People never see this one. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="space-y-2">
        <Label>Screenshots</Label>
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => { event.preventDefault(); setDragging(false); add(Array.from(event.dataTransfer.files)); }}
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed p-4 text-sm text-muted-foreground ${dragging ? "border-primary bg-primary/5" : ""}`}
          onClick={() => picker.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") picker.current?.click(); }}
        >
          <ImagePlus className="h-5 w-5" />
          <span>Drop files here, click to choose, or paste a screenshot</span>
          <span className="text-xs">Up to {MAX_FILES} files, 5MB each. Images, PDFs or text logs.</span>
        </div>
        <input
          ref={picker}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,text/plain"
          className="hidden"
          onChange={(event) => { add(Array.from(event.target.files ?? [])); event.target.value = ""; }}
        />
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center gap-2 rounded-md border bg-muted/40 py-1 pl-2 pr-1 text-xs">
                {file.type.startsWith("image/") && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={URL.createObjectURL(file)} alt="" className="h-8 w-8 rounded object-cover" />
                )}
                <span className="max-w-[10rem] truncate">{file.name}</span>
                <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((_, i) => i !== index))} className="rounded p-1 hover:bg-muted">
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Button type="submit" disabled={busy}>
        {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
        Send report
      </Button>
    </form>
  );
}
