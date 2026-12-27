import type { ProjectSummary, User } from "@/lib/types";

/** Client-side shapes of the CRM API payloads (src/app/api/crm). */

export type StageKind = "OPEN" | "WON" | "LOST";

export interface PipelineStage {
  id: string;
  name: string;
  order: number;
  kind: StageKind;
}

export interface Pipeline {
  id: string;
  name: string;
  order: number;
  stages: PipelineStage[];
}

export interface CompanyRef {
  id: string;
  name: string;
  domain: string | null;
}

export interface PersonRef {
  id: string;
  name: string;
  email: string | null;
}

export interface Company extends CompanyRef {
  website: string | null;
  description: string | null;
  owner: User | null;
  peopleCount: number;
  dealCount: number;
  projectCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Person extends PersonRef {
  phone: string | null;
  title: string | null;
  linkedinUrl: string | null;
  company: CompanyRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface Deal {
  id: string;
  title: string;
  description: string | null;
  value: number | null;
  currency: string;
  pipelineId: string;
  stageId: string;
  stage: PipelineStage;
  order: number;
  company: CompanyRef | null;
  owner: User | null;
  people: PersonRef[];
  expectedCloseDate: string | null;
  closedAt: string | null;
  lostReason: string | null;
  leadSource: string | null;
  score: number | null;
  nextStep: string | null;
  nextStepAt: string | null;
  lastContactAt: string | null;
  project: ProjectSummary | null;
  openTaskCount: number;
  createdAt: string;
  updatedAt: string;
}

/** A follow-up task as a CRM record page lists it. */
export interface FollowUp {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  assignee: User | null;
}

export interface CompanyDetail extends Company {
  people: Person[];
  deals: Deal[];
  projects: ProjectSummary[];
  tasks: FollowUp[];
}

export interface PersonDetail extends Person {
  deals: Deal[];
  /** Tickets this person reported through the public form or portal. */
  tickets: FollowUp[];
}

export interface DealDetail extends Deal {
  tasks: FollowUp[];
}

export const ACTIVITY_TYPES = [
  "NOTE",
  "CALL",
  "MEETING",
  "EMAIL",
  "MESSAGE",
  "FILE",
  "STAGE_CHANGE",
  "DEAL_CREATED",
  "DEAL_WON",
  "DEAL_LOST",
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** The kinds a person logs by hand; the rest are written by the app itself. */
export const LOGGABLE_ACTIVITY_TYPES = ["NOTE", "CALL", "MEETING", "EMAIL", "MESSAGE"] as const;

export interface Activity {
  id: string;
  type: string;
  title: string;
  body: string | null;
  occurredAt: string;
  source: string;
  actor: User | null;
  company: CompanyRef | null;
  person: PersonRef | null;
  deal: { id: string; title: string } | null;
  project: { id: string; name: string } | null;
  task: { id: string; title: string } | null;
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  errors: { row: number; message: string }[];
}

export const CURRENCIES = ["USD", "INR", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"] as const;

export function formatMoney(value: number | null, currency: string): string {
  if (value === null) return "";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    // A currency code Intl does not know is still worth showing.
    return `${currency} ${Math.round(value).toLocaleString()}`;
  }
}
