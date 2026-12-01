-- Coding agent: a Claude Code agent that works in TaskFlow as a member.
--
-- Clients' tickets are assigned to an agent user. TaskFlow records a run and
-- hands it to the agent VM (through n8n, or directly). Claude Code triages the
-- task over MCP, and for minor ones fixes it and opens a pull request. The VM
-- reports the outcome back. See docs/CODING_AGENT.md.
--
-- Four pieces:
--   User.kind              tells agents apart from people
--   ProjectAgentSettings   one project's agent configuration (no secrets)
--   TaskTriage             the agent's current judgement of a task
--   AgentRun               one attempt at one task — the metrics live here

create type taskflow.user_kind as enum ('HUMAN', 'AGENT');
create type taskflow.agent_mode as enum ('OFF', 'TRIAGE_ONLY', 'FIX', 'AUTO_MERGE');
create type taskflow.agent_database as enum ('NONE', 'POSTGRES', 'MYSQL', 'SQLITE', 'D1', 'MONGODB');
create type taskflow.triage_size as enum ('MINOR', 'MEDIUM', 'MAJOR', 'NEEDS_INFO');
create type taskflow.triage_type as enum ('BUG', 'DESIGN', 'FEATURE', 'QA', 'SECURITY', 'OTHER');
create type taskflow.triage_verdict as enum ('AGREE', 'DISAGREE');
create type taskflow.agent_run_status as enum (
  'QUEUED', 'RUNNING', 'TRIAGED', 'PR_OPENED', 'ESCALATED', 'NEEDS_INFO',
  'FAILED', 'LIMIT_REACHED', 'TIMED_OUT', 'CANCELLED'
);

alter table taskflow."User"
  add column kind taskflow.user_kind not null default 'HUMAN';

-- An agent acts on client tickets that anyone can write. Whatever a ticket
-- talks it into, it must never hold workspace-wide power, so the database
-- refuses an agent admin outright rather than trusting every code path to.
alter table taskflow."User"
  add constraint "User_agent_not_admin"
  check (kind <> 'AGENT' or role = 'MEMBER');

/* ------------------------------------------------------------------------ */

create table taskflow."ProjectAgentSettings" (
  id                  uuid primary key default gen_random_uuid(),
  "projectId"         uuid not null unique references taskflow."Project"(id) on delete cascade,
  "agentUserId"       uuid not null references taskflow."User"(id) on delete cascade,
  mode                taskflow.agent_mode not null default 'OFF',
  "repoUrl"           text not null,
  "baseBranch"        text not null default 'dev',
  "installCommand"    text,
  "buildCommand"      text,
  "testCommand"       text,
  "lintCommand"       text,
  database            taskflow.agent_database not null default 'NONE',
  "dbSetupCommand"    text,
  "dbSeedCommand"     text,
  "blockedPaths"      text[] not null default '{}',
  "maxDiffLines"      integer not null default 200 check ("maxDiffLines" > 0),
  "escalateToUserId"  uuid references taskflow."User"(id) on delete set null,
  instructions        text,
  "createdAt"         timestamptz not null default now(),
  "updatedAt"         timestamptz not null default now()
);

create index "ProjectAgentSettings_agentUserId_idx"
  on taskflow."ProjectAgentSettings"("agentUserId");

create trigger project_agent_settings_set_updated_at
  before update on taskflow."ProjectAgentSettings"
  for each row execute function taskflow.set_updated_at();

/* ------------------------------------------------------------------------ */

create table taskflow."TaskTriage" (
  id              uuid primary key default gen_random_uuid(),
  "taskId"        uuid not null unique references taskflow."Task"(id) on delete cascade,
  size            taskflow.triage_size not null,
  type            taskflow.triage_type not null,
  confidence      double precision not null check (confidence >= 0 and confidence <= 1),
  reasoning       text not null,
  "triagedById"   uuid references taskflow."User"(id) on delete set null,
  verdict         taskflow.triage_verdict,
  "verdictNote"   text,
  "verdictById"   uuid references taskflow."User"(id) on delete set null,
  "verdictAt"     timestamptz,
  "createdAt"     timestamptz not null default now(),
  "updatedAt"     timestamptz not null default now()
);

