import type { Prisma } from '@/lib/generated/prisma/client'

/** Automated 30-min cron only polls races finished within the last 24 hours. */
export const RESULTS_SYNC_LOOKBACK_HOURS = 24

/**
 * Extra 1-hour grace window (25h total) in the DB query so races that pass the
 * 24h cutoff between cron ticks are cleanly transitioned to EXHAUSTED/COMPLETE
 * without issuing any iRacing API calls (and without touching older historical rows).
 */
export const RESULTS_SYNC_EXHAUST_GRACE_HOURS = 25

/** Mark a race COMPLETE once >= 1 result is persisted and 90 minutes have passed since endTime. */
export const RESULTS_SYNC_COMPLETE_GRACE_MINS = 90

/** Periodic catch-all team_id sweep interval when 0 pending planner races exist. */
export const RESULTS_TEAM_SWEEP_INTERVAL_HOURS = 4

/** Timeslot search window around Race.startTime (`startTime - 30m` to `startTime + 60m`). */
export const RESULTS_WINDOW_BEFORE_MINS = 30
export const RESULTS_WINDOW_AFTER_MINS = 60

/** Bounded concurrency for fetching candidate subsessions and searches from iRacing Data API. */
export const RESULTS_SYNC_FETCH_CONCURRENCY = 4

/** Emit split-scan progress logs every N splits during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_INTERVAL = 5

/** Emit split-scan progress logs if at least this much time elapsed since the last log during BACKFILL runs. */
export const BACKFILL_SPLIT_PROGRESS_TIME_MS = 10_000

/**
 * Prisma filter matching real registered iRacing teams (`isManualPlaceholder: false`),
 * ensuring negative iRacing team IDs and even retired 0-member official SRG teams match
 * while excluding manually created placeholder teams.
 */
export const REAL_TEAM_WHERE: Prisma.TeamWhereInput = {
  isManualPlaceholder: false,
}

export const MS_PER_MINUTE = 60 * 1000
export const MS_PER_HOUR = 60 * MS_PER_MINUTE
export const MAX_PG_INT32 = 2_147_483_647
export const DENTISTRY_DURATION_ROUND_MINS = 5

export const GENERIC_TRACK_TOKENS: ReadonlySet<string> = new Set([
  'road',
  'course',
  'circuit',
  'international',
  'speedway',
  'raceway',
  'park',
  'grand',
  'prix',
  'track',
  'de',
  'di',
  'del',
  'the',
  'at',
  'and',
  'gp',
  'motor',
  'motorsports',
  'motorsport',
])
