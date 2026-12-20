export { parseIRacingTrackId } from '@/lib/track-id-backfill'

export {
  IRACING_CHUNK_CONCURRENCY,
  IRACING_FETCH_TIMEOUT_MS,
  IRACING_MAX_CHUNKS,
  IRACING_MAX_CHUNK_ROWS,
  IRACING_RETRY_MAX_RETRY_AFTER_MS,
  IRACING_RETRY_OPTIONS,
  IRacingApiError,
  fetchIRacingChunks,
  parseRetryAfterMs,
  validateIRacingChunkUrl,
  validateIRacingDataLink,
} from './iracing/client'

export {
  extractSeasonRulesetMap,
  extractTrackCatalog,
  fetchCarClasses,
  fetchDriverStats,
  fetchSeasonsSportingRulesets,
  fetchSpecialEvents,
  fetchTeamInfo,
  fetchTeamMembers,
  fetchTrackCatalog,
  transformSeasonsToEvents,
} from './iracing/catalog'

export {
  IRACING_SEARCH_SERIES_MAX_RANGE_DAYS,
  fetchSubsessionResult,
  parseSubsessionResult,
  searchSeriesResults,
  splitDateRangeChunks,
} from './iracing/results'

export type {
  FetchIRacingChunksOptions,
  FetchSeasonsSportingRulesetsOptions,
  IRacingCarClass,
  IRacingChunkInfo,
  IRacingEvent,
  IRacingLicense,
  IRacingMemberInfo,
  IRacingRace,
  IRacingRawRaceTimeDescriptor,
  IRacingRawScheduleWeek,
  IRacingRawSeason,
  IRacingResultDriver,
  IRacingSeriesResultSummary,
  IRacingSubsessionResult,
  IRacingTeam,
  IRacingTeamMember,
  IRacingTeamResultEntry,
  IRacingTrackCatalogEntry,
  SearchSeriesResultsParams,
} from './iracing/types'
