export type TaskStatus = "BACKLOG" | "TODO" | "IN_PROGRESS" | "IN_REVIEW" | "DONE";
export type TaskPriority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
export type UserRole = "ADMIN" | "MEMBER" | "CLIENT";
export type UserStatus = "PENDING" | "ACTIVE" | "REJECTED";

export interface User {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  /** Present where the API selects it; used to spot a client's ticket. */
  role?: UserRole;
}

/** The signed-in user, as handed from the server layout to the sidebar. */
export interface SessionUser extends User {
  role: UserRole;
  status: UserStatus;
}

/** A member row on the admin Settings screen. */
export interface Member extends User {
  role: UserRole;
  status: UserStatus;
  approvedAt: string | null;
  createdAt: string;
  assignedTaskCount: number;
}

/** An outstanding offer of membership, as the admin Settings screen sees it. */
export interface Invitation {
  id: string;
  email: string;
  role: UserRole;
  expiresAt: string;
  /** Decided by the server's clock — the one the accept endpoint compares to. */
  expired: boolean;
  acceptedAt: string | null;
  createdAt: string;
  /** Not a full `User` — the invitations query has no need for an avatar. */
  invitedBy: Pick<User, "id" | "name" | "email"> | null;
}

/**
 * What became of one address in an invite request.
 *
 * `added` is an address that already had an account — a sign-up waiting in the
 * pending queue, or someone whose access was revoked — so there is nothing to
 * invite and they are simply let in. `invited` and `resent` both carry a link,
 * which is the only time it is ever available: the server keeps a hash.
 */
export type InviteOutcome =
  | "invited"
  | "resent"
  | "added"
  | "already-member"
  | "failed";

export interface InviteResult {
  email: string;
  outcome: InviteOutcome;
  /** Present for `invited` and `resent`. Shown so it can be sent by hand. */
  inviteUrl?: string;
  /** False when email is unconfigured, on a demo instance, or Brevo refused. */
  emailed?: boolean;
  /** Why, for `failed`. */
  error?: string;
}

/**
 * The eight palette keys a project may carry, and the only values the API
 * accepts for `color`. They are rendered into a `data-project-color` attribute
 * that globals.css turns into a tone, so a free-form string here would be both
 * a styling hole and an injection risk.
 */
export const PROJECT_COLORS = [
  "violet",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "slate",
] as const;

export type ProjectColor = (typeof PROJECT_COLORS)[number];

/** What a task payload carries about the project it belongs to. */
export interface ProjectSummary {
  id: string;
  name: string;
  color: ProjectColor | null;
  archived: boolean;
}

/** What a task payload carries about the phase it belongs to. */
export interface PhaseSummary {
  id: string;
  name: string;
  order: number;
}

/** An ordered stage inside one project. */
export interface Phase extends PhaseSummary {
  projectId: string;
  description: string | null;
  startDate: string | null;
  endDate: string | null;
  /** How many top-level tasks are filed here, and how many of those are done. */
  taskCount: number;
  doneCount: number;
  createdAt: string;
  updatedAt: string;
}

/** The label a phase picker shows for "in the project, but in no phase". */
export const NO_PHASE_LABEL = "No phase";

/** VIEWER reads a project's tasks; EDITOR can also create, edit and delete them. */
export type ProjectRole = "VIEWER" | "EDITOR";

export interface Project extends ProjectSummary {
  description: string | null;
  /** The CRM company the work is for. Null for internal projects. */
  company?: { id: string; name: string } | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  /** How many tasks are filed here, and how many of those are done. */
  taskCount: number;
  doneCount: number;
  /** The signed-in member's own role on this project. Always EDITOR for an admin. */
  myRole: ProjectRole;
}

/** A project's roster, as Settings → Members and the project card's dialog see it. */
export interface ProjectMember {
  id: string;
  role: ProjectRole;
  createdAt: string;
  user: User;
}

