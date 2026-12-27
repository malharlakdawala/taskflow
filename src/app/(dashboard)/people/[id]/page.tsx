"use client";

import { use, useState } from "react";
import Link from "next/link";
import { DealDialog, PersonDialog } from "@/components/crm/record-dialogs";
import { DealList, FollowUps } from "@/components/crm/record-lists";
import { RecordPage } from "@/components/crm/record-page";
import { Timeline } from "@/components/crm/timeline";
import { ExternalLink, Fact, Section } from "@/components/crm/ui";
import { useCrm } from "@/lib/crm/client";
import type { PersonDetail } from "@/lib/crm/types";

export default function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: person, reload, ...state } = useCrm<PersonDetail>(`/api/crm/people/${id}`);
  const [dialog, setDialog] = useState<"edit" | "deal" | null>(null);

  return (
    <RecordPage
      kind="people" id={id} state={state} title={person?.name} subtitle={person?.title} onEdit={() => setDialog("edit")}
      deleteNote="Their timeline is deleted. Deals and tasks are kept."
      side={person && (
        <>
          <Section title="Details">
            <dl className="space-y-2.5">
              <Fact label="Company">{person.company && <Link className="text-primary hover:underline" href={`/companies/${person.company.id}`}>{person.company.name}</Link>}</Fact>
              <Fact label="Email">{person.email && <a className="text-primary hover:underline" href={`mailto:${person.email}`}>{person.email}</a>}</Fact>
              <Fact label="Phone">{person.phone && <a className="text-primary hover:underline" href={`tel:${person.phone}`}>{person.phone}</a>}</Fact>
              <Fact label="LinkedIn">{person.linkedinUrl && <ExternalLink url={person.linkedinUrl} />}</Fact>
            </dl>
          </Section>
          <DealList deals={person.deals} onAdd={() => setDialog("deal")} />
          {person.tickets.length > 0 && <FollowUps title="Tickets they reported" tasks={person.tickets} />}
        </>
      )}
    >
      <Timeline link="personId" id={id} />
      {person && dialog === "edit" && <PersonDialog person={person} onClose={() => setDialog(null)} onSaved={reload} />}
      {person && dialog === "deal" && <DealDialog person={person} company={person.company ?? undefined} onClose={() => setDialog(null)} onSaved={reload} />}
    </RecordPage>
  );
}
