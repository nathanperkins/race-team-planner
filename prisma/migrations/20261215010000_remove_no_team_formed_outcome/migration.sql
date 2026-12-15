-- Backfill any legacy NO_TEAM_FORMED rows to DNS and recreate RegistrationOutcome without NO_TEAM_FORMED.
-- Guarded on pg_enum membership in current_schema() so the migration is safely idempotent if re-run.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema()
      AND t.typname = 'RegistrationOutcome'
      AND e.enumlabel = 'NO_TEAM_FORMED'
  ) THEN
    UPDATE "Registration"
    SET "resultOutcome" = 'DNS'
    WHERE "resultOutcome"::text = 'NO_TEAM_FORMED';

    CREATE TYPE "RegistrationOutcome_new" AS ENUM ('VERIFIED', 'DNS', 'SOLO_RACE', 'NO_SRG_TEAMMATE');
    ALTER TABLE "Registration" ALTER COLUMN "resultOutcome" TYPE "RegistrationOutcome_new" USING ("resultOutcome"::text::"RegistrationOutcome_new");
    ALTER TYPE "RegistrationOutcome" RENAME TO "RegistrationOutcome_old";
    ALTER TYPE "RegistrationOutcome_new" RENAME TO "RegistrationOutcome";
    DROP TYPE "RegistrationOutcome_old";
  END IF;
END
$$;
