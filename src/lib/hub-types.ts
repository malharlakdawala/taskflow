/** Docs, files and links, as the API returns them. Safe to import in the browser. */

export const RESOURCE_LABELS = {
  CONTRACT: "Contract",
  PROPOSAL: "Proposal",
  INVOICE: "Invoice",
  DESIGN: "Design",
  DECISION: "Decision",
  OTHER: "Other",
} as const;
export type ResourceLabel = keyof typeof RESOURCE_LABELS;
export const RESOURCE_LABEL_KEYS = Object.keys(RESOURCE_LABELS) as [ResourceLabel, ...ResourceLabel[]];

/** Where documents live. Neither set means the signed-in member's private notes. */
export interface HubPlace {
  projectId?: string | null;
  companyId?: string | null;
}

type Author = { id: string; name: string | null; email: string } | null;

export interface PageSummary {
  id: string;
  title: string;
  parentId: string | null;
  updatedAt: string;
  updatedBy: Author;
}

export interface PageDetail extends PageSummary {
  content: string;
  version: number;
  project: { id: string; name: string } | null;
  company: { id: string; name: string } | null;
  canEdit: boolean;
}

export interface HubResource {
  id: string;
  kind: "FILE" | "LINK" | "REPO";
  label: string;
  title: string;
  url: string;
  fileSize: number | null;
  createdBy: Author;
  createdAt: string;
}
