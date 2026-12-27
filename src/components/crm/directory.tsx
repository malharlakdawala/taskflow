"use client";

import { useDeferredValue, useState } from "react";
import Link from "next/link";
import { Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ImportDialog } from "@/components/crm/import-dialog";
import { CompanyDialog, PersonDialog } from "@/components/crm/record-dialogs";
import { PageHeader } from "@/components/crm/ui";
import { UserChip } from "@/components/tasks/user-chip";
import { useCrm } from "@/lib/crm/client";
import type { Company, Person } from "@/lib/crm/types";

const COPY = {
  companies: { title: "Companies", one: "company", many: "companies", columns: ["Name", "Website", "People", "Deals", "Projects", "Owner"] },
  people: { title: "People", one: "person", many: "people", columns: ["Name", "Email", "Company", "Job title", "Phone"] },
};

/** The companies and people lists: the same screen over two kinds of record. */
export function Directory({ kind }: { kind: "companies" | "people" }) {
  const copy = COPY[kind];
  const { data, error, isLoading, reload } = useCrm<(Company | Person)[]>(`/api/crm/${kind}`);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"new" | "import" | null>(null);
  const needle = useDeferredValue(query).trim().toLowerCase();

  const rows = (data ?? []).filter((row) => {
    const text = "company" in row ? [row.name, row.email, row.company?.name, row.title] : [row.name, (row as Company).domain];
    return text.some((value) => value?.toLowerCase().includes(needle));
  });

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={copy.title} subtitle={data ? `${data.length} ${data.length === 1 ? copy.one : copy.many}` : "Loading…"}>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" aria-label={`Search ${copy.many}`} className="w-48" />
        <Button variant="outline" className="gap-2" onClick={() => setDialog("import")}><Upload className="h-4 w-4" /> Import CSV</Button>
        <Button className="gap-2" onClick={() => setDialog("new")}><Plus className="h-4 w-4" /> New {copy.one}</Button>
      </PageHeader>
      <div className="flex-1 overflow-auto p-6">
        {isLoading ? <Skeleton className="h-40 w-full rounded-xl" /> : error ? (
          <p className="text-sm text-muted-foreground">{error} <button className="underline" onClick={reload}>Try again</button></p>
        ) : rows.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{needle ? "Nothing matches your search." : `No ${copy.many} yet. Add one, or import a CSV.`}</p>
        ) : (
          <div className="rounded-xl border bg-card">
            <Table>
              <TableHeader><TableRow>{copy.columns.map((c) => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="max-w-64 truncate font-medium"><Link href={`/${kind}/${row.id}`} className="hover:underline">{row.name}</Link></TableCell>
                    {"company" in row ? (
                      <>
                        <TableCell>{row.email}</TableCell>
                        <TableCell>{row.company && <Link href={`/companies/${row.company.id}`} className="hover:underline">{row.company.name}</Link>}</TableCell>
                        <TableCell>{row.title}</TableCell>
                        <TableCell>{row.phone}</TableCell>
                      </>
                    ) : (
                      <CompanyCells company={row as Company} />
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {dialog === "import" && <ImportDialog kind={kind} onClose={() => setDialog(null)} onImported={reload} />}
      {dialog === "new" && (kind === "companies"
        ? <CompanyDialog onClose={() => setDialog(null)} onSaved={reload} />
        : <PersonDialog onClose={() => setDialog(null)} onSaved={reload} />)}
    </div>
  );
}

function CompanyCells({ company }: { company: Company }) {
  return (
    <>
      <TableCell>{company.domain}</TableCell>
      <TableCell className="tabular-nums">{company.peopleCount}</TableCell>
      <TableCell className="tabular-nums">{company.dealCount}</TableCell>
      <TableCell className="tabular-nums">{company.projectCount}</TableCell>
      <TableCell>{company.owner && <UserChip user={company.owner} />}</TableCell>
    </>
  );
}
