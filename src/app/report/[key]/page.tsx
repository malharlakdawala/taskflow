import { notFound } from "next/navigation";
import { resolveIntakeKey } from "@/lib/intake/resolve";
import { ReportForm } from "@/components/portal/report-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Report an issue" };

/** The public report form for one project. The key in the URL is the only credential. */
export default async function ReportPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const intake = await resolveIntakeKey(key);
  if (!intake) notFound();

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-10">
      <div className="mx-auto max-w-2xl">
        <ReportForm projectKey={key} title={intake.title} areas={intake.areas} />
      </div>
    </div>
  );
}
