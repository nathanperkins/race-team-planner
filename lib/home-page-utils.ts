import {
  getCarClassDisplayName,
  getCarClassHoverTitle,
  resolveRaceResultCarClass,
  type CarClassNameLike,
} from '@/lib/car-class-utils'
import { buildDiscordLink } from '@/lib/discord-utils'
import { resolveRaceTeamThreads } from '@/lib/discord-thread-map'
import {
  computeHallOfFameStandings,
  resolveHallOfFameFilter,
  type HallOfFameParticipationInput,
} from '@/lib/hall-of-fame-utils'
import { validateIRacePlanUrl } from '@/lib/iraceplan-utils'
import { filterAndSortActivePinnedEvents } from '@/lib/pinned-events'
import { findOverlappingRegistrations, type RegisteredRaceWindow } from '@/lib/registration-utils'
import { getSportingRulesetInfo, type RulesetVisualTone } from '@/lib/sporting-ruleset'
import {
  buildTrophyDeepLinkPath,
  buildTrophyDisplayItems,
  expandTrophyCards,
  formatTrophyFinishStat,
  formatTrophyTierLabel,
  sanitizeAvatarUrl,
  sanitizeEventId,
  type ExpandTrophyCardsOptions,
  type TrophyKind,
  type TrophyRaceResultInput,
  type TrophyTier,
} from '@/lib/trophy-utils'

const SAFE_DISCORD_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export interface HomeRulesetBadge {
  code: string
  label: string
  shortLabel: string
  summary: string
  tone: RulesetVisualTone
}

export interface HomeCrewMember {
  id: string
  name: string
  image: string | null
  isViewer: boolean
}

export interface HomeRegistrationCrewMemberInput {
  id: string
  userId?: string | null
  manualDriverId?: string | null
  user?: {
    id: string
    name: string | null
    iracingName?: string | null
    image?: string | null
  } | null
  manualDriver?: {
    id: string
    name: string
    image?: string | null
  } | null
}

export interface HomeRegistrationInput {
  id: string
  raceId: string
  teamId: string | null
  carClass: {
    name: string
    shortName: string | null
    alias?: string | null
  }
  team: {
    id: string
    name: string
    alias: string | null
  } | null
  raceTeam?: {
    id: string
    teamId: string
    discordThreadId?: string | null
    iracePlanUrl?: string | null
    registrations?: ReadonlyArray<HomeRegistrationCrewMemberInput> | null
  } | null
  race: {
    id: string
    startTime: Date | string
    endTime: Date | string
    event: {
      id: string
      name: string
      track: string
      trackConfig?: string | null
      durationMins?: number | null
      sportingRuleset?: string | null
      discordTeamThreads?: unknown
    }
  }
}

export interface HomeNextUpItem {
  registrationId: string
  raceId: string
  eventId: string
  eventHref: string
  eventName: string
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  durationMins: number | null
  countdownLabel: string
  isLive: boolean
  carClassName: string
  carClassHoverTitle?: string
  ruleset: HomeRulesetBadge | null
  team: {
    id: string
    name: string
    crew: HomeCrewMember[]
  } | null
  discordThreadHref: string | null
  iracePlanUrl: string | null
}

export interface HomeScheduleItem {
  registrationId: string
  raceId: string
  eventId: string
  eventHref: string
  eventName: string
  track: string
  startTime: string
  endTime: string
  carClassName: string
  carClassHoverTitle?: string
  isAssigned: boolean
  teamName: string | null
  statusLabel: 'Assigned team' | 'Open'
  hasOverlap: boolean
  overlapCount: number
  overlapSummary: string | null
}

export interface HomeOpenEventInput {
  id: string
  name: string
  track: string
  trackConfig?: string | null
  startTime: Date | string
  endTime: Date | string
  durationMins?: number | null
  sportingRuleset?: string | null
  races: ReadonlyArray<{
    id: string
    startTime: Date | string
    endTime: Date | string
    registrations: ReadonlyArray<{
      id: string
      userId: string | null
      manualDriverId?: string | null
    }>
  }>
}

export interface HomeOpenSignupItem {
  eventId: string
  eventHref: string
  eventName: string
  track: string
  trackConfig: string | null
  nextRaceStartTime: string
  timeslotCount: number
  driverCount: number
  driverCountLabel: string
  ruleset: HomeRulesetBadge | null
  isSignedUp: boolean
}

