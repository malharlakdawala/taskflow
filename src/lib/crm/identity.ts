/**
 * How CRM records recognise each other: a person by email, a company by the
 * root of its website's domain. Imports, the MCP tools and later the email and
 * meeting feeds all resolve through these, so the same client never ends up as
 * two records because one source wrote "Acme.com" and another "www.acme.com/".
 */

/** Mailbox providers. An address here says nothing about who someone works for. */
const FREE_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "yahoo.co.uk",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "zoho.com",
  "yandex.com",
  "gmx.com",
  "mail.com",
  "rediffmail.com",
  "qq.com",
  "163.com",
]);

export function normalizeEmail(value: string | null | undefined): string | null {
  const email = value?.trim().toLowerCase();
  return email ? email : null;
}

/**
 * "https://www.Acme.com/about" and "acme.com" both become "acme.com".
 * Subdomains other than www are kept: without a public-suffix list there is no
 * safe way to tell "app.acme.com" from "acme.co.uk", and a wrong merge is worse
 * than a missed one.
 */
export function normalizeDomain(value: string | null | undefined): string | null {
  let host = value?.trim().toLowerCase();
  if (!host) return null;
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  host = host.split(/[/?#]/)[0].split("@").pop() ?? "";
  host = host.replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}

/** The company domain an email address implies, or null for a personal mailbox. */
export function companyDomainFromEmail(email: string | null | undefined): string | null {
  const domain = normalizeDomain(normalizeEmail(email)?.split("@")[1]);
  return domain && !FREE_MAIL.has(domain) ? domain : null;
}

/** "acme.com" → "Acme": a readable name for a company first seen as a domain. */
export function nameFromDomain(domain: string): string {
  const label = domain.split(".")[0];
  return label.charAt(0).toUpperCase() + label.slice(1);
}
