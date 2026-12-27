"use client";

import { Suspense, use } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { format } from "date-fns";
import { ChartNoAxesGantt, KeyRound, List } from "lucide-react";
import { ProjectDot } from "@/components/projects/project-badge";
import { StatusBadge } from "@/components/tasks/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Timeline } from "@/components/crm/timeline";
import { Empty, Fact, PageHeader, Section } from "@/components/crm/ui";
import { DocList } from "@/components/hub/doc-list";
import { ResourceList } from "@/components/hub/resource-list";
import { ProjectBoard } from "@/components/hub/project-board";
import { cn } from "@/lib/utils";
import { useCrm } from "@/lib/crm/client";
import type { Project, Task } from "@/lib/types";

const TABS = { overview: "Overview", board: "Board", docs: "Docs", files: "Files & links", activity: "Activity" };

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Suspense><ProjectHome id={id} /></Suspense>;
}

/** Everything about one project in one place. The tab is in the URL, so it can be linked to. */
function ProjectHome({ id }: { id: string }) {
  const router = useRouter();
  const wanted = useSearchParams().get("tab") ?? "";
  const tab = wanted in TABS ? wanted : "overview";
  const { data: project, error } = useCrm<Project>(`/api/projects/${id}`);
  const back = { href: "/projects", label: "Projects" };
  if (!project) {
    return (
      <div>
        <PageHeader back={back} title={error ?? "Loading…"} />
        {!error && <Skeleton className="m-6 h-40 rounded-xl" />}
      </div>
    );
  }
  const canEdit = project.myRole === "EDITOR";
  return (
    <div>
      <PageHeader back={back} title={<span className="flex items-center gap-2"><ProjectDot color={project.color} /> {project.name}</span>}
        subtitle={`${project.doneCount} of ${project.taskCount} tasks done`}>
        <Button variant="outline" className="gap-2" nativeButton={false} render={<Link href={`/list?project=${id}`} />}><List className="h-4 w-4" /> Tasks</Button>
        <Button variant="outline" className="gap-2" nativeButton={false} render={<Link href={`/projects/${id}/gantt`} />}><ChartNoAxesGantt className="h-4 w-4" /> Timeline</Button>
        <Button variant="outline" className="gap-2" nativeButton={false} render={<Link href={`/projects/${id}/vault`} />}><KeyRound className="h-4 w-4" /> Vault</Button>
      </PageHeader>
      <Tabs value={tab} onValueChange={(next) => router.replace(`/projects/${id}?tab=${next}`, { scroll: false })} className={cn("mx-auto p-6", tab === "board" ? "max-w-none" : "max-w-4xl")}>
        <TabsList>{Object.entries(TABS).map(([key, label]) => <TabsTrigger key={key} value={key} className="px-3">{label}</TabsTrigger>)}</TabsList>
        <TabsContent value="overview" className="mt-4 space-y-4">
          {(project.description || project.company) && (
            <Section title="About">
              <dl className="space-y-3">
                <Fact label="Client">{project.company && <Link href={`/companies/${project.company.id}`} className="text-primary hover:underline">{project.company.name}</Link>}</Fact>
                <Fact label="Description">{project.description && <span className="whitespace-pre-wrap">{project.description}</span>}</Fact>
              </dl>
            </Section>
          )}
          <OpenTasks projectId={id} />
        </TabsContent>
        <TabsContent value="board" className="mt-4"><ProjectBoard projectId={id} canEdit={canEdit} /></TabsContent>
        <TabsContent value="docs" className="mt-4"><DocList place={{ projectId: id }} canEdit={canEdit} /></TabsContent>
        <TabsContent value="files" className="mt-4"><ResourceList place={{ projectId: id }} canEdit={canEdit} /></TabsContent>
        <TabsContent value="activity" className="mt-4"><Timeline link="projectId" id={id} canAdd={canEdit} /></TabsContent>
      </Tabs>
    </div>
  );
}

function OpenTasks({ projectId }: { projectId: string }) {
  const { data, error } = useCrm<Task[]>(`/api/tasks?project=${projectId}`);
  const open = data?.filter((task) => task.status !== "DONE")
    // Soonest due first; undated ones after.
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  return (
    <Section title={open ? `Open tasks (${open.length})` : "Open tasks"}>
      {error ? <Empty>{error}</Empty> : !open ? <Skeleton className="h-16" /> : open.length === 0 ? <Empty>Nothing open.</Empty> : (
        <ul>
          {open.slice(0, 8).map((task) => (
            <li key={task.id} className="flex items-center gap-3 py-1.5 text-sm">
              <Link href={`/tasks/${task.id}`} className="min-w-0 flex-1 truncate hover:underline">{task.title}</Link>
              {task.dueDate && <span className="shrink-0 text-xs text-muted-foreground">{format(new Date(task.dueDate), "d MMM")}</span>}
              <StatusBadge status={task.status} />
            </li>
          ))}
        </ul>
      )}
      {open && open.length > 8 && <Link href={`/list?project=${projectId}`} className="mt-2 inline-block text-sm text-primary hover:underline">See all</Link>}
    </Section>
  );
}
