"use client";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, Fact, PageHeader } from "@/components/crm/ui";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import type { DealChange, Lead } from "@/lib/crm/suggestion-schema";
import { formatMoney, type Pipeline } from "@/lib/crm/types";

type Suggestion = {
  id: string;
  title: string;
  reason: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  source: string;
  deal: { id: string; title: string; currency: string; stage: { name: string } } | null;
  createdAt: string;
} & ({ kind: "NEW_LEAD"; payload: Lead } | { kind: "DEAL_CHANGE"; payload: DealChange });

const CONFIDENCE = { HIGH: "Sure", MEDIUM: "Fairly sure", LOW: "A guess" };
const day = (value?: string) => value && format(new Date(value), "d MMM yyyy");

/** What an agent found and wants to add or change. Nothing is applied until someone approves it. */
export default function ApprovalsPage() {
  const { data, error, setData, reload } = useCrm<Suggestion[]>("/api/crm/suggestions");
  const { data: pipelines } = useCrm<Pipeline[]>("/api/crm/pipelines");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string[]>([]);

  const stageName = (id?: string) => pipelines?.flatMap((p) => p.stages).find((s) => s.id === id)?.name;

  async function decide(suggestion: Suggestion, decision: "approve" | "dismiss") {
    setProblem(null);
    setBusy((ids) => [...ids, suggestion.id]);
    try {
      await crmRequest(`/api/crm/suggestions/${suggestion.id}`, "POST", { decision });
      setData((rows) => rows.filter((row) => row.id !== suggestion.id));
    } catch (error) {
      setProblem(`${suggestion.title}: ${errorMessage(error) ?? "could not save that"}`);
      reload();
    } finally {
      setBusy((ids) => ids.filter((id) => id !== suggestion.id));
    }
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Approvals" subtitle="Leads and deal changes found for you. Nothing is saved until you approve it." />
      <div className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto grid max-w-3xl gap-3">
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          {error ? <Empty>{error}</Empty> : !data ? <Skeleton className="h-40 rounded-xl" /> : data.length === 0 ? <Empty>Nothing is waiting for you.</Empty> : data.map((suggestion) => {
            const isLead = suggestion.kind === "NEW_LEAD";
            const fields: DealChange = isLead ? suggestion.payload.deal : suggestion.payload;
            const lead = isLead ? suggestion.payload : null;
            const person = lead?.person;
            const waiting = busy.includes(suggestion.id);
            return (
              <article key={suggestion.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="min-w-0 break-words text-sm font-semibold">{suggestion.title}</h2>
                  <Badge variant="secondary">{isLead ? "New lead" : "Deal change"}</Badge>
                  <Badge variant="outline">{CONFIDENCE[suggestion.confidence]}</Badge>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{suggestion.reason}</p>
                <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Fact label="Deal">{suggestion.deal && <Link className="text-primary hover:underline" href={`/deals/${suggestion.deal.id}`}>{suggestion.deal.title}</Link>}</Fact>
                  <Fact label="Company">{lead?.company && [lead.company.name, lead.company.domain].filter(Boolean).join(" · ")}</Fact>
                  <Fact label="Person">{person && [person.name, person.title, person.email, person.phone].filter(Boolean).join(" · ")}</Fact>
                  <Fact label="What they want">{lead?.deal.description}</Fact>
                  <Fact label="Stage">{fields.stageId && [suggestion.deal?.stage.name, stageName(fields.stageId) ?? "Unknown stage"].filter(Boolean).join(" → ")}</Fact>
                  <Fact label="Why it was lost">{fields.lostReason}</Fact>
                  <Fact label="Value">{fields.value !== undefined && formatMoney(fields.value, fields.currency ?? suggestion.deal?.currency ?? "USD")}</Fact>
                  <Fact label="Score">{fields.score !== undefined && `${fields.score} / 100`}</Fact>
                  <Fact label="Next step">{(fields.nextStep || fields.nextStepAt) && [fields.nextStep, day(fields.nextStepAt)].filter(Boolean).join(" · ")}</Fact>
                  <Fact label="Last contact">{day(fields.lastContactAt)}</Fact>
                </dl>
                <div className="mt-4 flex items-center gap-2">
                  <Button size="sm" disabled={waiting} onClick={() => void decide(suggestion, "approve")}>Approve</Button>
                  <Button size="sm" variant="outline" disabled={waiting} onClick={() => void decide(suggestion, "dismiss")}>Dismiss</Button>
                  <span className="ml-auto text-xs text-muted-foreground">Found in {suggestion.source}, {format(new Date(suggestion.createdAt), "d MMM")}</span>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
