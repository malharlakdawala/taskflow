-- Which engine does a project's agent work: the Claude worker (default) or Devin.
-- ADD COLUMN only (no table rebuild); existing rows keep working as before.
ALTER TABLE "ProjectAgentSettings" ADD COLUMN "engine" TEXT NOT NULL DEFAULT 'CLAUDE_WORKER';
ALTER TABLE "AgentRun" ADD COLUMN "engine" TEXT NOT NULL DEFAULT 'CLAUDE_WORKER';
ALTER TABLE "AgentRun" ADD COLUMN "externalId" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN "externalUrl" TEXT;
CREATE INDEX "AgentRun_engine_status_idx" ON "AgentRun"("engine", "status");

-- D1 has no CHECK on added columns; a trigger keeps the value honest.
CREATE TRIGGER "ProjectAgentSettings_engine_insert" BEFORE INSERT ON "ProjectAgentSettings"
WHEN NEW."engine" NOT IN ('CLAUDE_WORKER', 'DEVIN')
BEGIN SELECT RAISE(ABORT, 'invalid engine'); END;
CREATE TRIGGER "ProjectAgentSettings_engine_update" BEFORE UPDATE OF "engine" ON "ProjectAgentSettings"
WHEN NEW."engine" NOT IN ('CLAUDE_WORKER', 'DEVIN')
BEGIN SELECT RAISE(ABORT, 'invalid engine'); END;
