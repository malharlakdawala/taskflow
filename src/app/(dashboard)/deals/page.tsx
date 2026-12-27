"use client";

import { useState } from "react";
import Link from "next/link";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { format } from "date-fns";
import { CheckSquare, KanbanSquare, Plus, Settings2, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LostDialog, StagesDialog, WinDialog } from "@/components/crm/deal-dialogs";
import { DealDialog } from "@/components/crm/record-dialogs";
import { StageBadge } from "@/components/crm/record-lists";
import { SimpleSelect } from "@/components/crm/simple-select";
import { Field, FormDialog, PageHeader } from "@/components/crm/ui";
import { UserChip } from "@/components/tasks/user-chip";
import { notify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import { formatMoney, type Deal, type Pipeline } from "@/lib/crm/types";

const NEW_PIPELINE = "__new__";

/** Totals per currency: adding rupees to dollars would be a made-up number. */
function totals(deals: Deal[]): string {
  const sums = new Map<string, number>();
  for (const deal of deals) {
    if (deal.value) sums.set(deal.currency, (sums.get(deal.currency) ?? 0) + deal.value);
  }
  return [...sums].map(([currency, sum]) => formatMoney(sum, currency)).join(" + ");
}

export default function DealsPage() {
  const { data: pipelines, error, reload: reloadPipelines } = useCrm<Pipeline[]>("/api/crm/pipelines");
  const [chosen, setChosen] = useState<string | null>(null);
  const pipeline = pipelines?.find((p) => p.id === chosen) ?? pipelines?.[0];
  const { data: deals, reload, setData } = useCrm<Deal[]>(pipeline ? `/api/crm/deals?pipelineId=${pipeline.id}` : null);
  const [view, setView] = useState<"board" | "table">("board");
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"stages" | "pipeline" | null>(null);
  const [winning, setWinning] = useState<Deal | null>(null);
  const [losing, setLosing] = useState<{ deal: Deal; stageId: string } | null>(null);
  const [newPipeline, setNewPipeline] = useState("");

  const inStage = (stageId: string) =>
    (deals ?? []).filter((d) => d.stageId === stageId).sort((a, b) => a.order - b.order);

  const onDragEnd = async ({ source, destination, draggableId }: DropResult) => {
    const deal = deals?.find((d) => d.id === draggableId);
    const stage = pipeline?.stages.find((s) => s.id === destination?.droppableId);
    if (!deal || !stage || !destination) return;
    if (source.droppableId === destination.droppableId && source.index === destination.index) return;

    const moved = stage.id !== deal.stageId;
    if (moved && stage.kind === "LOST") return setLosing({ deal, stageId: stage.id });

    // Halfway between its new neighbours, so one drag writes one row.
    const others = inStage(stage.id).filter((d) => d.id !== deal.id);
    const before = others[destination.index - 1]?.order;
    const after = others[destination.index]?.order;
    const order =
      before === undefined ? (after === undefined ? 1000 : after - 1000) : after === undefined ? before + 1000 : (before + after) / 2;

    const replace = (next: Deal) => setData((list) => list.map((d) => (d.id === next.id ? next : d)));
    replace({ ...deal, stageId: stage.id, stage, order });
    try {
      const saved = await crmRequest<Deal>(`/api/crm/deals/${deal.id}`, "PATCH", moved ? { stageId: stage.id, order } : { order });
      replace(saved);
      if (moved && stage.kind === "WON" && !saved.project) setWinning(saved);
    } catch (e) {
      replace(deal);
      notify.error("Could not move the deal", errorMessage(e));
    }
  };

  const open = (deals ?? []).filter((d) => d.stage.kind === "OPEN");

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Deals" subtitle={deals ? [`${open.length} open`, totals(open)].filter(Boolean).join(" · ") : "Loading…"}>
        {pipelines && pipeline && (
          <div className="w-40">
            <SimpleSelect label="Pipeline" value={pipeline.id}
              onChange={(id) => (id === NEW_PIPELINE ? setDialog("pipeline") : setChosen(id))}
              options={[...pipelines.map((p) => ({ value: p.id, label: p.name })), { value: NEW_PIPELINE, label: "New pipeline…" }]} />
          </div>
        )}
        <Button variant="outline" size="icon" aria-label={view === "board" ? "Show as table" : "Show as board"} title={view === "board" ? "Table" : "Board"} onClick={() => setView(view === "board" ? "table" : "board")}>
          {view === "board" ? <Table2 className="h-4 w-4" /> : <KanbanSquare className="h-4 w-4" />}
        </Button>
        <Button variant="outline" size="icon" aria-label="Edit stages" title="Edit stages" disabled={!pipeline} onClick={() => setDialog("stages")}><Settings2 className="h-4 w-4" /></Button>
        <Button className="gap-2" disabled={!pipeline?.stages[0]} onClick={() => setAddingTo(pipeline!.stages[0].id)}><Plus className="h-4 w-4" /> New deal</Button>
      </PageHeader>

      {error ? <p className="p-6 text-sm text-muted-foreground">{error}</p> : !pipeline || !deals ? <Skeleton className="m-6 h-64 rounded-xl" /> : view === "table" ? (
        <div className="flex-1 overflow-auto p-6">
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow>{["Deal", "Company", "Stage", "Value", "Expected close", "Owner"].map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {deals.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No deals yet.</TableCell></TableRow>}
                {pipeline.stages.flatMap((s) => inStage(s.id)).map((deal) => (
                  <TableRow key={deal.id}>
                    <TableCell className="max-w-64 truncate font-medium"><Link href={`/deals/${deal.id}`} className="hover:underline">{deal.title}</Link></TableCell>
                    <TableCell>{deal.company && <Link href={`/companies/${deal.company.id}`} className="hover:underline">{deal.company.name}</Link>}</TableCell>
                    <TableCell><StageBadge deal={deal} /></TableCell>
                    <TableCell className="tabular-nums">{formatMoney(deal.value, deal.currency)}</TableCell>
                    <TableCell>{deal.expectedCloseDate && format(new Date(deal.expectedCloseDate), "d MMM yyyy")}</TableCell>
                    <TableCell>{deal.owner && <UserChip user={deal.owner} />}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-x-auto p-6">
          <DragDropContext onDragEnd={(result) => void onDragEnd(result)}>
            <div className="flex h-full min-w-max items-stretch gap-4">
              {pipeline.stages.map((stage) => {
                const cards = inStage(stage.id);
                return (
                  <section key={stage.id} className="flex max-h-full w-72 shrink-0 flex-col rounded-xl border bg-muted/40">
                    <div className="flex items-center gap-2 border-b px-3 py-2.5">
                      <h2 className="truncate text-sm font-semibold">{stage.name}</h2>
                      <span className="text-xs tabular-nums text-muted-foreground">{cards.length}</span>
                      <span className="ml-auto truncate text-xs tabular-nums text-muted-foreground">{totals(cards)}</span>
                      <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Add a deal to ${stage.name}`} onClick={() => setAddingTo(stage.id)}><Plus className="h-3.5 w-3.5" /></Button>
                    </div>
                    <Droppable droppableId={stage.id}>
                      {(drop, over) => (
                        <div ref={drop.innerRef} {...drop.droppableProps} className={cn("min-h-24 flex-1 space-y-2 overflow-y-auto rounded-b-xl p-2", over.isDraggingOver && "bg-primary/5")}>
                          {cards.map((deal, index) => (
                            <Draggable key={deal.id} draggableId={deal.id} index={index}>
                              {(drag, dragging) => (
                                <div ref={drag.innerRef} {...drag.draggableProps} {...drag.dragHandleProps} className={cn("rounded-lg border bg-card p-3 text-sm shadow-sm", dragging.isDragging && "shadow-lg")}>
                                  <Link href={`/deals/${deal.id}`} className="block break-words font-medium hover:underline">{deal.title}</Link>
                                  {deal.company && <p className="truncate text-xs text-muted-foreground">{deal.company.name}</p>}
                                  {deal.nextStep && deal.stage.kind === "OPEN" && <p className="mt-1.5 line-clamp-2 text-xs">Next: {deal.nextStep}</p>}
                                  <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                                    <span className="font-semibold tabular-nums text-foreground">{formatMoney(deal.value, deal.currency)}</span>
                                    {deal.expectedCloseDate && <span>{format(new Date(deal.expectedCloseDate), "d MMM")}</span>}
                                    {deal.score !== null && deal.stage.kind === "OPEN" && <span title="Lead score out of 100">Score {deal.score}</span>}
                                    {deal.openTaskCount > 0 && <span className="ml-auto flex items-center gap-1" title="Open follow-ups"><CheckSquare className="h-3 w-3" /> {deal.openTaskCount}</span>}
                                  </div>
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
        </div>
      )}

      {addingTo && <DealDialog pipeline={pipeline} stageId={addingTo} onClose={() => setAddingTo(null)} onSaved={reload} />}
      {winning && <WinDialog deal={winning} onClose={() => setWinning(null)} onSaved={reload} />}
      {losing && <LostDialog deal={losing.deal} stageId={losing.stageId} onClose={() => setLosing(null)} onSaved={reload} />}
      {dialog === "stages" && pipeline && <StagesDialog pipeline={pipeline} onClose={() => setDialog(null)} onChanged={() => { reloadPipelines(); reload(); }} />}
      {dialog === "pipeline" && (
        <FormDialog title="New pipeline" description="For example Partnerships, or Renewals." submitLabel="Create" canSubmit={Boolean(newPipeline.trim())}
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            const made = await crmRequest<Pipeline>("/api/crm/pipelines", "POST", { name: newPipeline });
            setNewPipeline("");
            setChosen(made.id);
            reloadPipelines();
          }}>
          <Field label="Name" htmlFor="new-pipeline"><Input id="new-pipeline" value={newPipeline} onChange={(e) => setNewPipeline(e.target.value)} maxLength={100} autoFocus /></Field>
        </FormDialog>
      )}
    </div>
  );
}
