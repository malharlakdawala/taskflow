"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Empty, Section } from "@/components/crm/ui";
import { crmRequest, errorMessage, useCrm } from "@/lib/crm/client";
import type { HubPlace, PageSummary } from "@/lib/hub-types";
import { notify } from "@/lib/notify";

const query = ({ projectId, companyId }: HubPlace) =>
  projectId ? `?projectId=${projectId}` : companyId ? `?companyId=${companyId}` : "";

/** The docs of a project or company as a tree. With an empty `place`, your private notes. */
export function DocList({ place, title = "Docs", noun = "doc", canEdit = true }: {
  place: HubPlace;
  title?: string;
  noun?: string;
  canEdit?: boolean;
}) {
  const router = useRouter();
  const { data: pages, error } = useCrm<PageSummary[]>(`/api/pages${query(place)}`);
  const [isAdding, setIsAdding] = useState(false);

  const add = async (parentId?: string) => {
    setIsAdding(true);
    try {
      const page = await crmRequest<PageSummary>("/api/pages", "POST", { ...place, parentId, title: "Untitled" });
      router.push(`/docs/${page.id}`);
    } catch (e) {
      notify.error(`Could not add a ${noun}`, errorMessage(e));
      setIsAdding(false);
    }
  };

  const known = new Set(pages?.map((page) => page.id));
  // A page whose parent isn't in the list is shown at the top rather than lost.
  const childrenOf = (parentId: string | null) =>
    pages?.filter((page) => (parentId === null ? !page.parentId || !known.has(page.parentId) : page.parentId === parentId)) ?? [];

  const branch = (parentId: string | null, depth: number) => childrenOf(parentId).map((page) => (
    <li key={page.id}>
      <div className="group flex items-center gap-2 rounded-lg py-1.5 pr-1 hover:bg-muted/60" style={{ paddingLeft: 8 + Math.min(depth, 6) * 20 }}>
        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
        <Link href={`/docs/${page.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">{page.title}</Link>
        <span className="shrink-0 text-xs text-muted-foreground">{format(new Date(page.updatedAt), "d MMM")}</span>
        {canEdit && (
          <Button variant="ghost" size="icon" className="h-6 w-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" aria-label={`Add a page inside ${page.title}`} disabled={isAdding} onClick={() => void add(page.id)}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      {childrenOf(page.id).length > 0 && <ul>{branch(page.id, depth + 1)}</ul>}
    </li>
  ));

  return (
    <Section title={title} action={canEdit && (
      <Button variant="ghost" size="sm" className="gap-1" disabled={isAdding} onClick={() => void add()}><Plus className="h-3.5 w-3.5" /> New {noun}</Button>
    )}>
      {error ? <Empty>{error}</Empty> : !pages ? <Skeleton className="h-16" /> : pages.length === 0 ? <Empty>No {noun}s yet.</Empty> : <ul>{branch(null, 0)}</ul>}
    </Section>
  );
}
