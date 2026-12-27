"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Field, FormDialog } from "@/components/crm/ui";
import { notify } from "@/lib/notify";
import { crmRequest } from "@/lib/crm/client";
import { parseCsv, toImportRows } from "@/lib/crm/csv";
import type { ImportResult } from "@/lib/crm/types";
import { IMPORT_BATCH_SIZE, type ImportRow } from "@/lib/crm/validation";

export function ImportDialog({ kind, onClose, onImported }: {
  kind: "people" | "companies";
  onClose: () => void;
  onImported: () => void;
}) {
  const [parsed, setParsed] = useState<{ rows: ImportRow[]; ignored: string[] } | null>(null);
  const [done, setDone] = useState(0);
  const usable = parsed?.rows.filter((row) => row.name || row.email || row.domain || row.company) ?? [];

  const run = async () => {
    const total: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] };
    try {
      for (let i = 0; i < usable.length; i += IMPORT_BATCH_SIZE) {
        const result = await crmRequest<ImportResult>("/api/crm/import", "POST", {
          kind, rows: usable.slice(i, i + IMPORT_BATCH_SIZE),
        });
        total.created += result.created;
        total.updated += result.updated;
        total.skipped += result.skipped;
        total.errors.push(...result.errors.map((e) => ({ ...e, row: e.row + i })));
        setDone(Math.min(i + IMPORT_BATCH_SIZE, usable.length));
      }
    } finally {
      // Batches already sent are saved even when a later one fails.
      onImported();
    }
    const summary = `${total.created} added, ${total.updated} updated, ${total.skipped} already there`;
    if (total.errors.length) {
      const first = total.errors[0];
      notify.error(`${total.errors.length} rows were not imported`, `${summary}. First problem, ${usable[first.row]?.name ?? usable[first.row]?.email ?? "unnamed row"}: ${first.message}`);
    } else notify.success("Import finished", summary);
  };

  return (
    <FormDialog
      title={`Import ${kind}`}
      description={`A CSV file with a header row. ${kind === "people" ? "People are matched by email" : "Companies are matched by website"}, so importing twice does not make duplicates.`}
      submitLabel={usable.length ? `Import ${usable.length} ${kind}` : "Import"}
      canSubmit={usable.length > 0}
      onSubmit={run}
      onClose={onClose}
    >
      <Field label="CSV file" htmlFor="crm-import">
        <Input
          id="crm-import" type="file" accept=".csv,text/csv"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            setDone(0);
            setParsed(file ? toImportRows(parseCsv(await file.text()), kind) : null);
          }}
        />
      </Field>
      {parsed && (
        <p className="text-sm text-muted-foreground">
          {usable.length === 0 ? "No usable rows found. The file needs a Name or Email column." : `Ready: ${usable.slice(0, 3).map((r) => r.name ?? r.email ?? r.company ?? r.domain).join(", ")}${usable.length > 3 ? "…" : ""}`}
          {parsed.ignored.length > 0 && ` Columns left out: ${parsed.ignored.slice(0, 8).join(", ")}.`}
          {done > 0 && ` ${done} of ${usable.length} done.`}
        </p>
      )}
    </FormDialog>
  );
}
