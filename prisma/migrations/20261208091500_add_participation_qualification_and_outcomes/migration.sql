-- CreateEnum
CREATE TYPE "ParticipationQualification" AS ENUM ('QUALIFIED', 'SOLO_EVENT', 'INSUFFICIENT_SRG_DRIVERS');

-- CreateEnum
CREATE TYPE "RegistrationOutcome" AS ENUM ('VERIFIED', 'DNS', 'NO_TEAM_FORMED', 'SOLO_RACE', 'NO_SRG_TEAMMATE');

-- AlterEnum
ALTER TYPE "SyncSource" ADD VALUE 'RESULTS_SWEEP';

-- AlterTable
ALTER TABLE "RaceResult" ADD COLUMN     "countsForParticipation" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "qualificationReason" "ParticipationQualification" NOT NULL DEFAULT 'QUALIFIED';

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "resultOutcome" "RegistrationOutcome";

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "isManualPlaceholder" BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing unlinked manual placeholder teams (negative IDs with zero TeamMembers)
UPDATE "Team" t
SET "isManualPlaceholder" = true
WHERE t."iracingTeamId" < 0
  AND NOT EXISTS (SELECT 1 FROM "_TeamToTeamMember" j WHERE j."A" = t.id);

-- CreateIndex
CREATE INDEX "RaceResult_countsForParticipation_startTime_idx" ON "RaceResult"("countsForParticipation", "startTime");

-- CreateIndex
CREATE INDEX "SyncLog_source_status_endTime_idx" ON "SyncLog"("source", "status", "endTime");
