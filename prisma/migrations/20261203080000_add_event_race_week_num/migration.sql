-- AlterTable
ALTER TABLE "Event" ADD COLUMN "raceWeekNum" INTEGER;

-- Backfill 1-based series race week number for existing synced iRacing events
-- whose externalId encodes the 0-based race_week_num (ir_<series>_<season>_w<num>).
UPDATE "Event"
SET "raceWeekNum" = CAST((regexp_match("externalId", '_w([0-9]{1,4})$'))[1] AS INTEGER) + 1
WHERE "externalId" ~ '_w[0-9]{1,4}$'
  AND "raceWeekNum" IS NULL;
