"use client";

import { use, useState } from "react";
import Link from "next/link";
import { ProjectDot } from "@/components/projects/project-badge";
import { UserChip } from "@/components/tasks/user-chip";
import { Button } from "@/components/ui/button";
import { CompanyDialog, DealDialog, PersonDialog } from "@/components/crm/record-dialogs";
import { DealList, FollowUps } from "@/components/crm/record-lists";
import { RecordPage } from "@/components/crm/record-page";
import { Timeline } from "@/components/crm/timeline";
import { DocList } from "@/components/hub/doc-list";
import { ResourceList } from "@/components/hub/resource-list";
import { Empty, ExternalLink, Fact, Section } from "@/components/crm/ui";
import { useCrm } from "@/lib/crm/client";
import type { CompanyDetail } from "@/lib/crm/types";

export default function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: company, reload, ...state } = useCrm<CompanyDetail>(`/api/crm/companies/${id}`);
  const [dialog, setDialog] = useState<"edit" | "person" | "deal" | null>(null);
  const [version, setVersion] = useState(0);
  const refresh = () => {
    reload();
    setVersion((v) => v + 1);
  };
  const close = () => setDialog(null);

  return (
    <RecordPage
      kind="companies" id={id} state={state} title={company?.name} subtitle={company?.domain} onEdit={() => setDialog("edit")}
      deleteNote="Its timeline is deleted. Docs and files have to be removed first. Its people, deals, projects and tasks are kept."
      side={company && (
        <>
          <Section title="Details">
            <dl className="space-y-2.5">
              <Fact label="Website">{(company.website || company.domain) && <ExternalLink url={(company.website || company.domain)!} />}</Fact>
              <Fact label="Owner">{company.owner && <UserChip user={company.owner} />}</Fact>
              <Fact label="About">{company.description && <span className="whitespace-pre-wrap">{company.description}</span>}</Fact>
            </dl>
          </Section>
          <Section title="People" action={<Button size="sm" variant="ghost" onClick={() => setDialog("person")}>Add</Button>}>
            {company.people.length === 0 ? <Empty>No people yet.</Empty> : (
              <ul className="space-y-2 text-sm">
                {company.people.map((person) => (
                  <li key={person.id} className="truncate">
                    <Link href={`/people/${person.id}`} className="font-medium hover:underline">{person.name}</Link>
                    <span className="text-muted-foreground">{person.title && ` · ${person.title}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <DealList deals={company.deals} onAdd={() => setDialog("deal")} />
          <FollowUps tasks={company.tasks} link={{ companyId: id }} onChanged={reload} />
          <Section title="Projects">
            {company.projects.length === 0 ? <Empty>Win a deal to start one.</Empty> : (
              <ul className="space-y-2 text-sm">
                {company.projects.map((project) => (
                  <li key={project.id}>
                    <Link href={`/list?project=${project.id}`} className="flex items-center gap-2 hover:underline">
                      <ProjectDot color={project.color} /> <span className="truncate">{project.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    >
      <DocList place={{ companyId: id }} />
      <ResourceList place={{ companyId: id }} />
      <Timeline link="companyId" id={id} version={version} />
      {company && dialog === "edit" && <CompanyDialog company={company} onClose={close} onSaved={refresh} />}
      {company && dialog === "person" && <PersonDialog company={company} onClose={close} onSaved={refresh} />}
      {company && dialog === "deal" && <DealDialog company={company} onClose={close} onSaved={refresh} />}
    </RecordPage>
  );
}
