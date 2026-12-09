-- Public issue intake: a per-project key for the report form and webhook, and the
-- reporter details on a ticket raised through them.

-- CreateTable
CREATE TABLE "IntakeForm" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "IntakeForm_key_key" ON "IntakeForm"("key");

-- AlterTable
ALTER TABLE "Project" ADD COLUMN "intakeKey" TEXT;
ALTER TABLE "Project" ADD COLUMN "intakeFormId" TEXT REFERENCES "IntakeForm" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Project" ADD COLUMN "intakeLabel" TEXT;
ALTER TABLE "Task" ADD COLUMN "source" TEXT;
ALTER TABLE "Task" ADD COLUMN "reporterName" TEXT;
ALTER TABLE "Task" ADD COLUMN "reporterEmail" TEXT;
ALTER TABLE "Task" ADD COLUMN "statusToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Project_intakeKey_key" ON "Project"("intakeKey");
CREATE UNIQUE INDEX "Task_statusToken_key" ON "Task"("statusToken");

-- One live agent run per task. Prisma cannot express a partial index, so it is
-- not in the schema; src/lib/agent/dispatch.ts relies on it (P2002) so that two
-- quick assignments never start two agents on the same ticket. It was in the
-- original Postgres migration and is restored here.
CREATE UNIQUE INDEX "AgentRun_one_active_per_task" ON "AgentRun"("taskId") WHERE "status" IN ('QUEUED', 'RUNNING');
