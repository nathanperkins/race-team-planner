-- CreateTable
CREATE TABLE "RaceTeam" (
    "id" TEXT NOT NULL,
    "raceId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "carClassId" TEXT NOT NULL,
    "discordThreadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaceTeam_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN "raceTeamId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "RaceTeam_raceId_teamId_key" ON "RaceTeam"("raceId", "teamId");

-- CreateIndex
CREATE INDEX "RaceTeam_teamId_idx" ON "RaceTeam"("teamId");

-- CreateIndex
CREATE INDEX "RaceTeam_carClassId_idx" ON "RaceTeam"("carClassId");

-- CreateIndex
CREATE INDEX "Registration_raceTeamId_idx" ON "Registration"("raceTeamId");

-- AddForeignKey
ALTER TABLE "RaceTeam" ADD CONSTRAINT "RaceTeam_raceId_fkey" FOREIGN KEY ("raceId") REFERENCES "Race"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceTeam" ADD CONSTRAINT "RaceTeam_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RaceTeam" ADD CONSTRAINT "RaceTeam_carClassId_fkey" FOREIGN KEY ("carClassId") REFERENCES "CarClass"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Registration" ADD CONSTRAINT "Registration_raceTeamId_fkey" FOREIGN KEY ("raceTeamId") REFERENCES "RaceTeam"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill canonical RaceTeam rows from existing assigned registrations.
-- When a team historically had mixed carClassId values in the same race, pick the majority
-- class deterministically (breaking ties by earliest registration, then carClassId).
-- Also migrate any matching per-race team Discord thread ID from Event.discordTeamThreads.
WITH class_counts AS (
    SELECT
        "raceId",
        "teamId",
        "carClassId",
        COUNT(*) AS reg_count,
        MIN("createdAt") AS first_created_at
    FROM "Registration"
    WHERE "teamId" IS NOT NULL
    GROUP BY "raceId", "teamId", "carClassId"
),
canonical_team_class AS (
    SELECT DISTINCT ON ("raceId", "teamId")
        "raceId",
        "teamId",
        "carClassId",
        first_created_at
    FROM class_counts
    ORDER BY "raceId", "teamId", reg_count DESC, first_created_at ASC, "carClassId" ASC
)
INSERT INTO "RaceTeam" ("id", "raceId", "teamId", "carClassId", "discordThreadId", "createdAt", "updatedAt")
SELECT
    'rt_' || md5(c."raceId" || ':' || c."teamId") AS "id",
    c."raceId",
    c."teamId",
    c."carClassId",
    CASE
        WHEN e."discordTeamThreads" IS NOT NULL
         AND jsonb_typeof(e."discordTeamThreads") = 'object'
         AND jsonb_typeof(e."discordTeamThreads" -> c."raceId") = 'object'
         AND jsonb_typeof((e."discordTeamThreads" -> c."raceId") -> c."teamId") = 'string'
        THEN NULLIF((e."discordTeamThreads" -> c."raceId") ->> c."teamId", '')
        ELSE NULL
    END AS "discordThreadId",
    COALESCE(c.first_created_at, CURRENT_TIMESTAMP) AS "createdAt",
    CURRENT_TIMESTAMP AS "updatedAt"
FROM canonical_team_class AS c
INNER JOIN "Race" AS r ON r."id" = c."raceId"
INNER JOIN "Event" AS e ON e."id" = r."eventId"
ON CONFLICT ("raceId", "teamId") DO NOTHING;

-- Backfill Registration.raceTeamId and align denormalized Registration.carClassId to canonical RaceTeam.carClassId
UPDATE "Registration" AS reg
SET
    "raceTeamId" = rt."id",
    "carClassId" = rt."carClassId"
FROM "RaceTeam" AS rt
WHERE reg."raceId" = rt."raceId"
  AND reg."teamId" = rt."teamId"
  AND (
      reg."raceTeamId" IS DISTINCT FROM rt."id"
      OR reg."carClassId" IS DISTINCT FROM rt."carClassId"
  );
