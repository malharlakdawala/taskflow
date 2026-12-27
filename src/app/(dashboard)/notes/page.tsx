import { DocList } from "@/components/hub/doc-list";
import { PageHeader } from "@/components/crm/ui";

export default function NotesPage() {
  return (
    <div>
      <PageHeader title="Notes" subtitle="Private to you. Turn any line into a task." />
      <div className="mx-auto max-w-3xl p-6">
        <DocList place={{}} title="My notes" noun="note" />
      </div>
    </div>
  );
}
