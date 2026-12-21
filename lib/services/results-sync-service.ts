export {
  BACKFILL_SPLIT_PROGRESS_INTERVAL,
  BACKFILL_SPLIT_PROGRESS_TIME_MS,
  REAL_TEAM_WHERE,
  RESULTS_SYNC_COMPLETE_GRACE_MINS,
  RESULTS_SYNC_EXHAUST_GRACE_HOURS,
  RESULTS_SYNC_FETCH_CONCURRENCY,
  RESULTS_SYNC_LOOKBACK_HOURS,
  RESULTS_TEAM_SWEEP_INTERVAL_HOURS,
  RESULTS_WINDOW_AFTER_MINS,
  RESULTS_WINDOW_BEFORE_MINS,
} from './results-sync/constants'

export type {
  BackfillSplitCountsOptions,
  BackfillSplitCountsResult,
  MatchedRaceResultSummary,
  OutcomeRaceResultRef,
  ParticipationQualificationResult,
  RaceResultsSyncResult,
  RaceResultsSyncSummary,
  ReconcileDriverLinksResult,
  ReconcileExistingOptions,
  ReconcileExistingResult,
  RunRaceResultsSyncOptions,
  UpsertRaceResultInput,
  UpsertRaceResultOutput,
} from './results-sync/types'

export {
  doesTrackMatch,
  isDurationCompatible,
  matchesManualEventGuards,
  normalizeTrackName,
} from './results-sync/matching'

export {
  computeRegistrationOutcome,
  evaluateParticipationQualification,
  isTrophySplitBackfillCandidate,
} from './results-sync/qualification'

export { upsertRaceResultFromSubsession } from './results-sync/upsert'

export {
  reconcileDriverLinksForUser,
  reconcileExistingRaceResultsAndOutcomes,
  reconcileInsufficientQualificationResults,
  reconcileUnlinkedDriverLinks,
  refreshFinalizedOutcomesForEvent,
} from './results-sync/reconcile'

export { backfillMissingSplitCounts } from './results-sync/split-backfill'

export { runRaceResultsSync } from './results-sync/sync-executor'