export interface HomePinnedEventInput extends HomeOpenEventInput {
  pinnedAt: Date | string | null
  pinNote?: string | null
}

export interface HomePinnedEventItem {
  eventId: string
  eventHref: string
  eventName: string
  track: string
  trackConfig: string | null
  startTime: string
  endTime: string
  countdownLabel: string
  isLive: boolean
  driverCount: number
  driverCountLabel: string
  ruleset: HomeRulesetBadge | null
  pinNote: string | null
  isSignedUp: boolean
}

export interface HomeRecentHonorDriverInput {
  userId?: string | null
  custId: number
  displayName?: string | null
}

export interface HomeRecentHonorInput {
  id: string
  subsessionId: number
  eventId?: string | null
  eventName: string
  seriesName?: string | null
  trackName: string
  trackConfig?: string | null
  carClassName: string
  carClass?: CarClassNameLike | null
  teamName?: string | null
  startTime: Date | string
  raceDurationMins: number | null | undefined
  finishPositionInClass: number
  carsInClass: number
  strengthOfField: number
  incidents: number
  isFinished: boolean
  isDisqualified: boolean
  drivers: ReadonlyArray<HomeRecentHonorDriverInput>
}

export interface HomeHonorAwardBadge {
  kind: TrophyKind
  tier: TrophyTier
  label: string
}

export interface HomeRecentHonorItem {
  raceResultId: string
  trophyHref: string
  eventName: string
  trackName: string
  teamName: string | null
  carClassName: string
  carClassHoverTitle?: string
  startTime: string
  finishStat: string
  primaryTier: TrophyTier
  primaryKind: TrophyKind
  isDual: boolean
  viewerDrove: boolean
  awardBadges: HomeHonorAwardBadge[]
}

export interface HomeViewerHofStanding {
  rank: number
  isTied: boolean
  rankLabel: string
  raceCount: number
  totalRankedDrivers: number
  periodLabel: string
}

function toDate(value: Date | string): Date | null {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

export function buildHomeEventHref(eventId: string | null | undefined): string {
  const safeId = sanitizeEventId(eventId)
  if (!safeId) return '/events'
  return `/events?eventId=${encodeURIComponent(safeId)}`
}

/**
 * Defense-in-depth sanitizer for iRacePlan links on the Home page.
 * Returns a normalized `https://iraceplan.com/...` URL or `null`.
 */
export function sanitizeIRacePlanUrl(raw: string | null | undefined): string | null {
  const result = validateIRacePlanUrl(raw)
  return result.valid ? result.url : null
}

/**
 * Resolves a non-default sporting ruleset badge for Home cards.
 * Returns `null` when the ruleset is unset (`null`) or `NONE` (Global / Default).
 */
export function resolveHomeRulesetBadge(
  sportingRuleset: string | null | undefined
): HomeRulesetBadge | null {
  const info = getSportingRulesetInfo(sportingRuleset)
  if (!info.isKnown || info.isDefault || !info.code) {
    return null
  }
  return {
    code: info.code,
    label: info.label,
    shortLabel: info.shortLabel,
    summary: info.summary,
    tone: info.tone,
  }
}

function resolveTeamDisplayName(team: { name: string; alias: string | null }): string {
  return team.alias?.trim() || team.name.trim()
}

function resolveCarClassDisplayName(carClass: {
  name: string
  shortName: string | null
  alias?: string | null
}): string {
  return getCarClassDisplayName(carClass)
}

function buildSafeDiscordThreadHref(
  guildId: string | null | undefined,
  threadId: string | null | undefined,
  userAgent = ''
): string | null {
  const cleanGuild = guildId?.trim() ?? ''
  const cleanThread = threadId?.trim() ?? ''
  if (!SAFE_DISCORD_ID_RE.test(cleanGuild) || !SAFE_DISCORD_ID_RE.test(cleanThread)) {
    return null
  }
  return buildDiscordLink({ guildId: cleanGuild, threadId: cleanThread, userAgent })
}

/**
 * Formats a concise, deterministic countdown badge for a race window:
 * - `Live now` while `startTime <= now < endTime`
 * - `Starting soon` when `< 1 hour` before `startTime`
 * - `In Xh Ym` (or `In Xh`) when `1h <= diff < 24h`
 * - `In Xd Yh` (or `In Xd`) when `diff >= 24h`
 */
export function formatHomeCountdown(
  startTime: Date | string,
  endTime: Date | string,
  now: Date = new Date()
): string {
  const start = toDate(startTime)
  const end = toDate(endTime)
  const nowMs = now.getTime()

  if (!start || !end || !Number.isFinite(nowMs)) {
    return 'Upcoming'
  }

  const startMs = start.getTime()
  const endMs = end.getTime()

  if (nowMs >= endMs) {
    return 'Finished'
  }

  if (nowMs >= startMs) {
    return 'Live now'
  }

  const diffMs = startMs - nowMs
  const totalMinutes = Math.floor(diffMs / 60_000)

  if (totalMinutes < 60) {
    return 'Starting soon'
  }

  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) {
    const remMinutes = totalMinutes % 60
    return remMinutes > 0 ? `In ${totalHours}h ${remMinutes}m` : `In ${totalHours}h`
  }

  const days = Math.floor(totalHours / 24)
  const remHours = totalHours % 24
  return remHours > 0 ? `In ${days}d ${remHours}h` : `In ${days}d`
}

