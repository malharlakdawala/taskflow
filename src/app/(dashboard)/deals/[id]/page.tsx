"use client";

import { use, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { Trophy } from "lucide-react";
import { UserChip } from "@/components/tasks/user-chip";
import { Button } from "@/components/ui/button";
import { LostDialog, WinDialog } from "@/components/crm/deal-dialogs";
import { DealDialog } from "@/components/crm/record-dialogs";
import { FollowUps, StageBadge } from "@/components/crm/record-lists";
import { RecordPage } from "@/components/crm/record-page";
import { SimpleSelect } from "@/components/crm/simple-select";
import { Timeline } from "@/components/crm/timeline";
import { Fact, Section } from "@/components/crm/ui";
import { notify } from "@/lib/notify";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import { formatMoney, type DealDetail, type Pipeline } from "@/lib/crm/types";

export default function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: deal, reload, ...state } = useCrm<DealDetail>(`/api/crm/deals/${id}`);
  const { data: pipelines } = useCrm<Pipeline[]>("/api/crm/pipelines");
  const [dialog, setDialog] = useState<"edit" | "win" | null>(null);
  const [losingTo, setLosingTo] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = () => {
    reload();
    setVersion((v) => v + 1);
  };
  const stages = pipelines?.find((p) => p.id === deal?.pipelineId)?.stages ?? [];

  const moveTo = async (stageId: string) => {
    const stage = stages.find((s) => s.id === stageId);
    if (!deal || !stage || stage.id === deal.stageId) return;
    if (stage.kind === "LOST") return setLosingTo(stageId);
    try {
      await crmRequest(`/api/crm/deals/${id}`, "PATCH", { stageId });
      refresh();
      if (stage.kind === "WON" && !deal.project) setDialog("win");
    } catch (error) {
      notify.error("Could not move the deal", errorMessage(error));
    }
  };

  return (
    <RecordPage
      kind="deals" id={id} state={state} title={deal?.title} onEdit={() => setDialog("edit")}
      subtitle={deal && <span className="flex items-center gap-2"><StageBadge deal={deal} /> {formatMoney(deal.value, deal.currency)}</span>}
      deleteNote="Its timeline is deleted. Follow-up tasks and any project it became are kept."
      actions={deal && !deal.project && deal.stage.kind !== "LOST" && (
        <Button className="gap-2" onClick={() => setDialog("win")}>
          <Trophy className="h-4 w-4" /> {deal.stage.kind === "WON" ? "Start project" : "Deal won"}
        </Button>
      )}
      side={deal && (
        <>
          <Section title="Details">
            <dl className="space-y-2.5">
              <Fact label="Stage">{stages.length > 0 && <SimpleSelect label="Stage" value={deal.stageId} onChange={(stage) => void moveTo(stage)} options={stages.map((s) => ({ value: s.id, label: s.name }))} />}</Fact>
              <Fact label="Next step">{deal.nextStep && <>{deal.nextStep}{deal.nextStepAt && <span className="text-muted-foreground"> · {format(new Date(deal.nextStepAt), "d MMM")}</span>}</>}</Fact>
              <Fact label="Score">{deal.score !== null && `${deal.score} / 100`}</Fact>
              <Fact label="Last contact">{deal.lastContactAt && format(new Date(deal.lastContactAt), "d MMM yyyy")}</Fact>
              <Fact label="Lead source">{deal.leadSource}</Fact>
              <Fact label="Company">{deal.company && <Link className="text-primary hover:underline" href={`/companies/${deal.company.id}`}>{deal.company.name}</Link>}</Fact>
              <Fact label="People">{deal.people.length > 0 && deal.people.map((person) => (
                <Link key={person.id} className="block text-primary hover:underline" href={`/people/${person.id}`}>{person.name}</Link>
              ))}</Fact>
              <Fact label="Owner">{deal.owner && <UserChip user={deal.owner} />}</Fact>
              <Fact label="Expected close">{deal.expectedCloseDate && format(new Date(deal.expectedCloseDate), "d MMM yyyy")}</Fact>
              <Fact label="Closed">{deal.closedAt && format(new Date(deal.closedAt), "d MMM yyyy")}</Fact>
              <Fact label="Why it was lost">{deal.lostReason}</Fact>
              <Fact label="Project">{deal.project && <Link className="text-primary hover:underline" href={`/list?project=${deal.project.id}`}>{deal.project.name}</Link>}</Fact>
              <Fact label="Notes">{deal.description && <span className="whitespace-pre-wrap">{deal.description}</span>}</Fact>
            </dl>
          </Section>
          <FollowUps tasks={deal.tasks} link={{ dealId: id }} onChanged={reload} />
        </>
      )}
    >
      <Timeline link="dealId" id={id} version={version} />
      {deal && dialog === "edit" && <DealDialog deal={deal} onClose={() => setDialog(null)} onSaved={refresh} />}
      {deal && dialog === "win" && <WinDialog deal={deal} onClose={() => setDialog(null)} onSaved={refresh} />}
      {deal && losingTo && <LostDialog deal={deal} stageId={losingTo} onClose={() => setLosingTo(null)} onSaved={refresh} />}
    </RecordPage>
  );
}
