-- AlterTable
ALTER TABLE "Event" ADD COLUMN "pinnedAt" TIMESTAMP(3),
ADD COLUMN "pinNote" TEXT;

-- CreateIndex
CREATE INDEX "Event_pinnedAt_endTime_idx" ON "Event"("pinnedAt", "endTime");