function sortUpcomingRegistrations(
  registrations: ReadonlyArray<HomeRegistrationInput>,
  now: Date
): Array<{
  reg: HomeRegistrationInput
  start: Date
  end: Date
}> {
  const nowMs = now.getTime()
  const upcoming: Array<{ reg: HomeRegistrationInput; start: Date; end: Date }> = []

  for (const reg of registrations) {
    const start = toDate(reg.race.startTime)
    const end = toDate(reg.race.endTime)
    if (!start || !end) continue
    if (end.getTime() <= nowMs) continue
    upcoming.push({ reg, start, end })
  }

  upcoming.sort((a, b) => {
    const startDiff = a.start.getTime() - b.start.getTime()
    if (startDiff !== 0) return startDiff
    const endDiff = a.end.getTime() - b.end.getTime()
    if (endDiff !== 0) return endDiff
    return a.reg.id.localeCompare(b.reg.id)
  })

  return upcoming
}

function buildCrewList(
  crewInputs: ReadonlyArray<HomeRegistrationCrewMemberInput> | null | undefined,
  viewerUserId: string
): HomeCrewMember[] {
  if (!crewInputs || crewInputs.length === 0) return []

  const seen = new Set<string>()
  const members: HomeCrewMember[] = []

  for (const entry of crewInputs) {
    if (entry.user) {
      const key = `u:${entry.user.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const displayName = entry.user.name?.trim() || entry.user.iracingName?.trim() || 'Team Driver'
      members.push({
        id: entry.user.id,
        name: displayName,
        image: sanitizeAvatarUrl(entry.user.image),
        isViewer: entry.user.id === viewerUserId,
      })
    } else if (entry.manualDriver) {
      const key = `m:${entry.manualDriver.id}`
      if (seen.has(key)) continue
      seen.add(key)
      members.push({
        id: entry.manualDriver.id,
        name: entry.manualDriver.name.trim() || 'Guest Driver',
        image: sanitizeAvatarUrl(entry.manualDriver.image),
        isViewer: false,
      })
    }
  }

  members.sort((a, b) => {
    if (a.isViewer !== b.isViewer) return a.isViewer ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  })

  return members
}

/**
 * Selects the viewer's soonest upcoming registered race (`endTime > now`) for the Next Up hero.
 */
export function selectNextUpRegistration(
  registrations: ReadonlyArray<HomeRegistrationInput>,
  options: {
    viewerUserId: string
    discordGuildId?: string | null
    userAgent?: string
    now?: Date
  }
): HomeNextUpItem | null {
  const now = options.now ?? new Date()
  const sorted = sortUpcomingRegistrations(registrations, now)
  const first = sorted[0]
  if (!first) return null

  const { reg, start, end } = first
  const event = reg.race.event
  const countdownLabel = formatHomeCountdown(start, end, now)
  const isLive = now.getTime() >= start.getTime() && now.getTime() < end.getTime()

  const assignedTeamId = reg.team?.id ?? reg.teamId ?? null
  let discordThreadHref: string | null = null
  if (assignedTeamId) {
    const resolvedThreads = resolveRaceTeamThreads(
      reg.raceTeam ? [reg.raceTeam] : [],
      event.discordTeamThreads,
      reg.raceId
    )
    const threadId = resolvedThreads[assignedTeamId] ?? null
    discordThreadHref = buildSafeDiscordThreadHref(
      options.discordGuildId,
      threadId,
      options.userAgent ?? ''
    )
  }

  const crew = reg.team ? buildCrewList(reg.raceTeam?.registrations, options.viewerUserId) : []

  return {
    registrationId: reg.id,
    raceId: reg.raceId,
    eventId: event.id,
    eventHref: buildHomeEventHref(event.id),
    eventName: event.name,
    track: event.track,
    trackConfig: event.trackConfig?.trim() || null,
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    durationMins:
      typeof event.durationMins === 'number' && event.durationMins > 0 ? event.durationMins : null,
    countdownLabel,
    isLive,
    carClassName: resolveCarClassDisplayName(reg.carClass),
    ...(getCarClassHoverTitle(reg.carClass)
      ? { carClassHoverTitle: getCarClassHoverTitle(reg.carClass) }
      : {}),
    ruleset: resolveHomeRulesetBadge(event.sportingRuleset),
    team: reg.team
      ? {
          id: reg.team.id,
          name: resolveTeamDisplayName(reg.team),
          crew,
        }
      : null,
    discordThreadHref,
    iracePlanUrl: sanitizeIRacePlanUrl(reg.raceTeam?.iracePlanUrl),
  }
}

/**
 * Builds up to `limit` (default 3) chronologically ordered upcoming schedule entries,
 * detecting overlaps against the viewer's full upcoming signup set so overlapping
 * status warnings stay accurate even when the conflicting race is beyond the top 3.
 */
export function buildHomeScheduleItems(
  registrations: ReadonlyArray<HomeRegistrationInput>,
  options?: {
    now?: Date
    limit?: number
  }
): HomeScheduleItem[] {
  const now = options?.now ?? new Date()
  const limit = options?.limit ?? 3
  const sorted = sortUpcomingRegistrations(registrations, now)

  const allWindows: RegisteredRaceWindow[] = sorted.map(({ reg, start, end }) => ({
    raceId: reg.raceId,
    eventId: reg.race.event.id,
    eventName: reg.race.event.name,
    track: reg.race.event.track,
    startTime: start,
    endTime: end,
  }))

  return sorted.slice(0, Math.max(0, limit)).map(({ reg, start, end }) => {
    const overlaps = findOverlappingRegistrations(
      {
        raceId: reg.raceId,
        startTime: start,
        endTime: end,
      },
      allWindows
    )
    const isAssigned = Boolean(reg.team)
    const teamName = reg.team ? resolveTeamDisplayName(reg.team) : null
    const carClassHoverTitle = getCarClassHoverTitle(reg.carClass)

    return {
      registrationId: reg.id,
      raceId: reg.raceId,
      eventId: reg.race.event.id,
      eventHref: buildHomeEventHref(reg.race.event.id),
      eventName: reg.race.event.name,
      track: reg.race.event.track,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      carClassName: resolveCarClassDisplayName(reg.carClass),
      ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
      isAssigned,
      teamName,
      statusLabel: isAssigned ? 'Assigned team' : 'Open',
      hasOverlap: overlaps.length > 0,
      overlapCount: overlaps.length,
      overlapSummary:
        overlaps.length > 0
          ? overlaps.length === 1
            ? `Overlaps with ${overlaps[0].eventName}`
            : `Overlaps with ${overlaps[0].eventName} (+${overlaps.length - 1} more)`
          : null,
    }
  })
}

/**
 * Builds up to `limit` (default 4) soonest upcoming community events with unique
 * registered driver counts, known non-default sporting rulesets, and viewer signup state.
 */
export function buildHomeOpenSignups(
  events: ReadonlyArray<HomeOpenEventInput>,
  options: {
    viewerUserId: string
    now?: Date
    limit?: number
  }
): HomeOpenSignupItem[] {
  const now = options.now ?? new Date()
  const nowMs = now.getTime()
  const limit = options.limit ?? 4

  const candidates: Array<{
    item: HomeOpenSignupItem
    sortMs: number
  }> = []

  for (const event of events) {
    const upcomingRaces = event.races
      .map((race) => ({
        race,
        start: toDate(race.startTime),
        end: toDate(race.endTime),
      }))
      .filter(
        (entry): entry is { race: HomeOpenEventInput['races'][number]; start: Date; end: Date } =>
          Boolean(entry.start && entry.end && entry.end.getTime() > nowMs)
      )
      .sort((a, b) => a.start.getTime() - b.start.getTime())

    const eventEnd = toDate(event.endTime)
    const eventStart = toDate(event.startTime)

    if (upcomingRaces.length === 0) {
      if (!eventEnd || eventEnd.getTime() <= nowMs || !eventStart) continue
    }

    const nextStart = upcomingRaces[0]?.start ?? eventStart
    if (!nextStart) continue
    const uniqueDrivers = new Set<string>()
    let isSignedUp = false

    for (const { race } of upcomingRaces) {
      for (const reg of race.registrations) {
        if (reg.userId) {
          uniqueDrivers.add(`u:${reg.userId}`)
          if (reg.userId === options.viewerUserId) {
            isSignedUp = true
          }
        } else if (reg.manualDriverId) {
          uniqueDrivers.add(`m:${reg.manualDriverId}`)
        } else {
          uniqueDrivers.add(`r:${reg.id}`)
        }
      }
    }

    const driverCount = uniqueDrivers.size

    candidates.push({
      sortMs: nextStart.getTime(),
      item: {
        eventId: event.id,
        eventHref: buildHomeEventHref(event.id),
        eventName: event.name,
        track: event.track,
        trackConfig: event.trackConfig?.trim() || null,
        nextRaceStartTime: nextStart.toISOString(),
        timeslotCount: upcomingRaces.length,
        driverCount,
        driverCountLabel: `${driverCount} ${driverCount === 1 ? 'driver' : 'drivers'}`,
        ruleset: resolveHomeRulesetBadge(event.sportingRuleset),
        isSignedUp,
      },
    })
  }

  candidates.sort((a, b) => {
    if (a.sortMs !== b.sortMs) return a.sortMs - b.sortMs
    return a.item.eventId.localeCompare(b.item.eventId)
  })

  return candidates.slice(0, Math.max(0, limit)).map((entry) => entry.item)
}

/**
 * Builds chronologically ordered active pinned event view models for the Pit Wall and Driver Hub strips.
 * Excludes unpinned or completed events (`endTime <= now`), orders strictly by
 * `startTime ASC, pinnedAt ASC, id ASC`, deduplicates drivers across timeslots,
 * and computes countdown, ruleset badge, optional admin note, and viewer signup state.
 */
export function buildHomePinnedEvents(
  events: ReadonlyArray<HomePinnedEventInput>,
  options: {
    viewerUserId: string
    now?: Date
  }
): HomePinnedEventItem[] {
  const now = options.now ?? new Date()
  const nowMs = now.getTime()
  const activePinned = filterAndSortActivePinnedEvents(events, now)

  const items: HomePinnedEventItem[] = []

  for (const event of activePinned) {
    const upcomingRaces = event.races
      .map((race) => ({
        race,
        start: toDate(race.startTime),
        end: toDate(race.endTime),
      }))
      .filter(
        (entry): entry is { race: HomeOpenEventInput['races'][number]; start: Date; end: Date } =>
          Boolean(entry.start && entry.end && entry.end.getTime() > nowMs)
      )
      .sort((a, b) => a.start.getTime() - b.start.getTime())

    const eventStart = toDate(event.startTime)
    const eventEnd = toDate(event.endTime)
    const displayStart = upcomingRaces[0]?.start ?? eventStart
    const displayEnd = upcomingRaces[0]?.end ?? eventEnd
    if (!displayStart || !displayEnd) continue

    const uniqueDrivers = new Set<string>()
    let isSignedUp = false

    const racesForCounts =
      upcomingRaces.length > 0 ? upcomingRaces.map((entry) => entry.race) : event.races

    for (const race of racesForCounts) {
      for (const reg of race.registrations) {
        if (reg.userId) {
          uniqueDrivers.add(`u:${reg.userId}`)
          if (reg.userId === options.viewerUserId) {
            isSignedUp = true
          }
        } else if (reg.manualDriverId) {
          uniqueDrivers.add(`m:${reg.manualDriverId}`)
        } else {
          uniqueDrivers.add(`r:${reg.id}`)
        }
      }
    }

    const driverCount = uniqueDrivers.size
    const countdownLabel = formatHomeCountdown(displayStart, displayEnd, now)
    const isLive = nowMs >= displayStart.getTime() && nowMs < displayEnd.getTime()
    const trimmedNote = event.pinNote?.trim() || null

    items.push({
      eventId: event.id,
      eventHref: buildHomeEventHref(event.id),
      eventName: event.name,
      track: event.track,
      trackConfig: event.trackConfig?.trim() || null,
      startTime: displayStart.toISOString(),
      endTime: displayEnd.toISOString(),
      countdownLabel,
      isLive,
      driverCount,
      driverCountLabel: `${driverCount} ${driverCount === 1 ? 'driver' : 'drivers'}`,
      ruleset: resolveHomeRulesetBadge(event.sportingRuleset),
      pinNote: trimmedNote,
      isSignedUp,
    })
  }

  return items
}

/**
 * Selects up to `limit` (default 3) most recent trophy-eligible verified team finishes
 * using canonical Trophy Room pairing (`expandTrophyCards` + `buildTrophyDisplayItems`).
 */
export function buildHomeRecentHonors(
  results: ReadonlyArray<HomeRecentHonorInput>,
  options?: ExpandTrophyCardsOptions & {
    limit?: number
    carClassAliasLookup?: ReadonlyMap<string, CarClassNameLike>
  }
): HomeRecentHonorItem[] {
  const limit = options?.limit ?? 3
  const hoverTitleByResultId = new Map<string, string>()
  const trophyInputs: TrophyRaceResultInput[] = results.map((result) => {
    const resolvedClass = resolveRaceResultCarClass(
      { carClass: result.carClass, carClassName: result.carClassName },
      options?.carClassAliasLookup
    )
    if (resolvedClass.hoverTitle) {
      hoverTitleByResultId.set(result.id, resolvedClass.hoverTitle)
    }
    return {
      ...result,
      carClassName: resolvedClass.displayName,
      drivers: result.drivers.map((driver) => ({
        custId: driver.custId,
        displayName: driver.displayName ?? '',
        user: driver.userId ? { id: driver.userId, name: null } : null,
      })),
    }
  })
  const cards = expandTrophyCards(trophyInputs, {
    viewerUserId: options?.viewerUserId,
    viewerCustomerId: options?.viewerCustomerId,
  })
  const pairedItems = buildTrophyDisplayItems(cards, { paired: true })

  return pairedItems.slice(0, Math.max(0, limit)).map((item) => {
    const awardBadges: HomeHonorAwardBadge[] = []
    if (item.podium) {
      awardBadges.push({
        kind: 'PODIUM',
        tier: item.podium.tier,
        label: `${formatTrophyTierLabel(item.podium.tier)} Podium`,
      })
    }
    if (item.dentistry) {
      awardBadges.push({
        kind: 'DENTISTRY',
        tier: item.dentistry.tier,
        label: `${formatTrophyTierLabel(item.dentistry.tier)} Dentistry`,
      })
    }
    const carClassHoverTitle = hoverTitleByResultId.get(item.raceResultId)

    return {
      raceResultId: item.raceResultId,
      trophyHref: buildTrophyDeepLinkPath(item.raceResultId),
      eventName: item.eventName,
      trackName: item.trackName,
      teamName: item.teamName,
      carClassName: item.carClassName,
      ...(carClassHoverTitle ? { carClassHoverTitle } : {}),
      startTime: item.startTime.toISOString(),
      finishStat: formatTrophyFinishStat(item.finishPositionInClass, item.carsInClass),
      primaryTier: item.primaryTier,
      primaryKind: item.primaryKind,
      isDual: item.isDual,
      viewerDrove: item.viewerDrove,
      awardBadges,
    }
  })
}

/**
 * Resolves the signed-in viewer's Rolling 1-Year Hall of Fame standing.
 * Returns `null` when the viewer has 0 eligible races in the Rolling 1-Year window.
 */
export function resolveViewerHallOfFameStanding(
  participations: HallOfFameParticipationInput[],
  viewerUserId: string,
  now: Date = new Date()
): HomeViewerHofStanding | null {
  const filter = resolveHallOfFameFilter(
    participations,
    { timeframe: 'rolling', rolling: '1y' },
    now
  )
  const standings = computeHallOfFameStandings(participations, filter, now)
  const entry = standings.find((row) => row.userId === viewerUserId)
  if (!entry) return null

  return {
    rank: entry.rank,
    isTied: entry.isTied,
    rankLabel: entry.isTied ? `=#${entry.rank}` : `#${entry.rank}`,
    raceCount: entry.points,
    totalRankedDrivers: standings.length,
    periodLabel: filter.periodLabel,
  }
}
