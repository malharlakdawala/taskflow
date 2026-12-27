"use client";

import { useState } from "react";
import Link from "next/link";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { format } from "date-fns";
import { Columns3, Plus, Settings2, Table2, X } from "lucide-react";
import { AssigneeCell, DueDateCell, PriorityCell, StatusCell } from "@/components/tasks/inline-fields";
import { CreateTaskDialog } from "@/components/tasks/create-task-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SimpleSelect } from "@/components/crm/simple-select";
import { Empty, Field, FormDialog } from "@/components/crm/ui";
import { DEFAULT_VIEW, FIELD_TYPES, checkValue, type BoardData, type BoardField, type FieldOption, type FieldType, type ViewConfig } from "@/lib/board";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import { notify } from "@/lib/notify";
import { PRIORITY_ITEMS, STATUS_ITEMS, type Task } from "@/lib/types";
import { displayName } from "@/lib/utils";
import { cn } from "@/lib/utils";

const NONE = "none";
const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];
type Values = Record<string, string>;

/** A project's tasks as an editable table or a board, with the project's own fields. */
export function ProjectBoard({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const { data: tasks, error: taskError, setData: setTasks, reload: reloadTasks } = useCrm<Task[]>(`/api/tasks?project=${projectId}`);
  const { data: board, error: boardError, setData: setBoard, reload: reloadBoard } = useCrm<BoardData>(`/api/projects/${projectId}/board`);
  const [config, setConfig] = useState<ViewConfig>(DEFAULT_VIEW);
  const [viewId, setViewId] = useState("");
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"field" | "view" | "task" | BoardField | null>(null);
  const [viewName, setViewName] = useState("");

  if (taskError || boardError) return <Empty>{taskError ?? boardError}</Empty>;
  if (!tasks || !board) return <Skeleton className="h-64 rounded-xl" />;

  const { fields, views, values } = board;
  const change = (part: Partial<ViewConfig>) => setConfig((c) => ({ ...c, ...part }));
  const shownFields = fields.filter((f) => !config.hidden.includes(f.id));
  const people = [...new Map(tasks.flatMap((t) => (t.assignee ? [[t.assignee.id, t.assignee] as const] : []))).values()];

  // A saved view can name a field that was deleted since.
  const groupField = fields.find((f) => f.id === config.groupBy && f.type === "SELECT");
  const groupBy = groupField ? groupField.id : config.groupBy === "priority" ? "priority" : "status";
  const groups = groupField
    ? [...groupField.options, { id: NONE, name: "Empty" }]
    : groupBy === "priority"
      ? PRIORITIES.map((id) => ({ id, name: PRIORITY_ITEMS[id] }))
      : Object.entries(STATUS_ITEMS).map(([id, name]) => ({ id, name }));
  const groupOf = (task: Task) => {
    if (!groupField) return groupBy === "priority" ? task.priority : task.status;
    const value = values[task.id]?.[groupField.id];
    return groupField.options.some((o) => o.id === value) ? value : NONE;
  };

  const sortKey = (task: Task): string | number | null => {
    if (config.sort === "title") return task.title.toLowerCase();
    if (config.sort === "dueDate") return task.dueDate;
    if (config.sort === "priority") return PRIORITIES.indexOf(task.priority);
    const field = fields.find((f) => f.id === config.sort);
    const value = field && values[task.id]?.[field.id];
    if (!field || !value) return null;
    return field.type === "NUMBER" ? Number(value) : field.type === "SELECT" ? field.options.findIndex((o) => o.id === value) : value.toLowerCase();
  };
  const rows = tasks
    .filter((t) => (!config.hideDone || t.status !== "DONE") && (!config.assigneeId || t.assigneeId === config.assigneeId) && t.title.toLowerCase().includes(query.trim().toLowerCase()));
  if (config.sort) {
    rows.sort((a, b) => {
      const [x, y] = [sortKey(a), sortKey(b)];
      // Empty ones last, whichever way the rest compares.
      return x === y ? 0 : x === null ? 1 : y === null ? -1 : x < y ? -1 : 1;
    });
  }

  const saveTask = async (task: Task, patch: Partial<Task>) => {
    const put = (next: Task) => setTasks((all) => all.map((t) => (t.id === next.id ? next : t)));
    put({ ...task, ...patch });
    try {
      await crmRequest(`/api/tasks/${task.id}`, "PATCH", patch);
      if ("assigneeId" in patch) reloadTasks();
    } catch (e) {
      put(task);
      notify.error("Could not save", errorMessage(e));
    }
  };
  const saveValue = async (taskId: string, field: BoardField, raw: string | null) => {
    const checked = checkValue(field, raw);
    if ("error" in checked) return notify.error("Could not save", checked.error);
    const before = values[taskId]?.[field.id];
    if ((before ?? null) === checked.value) return;
    const put = (value: string | null | undefined) => setBoard((b) => {
      const row: Values = { ...b.values[taskId] };
      if (value) row[field.id] = value;
      else delete row[field.id];
      return { ...b, values: { ...b.values, [taskId]: row } };
    });
    put(checked.value);
    try {
      await crmRequest(`/api/tasks/${taskId}/fields`, "PUT", { fieldId: field.id, value: checked.value });
    } catch (e) {
      put(before);
      notify.error("Could not save", errorMessage(e));
    }
  };
  const onDragEnd = ({ destination, draggableId }: DropResult) => {
    const task = tasks.find((t) => t.id === draggableId);
    if (!task || !destination || destination.droppableId === groupOf(task)) return;
    const to = destination.droppableId;
    if (groupField) void saveValue(task.id, groupField, to === NONE ? null : to);
    else void saveTask(task, { [groupBy]: to });
  };
  const run = async (what: string, action: () => Promise<unknown>) => {
    try {
      await action();
      reloadBoard();
    } catch (e) {
      notify.error(what, errorMessage(e));
    }
  };

  const active = views.find((v) => v.id === viewId);
  const isChanged = active && JSON.stringify(active.config) !== JSON.stringify(config);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {[{ id: "", name: "All tasks", config: DEFAULT_VIEW }, ...views].map((v) => (
          <Button key={v.id} size="sm" variant={viewId === v.id ? "secondary" : "ghost"} aria-pressed={viewId === v.id} onClick={() => { setViewId(v.id); setConfig(v.config); }}>{v.name}</Button>
        ))}
        {canEdit && <Button size="sm" variant="ghost" className="gap-1" onClick={() => { setViewName(""); setDialog("view"); }}><Plus className="h-3.5 w-3.5" /> Save as view</Button>}
        {canEdit && active && isChanged && <Button size="sm" variant="outline" onClick={() => void run("Could not save the view", () => crmRequest(`/api/views/${active.id}`, "PATCH", { config }))}>Update “{active.name}”</Button>}
        {canEdit && active && <Button size="sm" variant="ghost" className="gap-1" onClick={() => void run("Could not remove the view", async () => { await crmRequest(`/api/views/${active.id}`, "DELETE"); setViewId(""); })}><X className="h-3.5 w-3.5" /> Remove view</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={config.layout === "table" ? "secondary" : "ghost"} aria-pressed={config.layout === "table"} className="gap-1" onClick={() => change({ layout: "table" })}><Table2 className="h-3.5 w-3.5" /> Table</Button>
        <Button size="sm" variant={config.layout === "board" ? "secondary" : "ghost"} aria-pressed={config.layout === "board"} className="gap-1" onClick={() => change({ layout: "board" })}><Columns3 className="h-3.5 w-3.5" /> Cards</Button>
        {config.layout === "board" && (
          <div className="w-44"><SimpleSelect label="Group by" value={groupBy} onChange={(v) => change({ groupBy: v })} options={[{ value: "status", label: "By status" }, { value: "priority", label: "By priority" }, ...fields.filter((f) => f.type === "SELECT").map((f) => ({ value: f.id, label: `By ${f.name}` }))]} /></div>
        )}
        <div className="w-44"><SimpleSelect label="Sort" value={config.sort || NONE} onChange={(v) => change({ sort: v === NONE ? "" : v })} options={[{ value: NONE, label: "Default order" }, { value: "title", label: "Sort by name" }, { value: "dueDate", label: "Sort by due date" }, { value: "priority", label: "Sort by priority" }, ...fields.map((f) => ({ value: f.id, label: `Sort by ${f.name}` }))]} /></div>
        <div className="w-44"><SimpleSelect label="Assignee" value={config.assigneeId || NONE} onChange={(v) => change({ assigneeId: v === NONE ? "" : v })} options={[{ value: NONE, label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: displayName(p) }))]} /></div>
        <Input aria-label="Search tasks here" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="w-40" />
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={config.hideDone} onCheckedChange={(on) => change({ hideDone: on === true })} /> Hide done</label>
        {canEdit && <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" className="gap-1" onClick={() => setDialog("field")}><Plus className="h-3.5 w-3.5" /> Add field</Button>
          <Button size="sm" className="gap-1" onClick={() => setDialog("task")}><Plus className="h-3.5 w-3.5" /> New task</Button>
        </div>}
      </div>
      {config.hidden.some((id) => fields.some((f) => f.id === id)) && <Button size="sm" variant="ghost" onClick={() => change({ hidden: [] })}>Show hidden fields</Button>}

      {config.layout === "table" ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow>
              {["Task", "Status", "Priority", "Assignee", "Due"].map((c) => <TableHead key={c}>{c}</TableHead>)}
              {shownFields.map((f) => <TableHead key={f.id}><span className="flex items-center gap-1">{f.name}{canEdit && <Button variant="ghost" size="icon" className="h-5 w-5" aria-label={`Change field ${f.name}`} onClick={() => setDialog(f)}><Settings2 className="h-3 w-3" /></Button>}</span></TableHead>)}
            </TableRow></TableHeader>
            <TableBody>
              {rows.length === 0 && <TableRow><TableCell colSpan={5 + shownFields.length} className="py-8 text-center text-muted-foreground">No tasks here.</TableCell></TableRow>}
              {rows.map((task) => (
                <TableRow key={task.id}>
                  <TableCell className="min-w-56 max-w-96 truncate font-medium"><Link href={`/tasks/${task.id}`} className="hover:underline">{task.title}</Link></TableCell>
                  {canEdit ? <>
                    <TableCell><StatusCell status={task.status} onChange={(status) => void saveTask(task, { status })} /></TableCell>
                    <TableCell><PriorityCell priority={task.priority} onChange={(priority) => void saveTask(task, { priority })} /></TableCell>
                    <TableCell><AssigneeCell assignee={task.assignee} onChange={(assigneeId) => void saveTask(task, { assigneeId })} /></TableCell>
                    <TableCell><DueDateCell task={task} onChange={(dueDate) => void saveTask(task, { dueDate })} /></TableCell>
                  </> : <>
                    <TableCell>{STATUS_ITEMS[task.status]}</TableCell><TableCell>{PRIORITY_ITEMS[task.priority]}</TableCell>
                    <TableCell>{task.assignee && displayName(task.assignee)}</TableCell><TableCell>{task.dueDate && format(new Date(task.dueDate), "d MMM")}</TableCell>
                  </>}
                  {shownFields.map((f) => <TableCell key={f.id} className="min-w-36"><ValueCell key={values[task.id]?.[f.id] ?? ""} field={f} value={values[task.id]?.[f.id] ?? ""} label={`${f.name} for ${task.title}`} canEdit={canEdit} onChange={(v) => void saveValue(task.id, f, v)} /></TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <DragDropContext onDragEnd={onDragEnd}>
          <div className="flex items-start gap-4 overflow-x-auto pb-4">
            {groups.map((group) => {
              const cards = rows.filter((t) => groupOf(t) === group.id);
              return (
                <section key={group.id} aria-label={group.name} className="w-72 shrink-0 rounded-xl border bg-muted/40">
                  <h3 className="border-b px-3 py-2.5 text-sm font-semibold">{group.name} <span className="font-normal text-muted-foreground">{cards.length}</span></h3>
                  <Droppable droppableId={group.id}>
                    {(drop, over) => (
                      <div ref={drop.innerRef} {...drop.droppableProps} className={cn("min-h-24 space-y-2 p-2", over.isDraggingOver && "bg-primary/5")}>
                        {cards.map((task, index) => (
                          <Draggable key={task.id} draggableId={task.id} index={index} isDragDisabled={!canEdit}>
                            {(drag) => (
                              <div ref={drag.innerRef} {...drag.draggableProps} {...drag.dragHandleProps} className="rounded-lg border bg-card p-3 text-sm shadow-sm">
                                <Link href={`/tasks/${task.id}`} className="block break-words font-medium hover:underline">{task.title}</Link>
                                <p className="mt-1 text-xs text-muted-foreground">{[task.assignee && displayName(task.assignee), task.dueDate && format(new Date(task.dueDate), "d MMM")].filter(Boolean).join(" · ")}</p>
                                {shownFields.filter((f) => f.id !== groupBy && values[task.id]?.[f.id]).map((f) => <p key={f.id} className="truncate text-xs"><span className="text-muted-foreground">{f.name}:</span> {shown(f, values[task.id][f.id])}</p>)}
                              </div>
                            )}
                          </Draggable>
                        ))}
                        {drop.placeholder}
                      </div>
                    )}
                  </Droppable>
                </section>
              );
            })}
          </div>
        </DragDropContext>
      )}

      {dialog === "task" && <CreateTaskDialog open onOpenChange={(open) => !open && setDialog(null)} defaultProjectId={projectId} onTaskCreated={reloadTasks} />}
      {dialog === "view" && (
        <FormDialog title="Save as view" description="Keeps the layout, grouping, sorting and filters for everyone on this project." submitLabel="Save" canSubmit={Boolean(viewName.trim())} onClose={() => setDialog(null)}
          onSubmit={async () => { const made = await crmRequest<{ id: string }>(`/api/projects/${projectId}/board`, "POST", { view: { name: viewName, config } }); setViewId(made.id); reloadBoard(); }}>
          <Field label="Name" htmlFor="view-name"><Input id="view-name" value={viewName} onChange={(e) => setViewName(e.target.value)} maxLength={60} autoFocus /></Field>
        </FormDialog>
      )}
      {dialog && (dialog === "field" || typeof dialog === "object") && (
        <FieldDialog field={typeof dialog === "object" ? dialog : undefined} projectId={projectId} onClose={() => setDialog(null)} onSaved={reloadBoard}
          onHide={(id) => { change({ hidden: [...config.hidden, id] }); setDialog(null); }} />
      )}
    </div>
  );
}

const shown = (field: BoardField, value: string) =>
  field.type === "SELECT" ? field.options.find((o) => o.id === value)?.name : field.type === "CHECKBOX" ? "Yes" : field.type === "DATE" ? format(new Date(`${value}T00:00`), "d MMM yyyy") : value;

/** Remounted (by key) when the saved value changes, so a refused edit shows the old value again. */
function ValueCell({ field, value, label, canEdit, onChange }: { field: BoardField; value: string; label: string; canEdit: boolean; onChange: (value: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  if (field.type === "CHECKBOX") return <Checkbox aria-label={label} checked={value === "true"} disabled={!canEdit} onCheckedChange={(on) => onChange(on === true ? "true" : null)} />;
  if (!canEdit) return field.type === "URL" && value ? <a href={value} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{value}</a> : <>{value && shown(field, value)}</>;
  if (field.type === "SELECT") {
    return <SimpleSelect label={label} value={field.options.some((o) => o.id === value) ? value : NONE} onChange={(v) => onChange(v === NONE ? null : v)} options={[{ value: NONE, label: "–" }, ...field.options.map((o) => ({ value: o.id, label: o.name }))]} />;
  }
  const commit = () => {
    if (draft === value) return;
    onChange(draft);
    if ("error" in checkValue(field, draft)) setDraft(value);
  };
  return <Input aria-label={label} type={field.type === "DATE" ? "date" : "text"} inputMode={field.type === "NUMBER" ? "decimal" : undefined} value={draft} className="h-8"
    onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}

function FieldDialog({ field, projectId, onClose, onSaved, onHide }: { field?: BoardField; projectId: string; onClose: () => void; onSaved: () => void; onHide: (id: string) => void }) {
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "TEXT");
  const [options, setOptions] = useState<FieldOption[]>(field?.options ?? []);
  const [sure, setSure] = useState(false);
  const newOption = () => setOptions((all) => [...all, { id: crypto.randomUUID(), name: "" }]);
  return (
    <FormDialog title={field ? "Change field" : "Add a field"} submitLabel={field ? "Save" : "Add"} canSubmit={Boolean(name.trim())} onClose={onClose}
      onSubmit={async () => {
        const body = { name, options: options.filter((o) => o.name.trim()) };
        if (field) await crmRequest(`/api/fields/${field.id}`, "PATCH", body);
        else await crmRequest(`/api/projects/${projectId}/board`, "POST", { field: { ...body, type } });
        onSaved();
      }}>
      <Field label="Name" htmlFor="field-name"><Input id="field-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Budget, Channel, Review date…" maxLength={60} autoFocus /></Field>
      {!field && <Field label="Type"><SimpleSelect label="Type" value={type} onChange={setType} options={Object.entries(FIELD_TYPES).map(([value, label]) => ({ value: value as FieldType, label }))} /></Field>}
      {type === "SELECT" && (
        <Field label="Choices">
          {options.map((option, index) => (
            <div key={option.id} className="flex gap-2">
              <Input aria-label={`Choice ${index + 1}`} value={option.name} maxLength={60} onChange={(e) => setOptions((all) => all.map((o) => (o.id === option.id ? { ...o, name: e.target.value } : o)))} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove choice ${index + 1}`} onClick={() => setOptions((all) => all.filter((o) => o.id !== option.id))}><X className="h-4 w-4" /></Button>
            </div>
          ))}
          <Button type="button" variant="outline" size="sm" onClick={newOption}>Add choice</Button>
        </Field>
      )}
      {field && (
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => onHide(field.id)}>Hide in this view</Button>
          <Button type="button" variant="destructive" size="sm" onClick={async () => {
            if (!sure) return setSure(true);
            try { await crmRequest(`/api/fields/${field.id}`, "DELETE"); onSaved(); onClose(); } catch (e) { notify.error("Could not delete the field", errorMessage(e)); }
          }}>{sure ? "Delete it and all its values?" : "Delete field"}</Button>
        </div>
      )}
    </FormDialog>
  );
}
