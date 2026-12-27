import { NextResponse } from "next/server";
import { requireMember } from "@/lib/auth";
import { formatZodError } from "@/lib/validation";
import { importSchema } from "@/lib/crm/validation";
import { CrmInputError, upsertCompany, upsertPerson } from "@/lib/crm/records";
import type { ImportResult } from "@/lib/crm/types";

/**
 * One batch of a CSV import. The dialog parses the file in the browser and
 * sends it in small batches (see IMPORT_BATCH_SIZE), so a long list never
 * depends on one request finishing.
 *
 * Rows go through the same upserts as everything else: a person is matched by
 * email and a company by domain, and an existing record only has blanks filled
 * in. Importing the same file twice therefore creates nothing the second time.
 * One bad row is reported and skipped rather than failing the batch.
 */
export async function POST(request: Request) {
  const guard = await requireMember();
  if (!guard.ok) return guard.response;

  const parsed = importSchema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json(formatZodError(parsed.error), { status: 400 });
  const { kind, rows } = parsed.data;

  const result: ImportResult = { created: 0, updated: 0, skipped: 0, errors: [] };

  for (const [index, row] of rows.entries()) {
    try {
      const outcome =
        kind === "companies"
          ? await upsertCompany({ name: row.name ?? row.company, domain: row.domain, description: row.description })
          : await upsertPerson({
              name: row.name,
              email: row.email,
              phone: row.phone,
              title: row.title,
              linkedinUrl: row.linkedinUrl,
              companyName: row.company,
              companyDomain: row.domain,
            });
      if (outcome.created) result.created += 1;
      else if (outcome.updated) result.updated += 1;
      else result.skipped += 1;
    } catch (error) {
      result.errors.push({
        row: index,
        message: error instanceof CrmInputError ? error.message : "Could not import this row",
      });
      if (!(error instanceof CrmInputError)) console.error("CRM import row failed:", error);
    }
  }

  return NextResponse.json(result);
}
