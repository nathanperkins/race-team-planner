-- AlterTable
ALTER TABLE "Event"
ADD COLUMN "discordTeamsThreadId" TEXT,
ADD COLUMN "discordTeamThreads" JSONB;

-- Backfill Event.discordTeamsThreadId from the most recently updated Race with a thread ID per event
UPDATE "Event" AS e
SET "discordTeamsThreadId" = r."discordTeamsThreadId"
FROM (
    SELECT DISTINCT ON ("eventId") "eventId", "discordTeamsThreadId"
    FROM "Race"
    WHERE "discordTeamsThreadId" IS NOT NULL
      AND "discordTeamsThreadId" <> ''
    ORDER BY "eventId", "updatedAt" DESC, "startTime" ASC
) AS r
WHERE e."id" = r."eventId";

-- Backfill Event.discordTeamThreads keyed by raceId: Record<raceId, Record<teamId, threadId>>
UPDATE "Event" AS e
SET "discordTeamThreads" = aggregated."teamThreads"
FROM (
    SELECT
        "eventId",
        jsonb_object_agg("id", "discordTeamThreads") AS "teamThreads"
    FROM "Race"
    WHERE "discordTeamThreads" IS NOT NULL
      AND jsonb_typeof("discordTeamThreads") = 'object'
      AND "discordTeamThreads" <> '{}'::jsonb
    GROUP BY "eventId"
) AS aggregated
WHERE e."id" = aggregated."eventId";

-- AlterTable
ALTER TABLE "Race"
DROP COLUMN "discordTeamsThreadId",
DROP COLUMN "discordTeamThreads";
