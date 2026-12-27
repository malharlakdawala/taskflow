"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/crm/ui";
import { notify } from "@/lib/notify";
import { crmRequest, errorMessage } from "@/lib/crm/client";

/** Header, delete flow and two-column layout shared by the three record pages. */
export function RecordPage({ kind, id, state, title, subtitle, actions, onEdit, deleteNote, side, children }: {
  kind: "companies" | "people" | "deals";
  id: string;
  state: { isLoading: boolean; error?: string };
  title?: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  onEdit: () => void;
  deleteNote: string;
  side: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [isDeleting, setIsDeleting] = useState(false);
  const back = { href: `/${kind}`, label: kind.charAt(0).toUpperCase() + kind.slice(1) };
  if (title === undefined) {
    return (
      <div>
        <PageHeader back={back} title={state.isLoading ? "Loading…" : (state.error ?? "Not found")} />
        {state.isLoading && <Skeleton className="m-6 h-40 rounded-xl" />}
      </div>
    );
  }
  return (
    <div>
      <PageHeader back={back} title={title} subtitle={subtitle}>
        {actions}
        <Button variant="outline" className="gap-2" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit</Button>
        <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => setIsDeleting(true)}><Trash2 className="h-4 w-4" /></Button>
      </PageHeader>
      <div className="mx-auto grid max-w-6xl gap-4 p-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4 lg:order-2">{side}</div>
        <div className="min-w-0 space-y-4 lg:order-1">{children}</div>
      </div>
      <ConfirmDialog
        open={isDeleting} onOpenChange={setIsDeleting} title={`Delete ${title}?`} description={deleteNote}
        confirmLabel="Delete" destructive
        onConfirm={async () => {
          try {
            await crmRequest(`/api/crm/${kind}/${id}`, "DELETE");
            router.push(back.href);
          } catch (error) {
            notify.error("Could not delete", errorMessage(error));
          }
        }}
      />
    </div>
  );
}
