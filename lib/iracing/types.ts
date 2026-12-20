export interface IRacingRace {
  externalId?: string
  startTime: string
  endTime: string
}

export interface IRacingEvent {
  externalId?: string
  name: string
  startTime: string // The earliest race start
  endTime: string // The latest race end
  track: string
  trackConfig?: string // e.g., "Grand Prix", "Road Course"
  iracingTrackId?: number | null
  description: string
  races: IRacingRace[]
  carClassIds: number[]
  licenseGroup?: number
  tempValue?: number
  tempUnits?: number
  relHumidity?: number
  skies?: number
  precipChance?: number
  durationMins?: number
  raceWeekNum?: number
  seriesId?: number
  seasonId?: number
  sportingRuleset?: string | null
}

export interface IRacingTrackCatalogEntry {
  track_id: number
  track_name: string
  config_name: string | null
  retired?: boolean
}

export interface IRacingCarClass {
  carClassId: number
  name: string
  shortName: string
}

export interface IRacingLicense {
  categoryId: number
  category: string
  categoryName: string
  licenseLevel: number
  safetyRating: number
  cpi: number
  irating: number
  ttRating: number
  mprNumRaces: number
  color: string
  groupName: string
  groupId: number
  proPromotable: boolean
  seq: number
  mprNumTts: number
}

export interface IRacingMemberInfo {
  custId: number
  displayName: string
  licenses: Record<string, IRacingLicense>
}

export interface IRacingTeam {
  teamId: number
  teamName: string
}

export interface IRacingTeamMember {
  custId: number
  displayName: string
  teamName?: string
  ownerName?: string
  owner?: boolean
  admin?: boolean
  isEnrolled?: boolean
  userId?: string
}

export interface IRacingChunkInfo {
  base_download_url?: string | null
  chunk_file_names?: string[] | null
  chunk_size?: number
  num_chunks?: number
  rows?: number
}

export interface FetchIRacingChunksOptions {
  concurrency?: number
  maxChunks?: number
  maxRows?: number
}

export interface SearchSeriesResultsParams {
  /** Optional iRacing series ID filter (at least one of seriesId, teamId, or custId is required). */
  seriesId?: number
  startRangeBegin: Date | string
  startRangeEnd: Date | string
  /** Defaults to true (official sessions only). */
  officialOnly?: boolean
  /** Optional iRacing team ID filter (real iRacing team IDs are negative integers). */
  teamId?: number
  /** Optional iRacing customer ID filter (positive integer). */
  custId?: number
}

export interface IRacingSeriesResultSummary {
  subsessionId: number
  sessionId: number | null
  seriesId: number
  seasonId: number
  seriesName: string
  trackName: string
  trackConfig: string | null
  startTime: string
  endTime: string | null
  eventStrengthOfField: number
  officialSession: boolean
  driverChanges: boolean
  eventType: number | null
  /** 1-based race week number (converted from iRacing's 0-based race_week_num). */
  raceWeekNum: number | null
  numDrivers: number | null
  eventLapsComplete: number | null
}

export interface IRacingResultDriver {
  custId: number
  displayName: string
  lapsComplete: number
  incidents: number
}

export interface IRacingTeamResultEntry {
  /** Signed integer iRacing team ID (real iRacing team IDs are negative, e.g. -330963; solo entries use positive custId). */
  iracingTeamId: number
  teamName: string
  carClassId: number
  carClassName: string
  carClassShortName: string | null
  carId: number | null
  carName: string | null
  /** 1-based overall finish position (normalized from iRacing's 0-based finish_position). */
  finishPosition: number
  /** 1-based class finish position (normalized from iRacing's 0-based finish_position_in_class). */
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  lapsComplete: number
  incidents: number
  reasonOut: string | null
  reasonOutId: number | null
  isDisqualified: boolean
  isFinished: boolean
  /** All registered drivers from iRacing driver_results, including 0-lap drivers. */
  driverResults: IRacingResultDriver[]
}

export interface IRacingSubsessionResult {
  subsessionId: number
  sessionId: number | null
  seriesId: number | null
  seasonId: number | null
  seriesName: string
  sessionName: string | null
  seasonName: string | null
  trackName: string
  trackConfig: string | null
  startTime: string
  endTime: string | null
  officialSession: boolean
  isTeamEvent: boolean
  eventStrengthOfField: number
  eventLapsComplete: number
  /** Derived race-only duration in minutes when available from lap stats or session_minutes. */
  raceDurationMins: number | null
  carsOverall: number
  /** Total number of splits in this timeslot (from iRacing `associated_subsession_ids.length`). */
  splitCount: number | null
  /** Class field size keyed by iRacing car_class_id. */
  carsByClass: Record<number, number>
  teamEntries: IRacingTeamResultEntry[]
  /** Solo race entries parsed when cust_id is present and driver_results is absent. */
  soloEntries?: IRacingTeamResultEntry[]
}

export interface IRacingRawRaceTimeDescriptor {
  session_minutes?: number | null
  session_times?: string[] | null
}

export interface IRacingRawScheduleWeek {
  race_week_num?: number | null
  start_date: string
  week_end_time?: string | null
  race_time_limit?: number | null
  practice_length?: number | null
  qualify_length?: number | null
  warmup_length?: number | null
  track?: {
    track_id?: number | null
    track_name?: string | null
    config_name?: string | null
    track_config_name?: string | null
  } | null
  weather?: {
    temp_value?: number
    temp_units?: number
    rel_humidity?: number
    skies?: number
    weather_summary?: {
      precip_chance?: number
    } | null
  } | null
  race_time_descriptors?: IRacingRawRaceTimeDescriptor[] | null
}

export interface IRacingRawSeason {
  series_id?: number | null
  season_id?: number | null
  season_name?: string | null
  driver_changes?: boolean | null
  max_team_drivers?: number | null
  car_class_ids?: number[] | null
  license_group?: number
  schedule_description?: string | null
  car_ruleset?: string | null
  schedules?: IRacingRawScheduleWeek[] | null
}

export interface FetchSeasonsSportingRulesetsOptions {
  seasonYear?: number
  seasonQuarter?: number
}
