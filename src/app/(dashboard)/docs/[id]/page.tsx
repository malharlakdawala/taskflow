"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ListTodo, Trash2 } from "lucide-react";
import { TiptapEditor } from "@/components/editor/tiptap-editor";
import { ProjectPicker } from "@/components/projects/project-picker";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Field, FormDialog, PageHeader } from "@/components/crm/ui";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import type { PageDetail } from "@/lib/hub-types";
import { notify } from "@/lib/notify";

const SAVE_AFTER_MS = 1000;

export default function DocPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: page, error } = useCrm<PageDetail>(`/api/pages/${id}`);
  if (!page) {
    return (
      <div>
        <PageHeader title={error ?? "Loading…"} />
        {!error && <Skeleton className="m-6 h-64 rounded-xl" />}
      </div>
    );
  }
  return <Doc key={page.id} page={page} />;
}

/**
 * Saves by itself a moment after typing stops. One save runs at a time, each
 * from the version the last one produced; if someone else saved in between,
 * saving stops and says so rather than overwriting their work.
 */
function useAutosave(page: PageDetail) {
  const [status, setStatus] = useState<"saved" | "saving" | "error" | "conflict">("saved");
  const pending = useRef<{ title?: string; content?: string }>({});
  const version = useRef(page.version);
  const running = useRef(false);
  const stopped = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (running.current || stopped.current) return;
    running.current = true;
    while (Object.keys(pending.current).length > 0) {
      const edit = pending.current;
      pending.current = {};
      try {
        const response = await fetch(`/api/pages/${page.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...edit, version: version.current }),
        });
        if (response.status === 409) {
          stopped.current = true;
          pending.current = { ...edit, ...pending.current };
          setStatus("conflict");
          break;
        }
        if (!response.ok) throw new Error();
        version.current = (await response.json()).version;
        if (Object.keys(pending.current).length === 0) setStatus("saved");
      } catch {
        // Kept, and sent with the next edit or the Try again button.
        pending.current = { ...edit, ...pending.current };
        setStatus("error");
        break;
      }
    }
    running.current = false;
  }, [page.id]);

  const change = useCallback((edit: { title?: string; content?: string }) => {
    pending.current = { ...pending.current, ...edit };
    if (stopped.current) return;
    setStatus("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  }, [flush]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (running.current || Object.keys(pending.current).length > 0) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void flush();
    };
  }, [flush]);

  return { status, change, flush };
}

function Doc({ page }: { page: PageDetail }) {
  const router = useRouter();
  const { status, change, flush } = useAutosave(page);
  const [title, setTitle] = useState(page.title);
  const [taskTitle, setTaskTitle] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const isNote = !page.project && !page.company;
  const back = page.project
    ? { href: `/projects/${page.project.id}?tab=docs`, label: page.project.name }
    : page.company
      ? { href: `/companies/${page.company.id}`, label: page.company.name }
      : { href: "/notes", label: "Notes" };

  /** The selected text, or the line the cursor is on. */
  const pickedText = () => {
    const selection = window.getSelection();
    const node = selection?.anchorNode;
    if (!selection || !node || !body.current?.contains(node)) return "";
    const line = (node instanceof Element ? node : node.parentElement)?.closest("p, li, h1, h2, h3, td");
    const text = selection.toString().trim() || (line && body.current.contains(line) ? line.textContent : "") || "";
    return text.replace(/\s+/g, " ").trim().slice(0, 200);
  };

  return (
    <div>
      <PageHeader back={back} title={title || "Untitled"} subtitle={page.canEdit ? (
        <span role="status">
          {status === "saved" ? "Saved" : status === "saving" ? "Saving…" : status === "conflict"
            ? <span className="text-destructive">Someone else changed this doc. Copy your changes, then reload the page.</span>
            : <span className="text-destructive">Not saved. <button type="button" className="underline" onClick={() => void flush()}>Try again</button></span>}
        </span>
      ) : "Read only"}>
        {/* Mouse down would move the focus and lose the selected line. */}
        <Button variant="outline" className="gap-2" onMouseDown={(e) => e.preventDefault()} onClick={() => setTaskTitle(pickedText())}>
          <ListTodo className="h-4 w-4" /> Make a task
        </Button>
        {page.canEdit && <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => setIsDeleting(true)}><Trash2 className="h-4 w-4" /></Button>}
      </PageHeader>
      <div className="mx-auto max-w-3xl space-y-4 p-6">
        {page.canEdit && (
          <Input aria-label="Title" value={title} maxLength={200} className="h-11 text-lg font-semibold" autoFocus={page.title === "Untitled"}
            onFocus={(e) => title === "Untitled" && e.target.select()}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) change({ title: e.target.value });
            }} />
        )}
        <div ref={body}>
          <TiptapEditor content={page.content} editable={page.canEdit} placeholder="Write something…" className="min-h-[50vh]"
            onChange={(content) => change({ content })} />
        </div>
      </div>
      {taskTitle !== null && <TaskFromDoc page={page} isNote={isNote} text={taskTitle} onClose={() => setTaskTitle(null)} />}
      <ConfirmDialog
        open={isDeleting} onOpenChange={setIsDeleting} destructive confirmLabel="Delete"
        title={`Delete ${title || "this"}?`} description="Pages inside it are kept and move to the top level."
        onConfirm={async () => {
          try {
            await crmRequest(`/api/pages/${page.id}`, "DELETE");
            router.push(back.href);
          } catch (e) {
            notify.error("Could not delete", errorMessage(e));
          }
        }}
      />
    </div>
  );
}

function TaskFromDoc({ page, isNote, text, onClose }: { page: PageDetail; isNote: boolean; text: string; onClose: () => void }) {
  const [title, setTitle] = useState(text);
  const [projectId, setProjectId] = useState<string | null>(page.project?.id ?? null);
  return (
    <FormDialog title="Make a task" submitLabel="Create task" canSubmit={Boolean(title.trim())} onClose={onClose}
      description={isNote ? "The task links back to this note. Only you can open the note." : "The task links back to this doc."}
      onSubmit={async () => {
        await crmRequest("/api/tasks", "POST", {
          title: title.trim(), projectId, ...(page.company ? { companyId: page.company.id } : {}),
          // The note's name stays out: the task may be visible to the team.
          description: `<p><a href="${window.location.origin}/docs/${page.id}">${isNote ? "From a private note" : "From a doc"}</a></p>`,
        });
        notify.success("Task created", title.trim());
      }}>
      <Field label="Task" htmlFor="doc-task"><Input id="doc-task" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus /></Field>
      <Field label="Project"><ProjectPicker value={projectId} onChange={setProjectId} /></Field>
    </FormDialog>
  );
}
