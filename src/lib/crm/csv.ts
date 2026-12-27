import type { ImportRow } from "@/lib/crm/validation";

/** Parses CSV text (RFC 4180: quoted cells, doubled quotes, line breaks in cells). */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  // Excel writes semicolons in some locales; judge by the header line.
  const header = source.split(/\r?\n/, 1)[0];
  const delimiter = [",", ";", "\t"].reduce((best, d) =>
    header.split(d).length > header.split(best).length ? d : best
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      rows.push([...row, cell]);
      row = [];
      cell = "";
    } else cell += char;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

type Field = keyof ImportRow | "firstName" | "lastName";

/** Header names seen in Google Contacts, HubSpot, LinkedIn and hand-made exports. */
const HEADERS: Record<string, Field> = {
  name: "name", fullname: "name", contactname: "name",
  firstname: "firstName", givenname: "firstName", lastname: "lastName", familyname: "lastName", surname: "lastName",
  email: "email", emailaddress: "email", email1value: "email", workemail: "email",
  phone: "phone", phonenumber: "phone", mobile: "phone", mobilephonenumber: "phone", phone1value: "phone",
  title: "title", jobtitle: "title", position: "title", role: "title", organizationtitle: "title",
  linkedin: "linkedinUrl", linkedinurl: "linkedinUrl", url: "linkedinUrl",
  company: "company", companyname: "company", organization: "company", organizationname: "company", account: "company",
  domain: "domain", website: "domain", companydomain: "domain", companydomainname: "domain", websiteurl: "domain",
  description: "description", notes: "description", about: "description",
};

/** Turns parsed CSV into import rows by header name. Unknown columns are listed, not guessed. */
export function toImportRows(table: string[][], kind: "people" | "companies") {
  const [header = [], ...body] = table;
  const fields = header.map((h): Field | undefined => {
    const key = h.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (kind === "companies" && key === "url") return "domain";
    return HEADERS[key];
  });
  const rows = body.map((cells) => {
    const found: Partial<Record<Field, string>> = {};
    fields.forEach((field, i) => {
      if (field && cells[i] && !found[field]) found[field] = cells[i];
    });
    const { firstName, lastName, ...row } = found;
    row.name ??= [firstName, lastName].filter(Boolean).join(" ") || undefined;
    return row as ImportRow;
  });
  return { rows, ignored: header.filter((h, i) => h && !fields[i]) };
}