/** A subtask as its parent's checklist renders it — not the full task shape. */
export interface Subtask {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assignee: User | null;
  dueDate: string | null;
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  /** When work is planned to begin. Optional, and independent of status. */
  startDate: string | null;
  dueDate: string | null;
  order: number;
  /** Null means unfiled — the UI calls this "No project". */
  projectId: string | null;
  project: ProjectSummary | null;
  /** Null means unphased. Only ever a phase of `projectId`. */
  phaseId: string | null;
  phase: PhaseSummary | null;
  assigneeId: string | null;
  assignee: User | null;
  createdById: string | null;
  createdBy: User | null;
  /** Null for a top-level task. Set on a subtask, never on its own subtasks. */
  parentId: string | null;
  /** Enough to link back and say what it's part of. Null unless this is a subtask. */
  parent: { id: string; title: string } | null;
  /** Always empty on a subtask — nesting is one level deep. */
  subtasks: Subtask[];
  /** Set when this is a follow-up on a CRM deal or company. */
  dealId?: string | null;
  deal?: { id: string; title: string } | null;
  companyId?: string | null;
  company?: { id: string; name: string } | null;
  comments: Comment[];
  attachments: Attachment[];
  tags: TaskTag[];
  /** Present on every payload; list endpoints send counts instead of the arrays. */
  commentCount: number;
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Where a search hit its keywords. Rendered as the reason a row is in the
 * results, so a task matched only by a comment doesn't look like a mistake.
 */
export interface SearchMatch {
  inTitle: boolean;
  inDescription: boolean;
  inComment: boolean;
  inProject: boolean;
  inAssignee: boolean;
}

/**
 * A task as the search results render it: enough to recognise the task and to
 * see why it matched, without the comment and attachment payloads a list view
 * doesn't carry either.
 */
export interface SearchResult {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  updatedAt: string;
  project: ProjectSummary | null;
  assignee: User | null;
  /** Plain-text extract around the first keyword. Null when there is no body. */
  snippet: string | null;
  snippetSource: "description" | "comment" | null;
  matched: SearchMatch;
}

export interface SearchResponse {
  /** What was actually searched, after the endpoint trimmed and capped it. */
  query: string;
  results: SearchResult[];
  /** True when the result cap hid further matches. */
  hasMore: boolean;
}

export type NotificationType =
  | "TASK_ASSIGNED"
  | "TASK_UPDATED"
  | "TASK_COMMENT"
  | "TASK_DUE_SOON"
  | "ACCOUNT_APPROVED";

/**
 * Named `AppNotification` rather than `Notification` on purpose — the latter is
 * a DOM global, and shadowing it in a client component is a debugging trap.
 *
 * `title`, `body` and `url` are rendered server-side when the event happens, so
 * the client never has to know how any given event should read.
 */
export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  body: string | null;
  url: string;
  taskId: string | null;
  commentId: string | null;
  readAt: string | null;
  createdAt: string;
  /** Null for system events such as the due-date digest. */
  actor: User | null;
}

export interface Comment {
  id: string;
  content: string;
  taskId: string;
  authorId: string;
  author: User;
  /** Whether the ticket's client can read this comment. */
  clientVisible?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  filename: string;
  url: string;
  fileSize: number;
  mimeType: string;
  taskId: string;
  createdAt: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string | null;
}

export interface TaskTag {
  id: string;
  taskId: string;
  tagId: string;
  tag: Tag;
}

/**
 * A stored credential. The password itself is never part of this shape —
 * `hasPassword` is all a list ever carries; the plaintext comes back only
 * from the reveal endpoint, one entry at a time, on request.
 */
export interface VaultEntry {
  id: string;
  projectId: string;
  name: string;
  username: string | null;
  url: string | null;
  notes: string | null;
  hasPassword: boolean;
  createdById: string | null;
  createdBy: User | null;
  createdAt: string;
  updatedAt: string;
  /** Only present from the workspace-wide vault view, which spans projects. */
  project?: ProjectSummary;
}

export const STATUS_CONFIG: Record<TaskStatus, { label: string; color: string }> = {
  BACKLOG: { label: "Backlog", color: "bg-gray-500" },
  TODO: { label: "To Do", color: "bg-blue-500" },
  IN_PROGRESS: { label: "In Progress", color: "bg-yellow-500" },
  IN_REVIEW: { label: "In Review", color: "bg-purple-500" },
  DONE: { label: "Done", color: "bg-green-500" },
};

/**
 * Base UI's Select renders the raw value unless Select.Root is given an `items`
 * map, which is why dropdowns showed "TODO" instead of "To Do".
 */
export const STATUS_ITEMS: Record<string, string> = {
  BACKLOG: "Backlog",
  TODO: "To Do",
  IN_PROGRESS: "In Progress",
  IN_REVIEW: "In Review",
  DONE: "Done",
};

export const PRIORITY_ITEMS: Record<string, string> = {
  NONE: "No Priority",
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
};

/** The label a project picker shows for "not in any project". */
export const NO_PROJECT_LABEL = "No project";

export const PROJECT_COLOR_ITEMS: Record<ProjectColor, string> = {
  violet: "Violet",
  blue: "Blue",
  teal: "Teal",
  green: "Green",
  amber: "Amber",
  orange: "Orange",
  rose: "Rose",
  slate: "Slate",
};

export const PRIORITY_CONFIG: Record<TaskPriority, { label: string; color: string }> = {
  URGENT: { label: "Urgent", color: "text-red-500" },
  HIGH: { label: "High", color: "text-orange-500" },
  MEDIUM: { label: "Medium", color: "text-yellow-500" },
  LOW: { label: "Low", color: "text-blue-500" },
  NONE: { label: "No Priority", color: "text-gray-400" },
};
