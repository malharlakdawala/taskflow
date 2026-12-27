-- GitHub merge/deploy tracking for agent runs (see src/lib/github).
ALTER TABLE "AgentRun" ADD COLUMN "mergeSha" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN "mergedAt" DATETIME;
ALTER TABLE "AgentRun" ADD COLUMN "deployedAt" DATETIME;
ALTER TABLE "AgentRun" ADD COLUMN "devUrl" TEXT;
CREATE INDEX "AgentRun_mergeSha_idx" ON "AgentRun"("mergeSha");
