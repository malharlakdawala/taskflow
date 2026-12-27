"use client";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { AssigneePicker } from "@/components/tasks/assignee-picker";
import { useCurrentUser } from "@/components/providers/current-user";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Empty, Section } from "@/components/crm/ui";
import { notify } from "@/lib/notify";
import { cn, displayName } from "@/lib/utils";
import { crmRequest, errorMessage } from "@/lib/crm/client";
import { formatMoney, type Deal, type FollowUp } from "@/lib/crm/types";

export function StageBadge({ deal }: { deal: Pick<Deal, "stage"> }) {
  return (
    <Badge variant={deal.stage.kind === "LOST" ? "outline" : deal.stage.kind === "WON" ? "default" : "secondary"}>
      {deal.stage.name}
    </Badge>
  );
}

export function DealList({ deals, onAdd }: { deals: Deal[]; onAdd: () => void }) {
  return (
    <Section title="Deals" action={<Button size="sm" variant="ghost" onClick={onAdd}>Add</Button>}>
      {deals.length === 0 ? <Empty>No deals yet.</Empty> : (
        <ul className="space-y-2">
          {deals.map((deal) => (
            <li key={deal.id} className="flex items-center gap-2 text-sm">
              <Link href={`/deals/${deal.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">{deal.title}</Link>
              <span className="tabular-nums text-muted-foreground">{formatMoney(deal.value, deal.currency)}</span>
              <StageBadge deal={deal} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Tasks tied to a record. They are ordinary tasks, so reminders and notifications just work. */
export function FollowUps({ tasks, link, title = "Follow-ups", onChanged }: {
  tasks: FollowUp[];
  /** Absent makes the list read-only. */
  link?: { dealId: string } | { companyId: string };
  title?: string;
  onChanged?: () => void;
}) {
  const me = useCurrentUser();
  const [name, setName] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [assigneeId, setAssigneeId] = useState<string | null>(me?.id ?? null);
  const [isSaving, setIsSaving] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setIsSaving(true);
    try {
      await action();
      onChanged?.();
      return true;
    } catch (error) {
      notify.error("Could not save the follow-up", errorMessage(error));
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Section title={title}>
      {tasks.length === 0 && <Empty>None yet.</Empty>}
      <ul className="space-y-2">
        {tasks.map((task) => (
          <li key={task.id} className="flex items-center gap-2 text-sm">
            {link && (
              <Checkbox
                aria-label={`Mark ${task.title} done`}
                checked={task.status === "DONE"}
                disabled={isSaving}
                onCheckedChange={(done) =>
                  void run(() => crmRequest(`/api/tasks/${task.id}`, "PATCH", { status: done ? "DONE" : "TODO" }))
                }
              />
            )}
            <Link href={`/tasks/${task.id}`} className={cn("min-w-0 flex-1 truncate hover:underline", task.status === "DONE" && "text-muted-foreground line-through")}>{task.title}</Link>
            <span className="shrink-0 text-xs text-muted-foreground">
              {[task.dueDate && format(new Date(task.dueDate), "d MMM"), task.assignee && displayName(task.assignee)].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {link && (
        <form
          className="mt-3 grid gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            const saved = await run(() =>
              crmRequest("/api/tasks", "POST", { title: name, dueDate: dueDate || null, assigneeId, ...link })
            );
            if (saved) {
              setName("");
              setDueDate("");
            }
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Next step, e.g. Send proposal" aria-label="Follow-up" maxLength={500} />
          {name.trim() && (
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" className="w-36" value={dueDate} onChange={(e) => setDueDate(e.target.value)} aria-label="Due date" />
              <AssigneePicker value={assigneeId} onChange={setAssigneeId} />
              <Button size="sm" type="submit" disabled={isSaving}>Add</Button>
            </div>
          )}
        </form>
      )}
    </Section>
  );
}
