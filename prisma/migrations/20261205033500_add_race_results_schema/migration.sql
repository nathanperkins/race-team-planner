-- CreateEnum
CREATE TYPE "ResultsSyncStatus" AS ENUM ('PENDING', 'COMPLETE', 'EXHAUSTED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "RaceResultSource" AS ENUM ('AUTO_SYNC', 'BACKFILL', 'ADMIN_IMPORT');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "seasonId" INTEGER,
ADD COLUMN     "seriesId" INTEGER;

-- Backfill seriesId and seasonId for existing synced iRacing events
-- whose externalId encodes ir_<seriesId>_<seasonId>_w<raceWeekNum>.
WITH matched AS (
    SELECT
        "id",
        CAST(m[1] AS BIGINT) AS "parsedSeriesId",
        CAST(m[2] AS BIGINT) AS "parsedSeasonId"
    FROM (
        SELECT
            "id",
            regexp_match("externalId", '^ir_([0-9]{1,10})_([0-9]{1,10})_w[0-9]+$') AS m
        FROM "Event"
        WHERE "externalId" ~ '^ir_[0-9]{1,10}_[0-9]{1,10}_w[0-9]+$'
          AND ("seriesId" IS NULL OR "seasonId" IS NULL)
    ) AS sub
)
UPDATE "Event" AS e
SET
    "seriesId" = COALESCE(e."seriesId", CAST(matched."parsedSeriesId" AS INTEGER)),
    "seasonId" = COALESCE(e."seasonId", CAST(matched."parsedSeasonId" AS INTEGER))
FROM matched
WHERE e."id" = matched."id"
  AND matched."parsedSeriesId" BETWEEN 1 AND 2147483647
  AND matched."parsedSeasonId" BETWEEN 1 AND 2147483647;

-- AlterTable
ALTER TABLE "Race" ADD COLUMN     "resultsLastCheckedAt" TIMESTAMP(3),
ADD COLUMN     "resultsSyncStatus" "ResultsSyncStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "resultsSyncedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "RaceResult" (
    "id" TEXT NOT NULL,
    "subsessionId" INTEGER NOT NULL,
    "iracingTeamId" INTEGER NOT NULL,
    "raceId" TEXT,
    "eventId" TEXT,
    "teamId" TEXT,
    "carClassId" TEXT,
    "eventName" TEXT NOT NULL,
    "seriesName" TEXT NOT NULL,
    "trackName" TEXT NOT NULL,
    "trackConfig" TEXT,
    "carClassName" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "raceDurationMins" INTEGER,
    "finishPosition" INTEGER NOT NULL,
    "finishPositionInClass" INTEGER NOT NULL,
    "carsInClass" INTEGER NOT NULL,
    "carsOverall" INTEGER NOT NULL,
    "strengthOfField" INTEGER NOT NULL,
    "lapsComplete" INTEGER NOT NULL,
    "incidents" INTEGER NOT NULL,
    "reasonOut" TEXT,
    "reasonOutId" INTEGER,
    "isDisqualified" BOOLEAN NOT NULL DEFAULT false,
    "isFinished" BOOLEAN NOT NULL DEFAULT true,
    "isOfficial" BOOLEAN NOT NULL DEFAULT true,
    "source" "RaceResultSource" NOT NULL DEFAULT 'AUTO_SYNC',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaceResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RaceResultDriver" (
    "id" TEXT NOT NULL,
    "raceResultId" TEXT NOT NULL,
    "custId" INTEGER NOT NULL,
    "userId" TEXT,
    "displayName" TEXT NOT NULL,
    "lapsComplete" INTEGER NOT NULL DEFAULT 0,
    "incidents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaceResultDriver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RaceResult_startTime_idx" ON "RaceResult"("startTime");

-- CreateIndex
CREATE INDEX "RaceResult_isDisqualified_isFinished_startTime_idx" ON "RaceResult"("isDisqualified", "isFinished", "startTime");

-- CreateIndex
CREATE INDEX "RaceResult_eventId_idx" ON "RaceResult"("eventId");

-- CreateIndex
CREATE INDEX "RaceResult_raceId_idx" ON "RaceResult"("raceId");

-- CreateIndex
CREATE INDEX "RaceResult_teamId_idx" ON "RaceResult"("teamId");

-- CreateIndex
CREATE INDEX "RaceResult_carClassId_idx" ON "RaceResult"("carClassId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceResult_subsessionId_iracingTeamId_key" ON "RaceResult"("subsessionId", "iracingTeamId");

-- CreateIndex
CREATE INDEX "RaceResultDriver_userId_idx" ON "RaceResultDriver"("userId");

-- CreateIndex
CREATE INDEX "RaceResultDriver_custId_idx" ON "RaceResultDriver"("custId");

-- CreateIndex
CREATE UNIQUE INDEX "RaceResultDriver_raceResultId_custId_key" ON "RaceResultDriver"("raceResultId", "custId");

-- CreateIndex
CREATE INDEX "Race_resultsSyncStatus_endTime_idx" ON "Race"("resultsSyncStatus", "endTime");

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_raceId_fkey" FOREIGN KEY ("raceId") REFERENCES "Race"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResult" ADD CONSTRAINT "RaceResult_carClassId_fkey" FOREIGN KEY ("carClassId") REFERENCES "CarClass"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResultDriver" ADD CONSTRAINT "RaceResultDriver_raceResultId_fkey" FOREIGN KEY ("raceResultId") REFERENCES "RaceResult"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceResultDriver" ADD CONSTRAINT "RaceResultDriver_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
