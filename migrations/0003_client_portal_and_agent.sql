-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN "projectId" TEXT;

-- CreateTable
CREATE TABLE "ProjectAgentSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectId" TEXT NOT NULL,
    "agentUserId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'OFF',
    "repoUrl" TEXT NOT NULL,
    "baseBranch" TEXT NOT NULL DEFAULT 'dev',
    "installCommand" TEXT,
    "buildCommand" TEXT,
    "testCommand" TEXT,
    "lintCommand" TEXT,
    "database" TEXT NOT NULL DEFAULT 'NONE',
    "dbSetupCommand" TEXT,
    "dbSeedCommand" TEXT,
    "blockedPaths" JSONB NOT NULL DEFAULT '[]',
    "maxDiffLines" INTEGER NOT NULL DEFAULT 200,
    "escalateToUserId" TEXT,
    "instructions" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProjectAgentSettings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProjectAgentSettings_agentUserId_fkey" FOREIGN KEY ("agentUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ProjectAgentSettings_escalateToUserId_fkey" FOREIGN KEY ("escalateToUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TaskTriage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "confidence" REAL NOT NULL,
    "reasoning" TEXT NOT NULL,
    "triagedById" TEXT,
    "verdict" TEXT,
    "verdictNote" TEXT,
    "verdictById" TEXT,
    "verdictAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TaskTriage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TaskTriage_triagedById_fkey" FOREIGN KEY ("triagedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TaskTriage_verdictById_fkey" FOREIGN KEY ("verdictById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AgentRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "agentUserId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "branch" TEXT,
    "prUrl" TEXT,
    "summary" TEXT,
    "error" TEXT,
    "costUsd" REAL,
    "queuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "finishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AgentRun_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AgentRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AgentRun_agentUserId_fkey" FOREIGN KEY ("agentUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- AlterTable
-- Plain ADD COLUMN rather than Prisma's table rebuild: rebuilding "User" or
-- "Comment" means dropping them, and dropping a parent table is not safe with
-- this many ON DELETE CASCADE children.
ALTER TABLE "User" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'HUMAN';
ALTER TABLE "Comment" ADD COLUMN "clientVisible" BOOLEAN NOT NULL DEFAULT false;

-- SQLite cannot add a CHECK to an existing table, so a trigger refuses what
-- the Postgres version enforced with User_agent_not_admin: an agent is never
-- an admin, and never a client.
CREATE TRIGGER "User_agent_not_admin_insert" BEFORE INSERT ON "User"
WHEN NEW."kind" = 'AGENT' AND NEW."role" <> 'MEMBER'
BEGIN SELECT RAISE(ABORT, 'an agent account must be a MEMBER'); END;
CREATE TRIGGER "User_agent_not_admin_update" BEFORE UPDATE OF "kind", "role" ON "User"
WHEN NEW."kind" = 'AGENT' AND NEW."role" <> 'MEMBER'
BEGIN SELECT RAISE(ABORT, 'an agent account must be a MEMBER'); END;

-- CreateIndex
CREATE UNIQUE INDEX "ProjectAgentSettings_projectId_key" ON "ProjectAgentSettings"("projectId");

-- CreateIndex
CREATE INDEX "ProjectAgentSettings_agentUserId_idx" ON "ProjectAgentSettings"("agentUserId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskTriage_taskId_key" ON "TaskTriage"("taskId");

-- CreateIndex
CREATE INDEX "AgentRun_taskId_idx" ON "AgentRun"("taskId");

-- CreateIndex
CREATE INDEX "AgentRun_agentUserId_status_idx" ON "AgentRun"("agentUserId", "status");

-- CreateIndex
CREATE INDEX "AgentRun_projectId_queuedAt_idx" ON "AgentRun"("projectId", "queuedAt");