create trigger task_triage_set_updated_at
  before update on taskflow."TaskTriage"
  for each row execute function taskflow.set_updated_at();

/* ------------------------------------------------------------------------ */

create table taskflow."AgentRun" (
  id              uuid primary key default gen_random_uuid(),
  "taskId"        uuid not null references taskflow."Task"(id) on delete cascade,
  "projectId"     uuid not null references taskflow."Project"(id) on delete cascade,
  "agentUserId"   uuid not null references taskflow."User"(id) on delete cascade,
  mode            taskflow.agent_mode not null,
  status          taskflow.agent_run_status not null default 'QUEUED',
  branch          text,
  "prUrl"         text,
  summary         text,
  error           text,
  "costUsd"       double precision,
  "queuedAt"      timestamptz not null default now(),
  "startedAt"     timestamptz,
  "finishedAt"    timestamptz,
  "createdAt"     timestamptz not null default now(),
  "updatedAt"     timestamptz not null default now()
);

create index "AgentRun_taskId_idx" on taskflow."AgentRun"("taskId");
create index "AgentRun_agentUserId_status_idx" on taskflow."AgentRun"("agentUserId", status);
create index "AgentRun_projectId_queuedAt_idx" on taskflow."AgentRun"("projectId", "queuedAt");

-- At most one live run per task: assigning the same task twice in a row must
-- not start two agents racing to fix it.
create unique index "AgentRun_one_active_per_task"
  on taskflow."AgentRun"("taskId")
  where status in ('QUEUED', 'RUNNING');

create trigger agent_run_set_updated_at
  before update on taskflow."AgentRun"
  for each row execute function taskflow.set_updated_at();

/* ------------------------------------------------------------------------ */
/* Row level security — the backstop. The routes enforce the same rules.     */
/* ------------------------------------------------------------------------ */

alter table taskflow."ProjectAgentSettings" enable row level security;
alter table taskflow."TaskTriage" enable row level security;
alter table taskflow."AgentRun" enable row level security;

-- Agent configuration decides what an autonomous agent may do to a client's
-- repository: anyone on the project may see it, only an admin may change it.
create policy "members read accessible agent settings" on taskflow."ProjectAgentSettings"
  for select to authenticated
  using (taskflow.is_active_member() and taskflow.can_view_project("projectId"));

create policy "admins write agent settings" on taskflow."ProjectAgentSettings"
  for all to authenticated
  using (taskflow.is_admin())
  with check (taskflow.is_admin());

create policy "members read accessible triage" on taskflow."TaskTriage"
  for select to authenticated
  using (
    taskflow.is_active_member() and exists (
      select 1 from taskflow."Task" t
      where t.id = "taskId"
        and (t."projectId" is null or taskflow.can_view_project(t."projectId"))
    )
  );

create policy "editors write accessible triage" on taskflow."TaskTriage"
  for all to authenticated
  using (
    taskflow.is_active_member() and exists (
      select 1 from taskflow."Task" t
      where t.id = "taskId"
        and (t."projectId" is null or taskflow.can_edit_project(t."projectId"))
    )
  )
  with check (
    taskflow.is_active_member() and exists (
      select 1 from taskflow."Task" t
      where t.id = "taskId"
        and (t."projectId" is null or taskflow.can_edit_project(t."projectId"))
    )
  );

-- Runs are written only by the server (dispatch and the worker callback),
-- which connects as the database owner. Members can read them.
create policy "members read accessible agent runs" on taskflow."AgentRun"
  for select to authenticated
  using (taskflow.is_active_member() and taskflow.can_view_project("projectId"));

grant all on taskflow."ProjectAgentSettings" to authenticated, service_role;
grant all on taskflow."TaskTriage" to authenticated, service_role;
grant all on taskflow."AgentRun" to authenticated, service_role;
