-- AlterTable
ALTER TABLE "Event" ADD COLUMN "discoveryNotifiedAt" TIMESTAMP(3);

-- Backfill existing synced events so deploying the digest does not re-announce historical rows
UPDATE "Event" SET "discoveryNotifiedAt" = "createdAt" WHERE "externalId" IS NOT NULL AND "discoveryNotifiedAt" IS NULL;

-- CreateIndex
CREATE INDEX "Event_discoveryNotifiedAt_endTime_idx" ON "Event"("discoveryNotifiedAt", "endTime");
