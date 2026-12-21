import {
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  neutralizeDiscordMentions,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from '../event-announcement'
import { toSafeDiscordMarkdownUrl } from '../iraceplan-utils'
import { getIracingSeasonInfo, type IracingSeasonInfo } from '../season-utils'
import { formatDiscordPitRules } from '../sporting-ruleset'
import {
  DISCORD_MAX_EMBED_DESCRIPTION_LENGTH,
  DISCORD_MAX_EMBED_FOOTER_LENGTH,
  DISCORD_MAX_EMBED_TITLE_LENGTH,
  DISCORD_MAX_EMBED_TOTAL_LENGTH,
  buildDiscordWebLink,
  buildHowToSignUpInstructions,
  buildViewEventButton,
  clampDiscordText,
  formatEventDuration,
  formatOptionalEventDuration,
  isSafeDiscordId,
  isSafeHttpUrl,
  normalizeSeriesName,
} from './links'

export interface WeeklyScheduleEvent {
  name: string
  track: string
  durationMins?: number | null
  startTime: Date
  endTime: Date
  raceTimes: Date[]
  tempValue?: number | null
  precipChance?: number | null
  carClasses: string[]
  registeredUsers: { name: string; discordId?: string }[]
  eventUrl: string
}

export interface NewEventNotificationData {
  name: string
  track: string
  trackConfig?: string | null
  startTime: Date
  endTime: Date
  raceTimes: Date[]
  durationMins?: number | null
  tempValue?: number | null
  precipChance?: number | null
  seriesId?: number | null
  seasonId?: number | null
  raceWeekNum?: number | null
  carClasses: string[]
  eventUrl: string
}

export interface EventSpotlightNotificationData {
  headline?: string | null
  message?: string | null
  eventName: string
  eventUrl: string
  userGuideUrl?: string
  track?: string | null
  trackConfig?: string | null
  durationMins?: number | null
  raceTimes: Date[]
  carClasses: string[]
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  registeredCount?: number
  announcedByName?: string | null
}

const MAX_NEW_EVENT_DIGEST_CHUNK_LENGTH = 3800
const MAX_SERIES_HEADER_NAME_LENGTH = 120
const MAX_SERIES_HEADER_CLASSES_LENGTH = 240
const MAX_SERIES_EVENT_TRACK_LENGTH = 160
const MAX_SPOTLIGHT_TIMESLOTS = 10

interface PreparedNewEvent {
  event: NewEventNotificationData
  sortedRaceTimes: Date[]
  earliestRaceTime: Date
  seasonInfo: IracingSeasonInfo | null
  displayWeekNum: number | null
  seriesKey: string
  seriesName: string
}

interface DigestSeriesGroup {
  key: string
  seriesName: string
  buildHeader: (maxHeaderLen: number) => string
  buildContinuedHeader: (maxHeaderLen: number) => string
  formatLines: Array<(maxLineLength: number) => string>
}

function sanitizeSingleLineText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim()
}

function escapeDiscordLinkLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]')
}

function clampEscapedDiscordLinkLabel(rawLabel: string, maxEscapedLength: number): string {
  if (maxEscapedLength <= 0) return ''
  let maxRaw = Math.min(rawLabel.length, maxEscapedLength)
  while (maxRaw > 0) {
    const candidate = clampDiscordText(rawLabel, maxRaw)
    const escaped = escapeDiscordLinkLabel(candidate)
    if (escaped.length <= maxEscapedLength) {
      return escaped
    }
    maxRaw -= Math.max(1, escaped.length - maxEscapedLength)
  }
  return ''
}

export function buildWeeklyScheduleEmbeds(events: WeeklyScheduleEvent[]) {
  return events.map((event) => {
    // Determine weather string
    let weather = 'Unknown'
    if (typeof event.tempValue === 'number') {
      weather = `${event.tempValue}°F`
      if (typeof event.precipChance === 'number') {
        weather += `, ${event.precipChance}% Rain`
      }
    }

    // Format lists
    const raceTimesList = event.raceTimes
      .sort((a, b) => a.getTime() - b.getTime())
      .map((time) => {
        const unix = Math.floor(time.getTime() / 1000)
        return `• <t:${unix}:F>`
      })
      .join('\n')

    const classesList = event.carClasses
      .sort()
      .map((c) => `• ${c}`)
      .join('\n')

    const usersList =
      event.registeredUsers.length > 0
        ? event.registeredUsers
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((u) => (u.discordId ? `• <@${u.discordId}>` : `• ${u.name}`))
            .join('\n')
        : '• 👻 _No registrations yet — be the first!_'

    const durationLabel = formatOptionalEventDuration(event.durationMins)
    const description = [
      `🏟️ **Track:** ${event.track}`,
      ...(durationLabel ? [`⏱️ **Duration:** ${durationLabel}`] : []),
      `🌤️ **Weather:** ${weather}`,
      '',
      `🕐 **Race Times:**`,
      raceTimesList,
      '',
      `🏎️ **Classes:**`,
      classesList,
      '',
      `👥 **Registered Drivers:**`,
      usersList,
    ].join('\n')

    return {
      title: `📅 ${event.name}`,
      url: event.eventUrl,
      description,
      color: 0x3498db, // Blue
    }
  })
}

function extractNotificationSeriesName(eventName: string): string {
  const singleLine = sanitizeSingleLineText(eventName)
  if (!singleLine) return 'Untitled Series'
  return normalizeSeriesName(singleLine) || singleLine
}

function resolveNewEventSeasonInfo(date: Date): IracingSeasonInfo | null {
  if (Number.isNaN(date.getTime())) {
    return null
  }
  try {
    return getIracingSeasonInfo(date)
  } catch {
    return null
  }
}

function prepareNewEvent(event: NewEventNotificationData): PreparedNewEvent {
  const validRaceTimes = event.raceTimes.filter((time) => !Number.isNaN(time.getTime()))
  const rawTimes = validRaceTimes.length > 0 ? validRaceTimes : [event.startTime]
  const sortedRaceTimes = [...rawTimes].sort((a, b) => a.getTime() - b.getTime())
  const earliestRaceTime = sortedRaceTimes[0]
  const seasonInfo = resolveNewEventSeasonInfo(earliestRaceTime)
  const displayWeekNum =
    typeof event.raceWeekNum === 'number' &&
    Number.isSafeInteger(event.raceWeekNum) &&
    event.raceWeekNum > 0
      ? event.raceWeekNum
      : (seasonInfo?.raceWeek ?? null)
  const seriesName = extractNotificationSeriesName(event.name)
  const seriesKey =
    typeof event.seriesId === 'number' && Number.isSafeInteger(event.seriesId) && event.seriesId > 0
      ? `series:${event.seriesId}`
      : `name:${seriesName.toLowerCase()}`

  return {
    event,
    sortedRaceTimes,
    earliestRaceTime,
    seasonInfo,
    displayWeekNum,
    seriesKey,
    seriesName,
  }
}

function comparePreparedNewEvents(a: PreparedNewEvent, b: PreparedNewEvent): number {
  const aTime = a.earliestRaceTime.getTime()
  const bTime = b.earliestRaceTime.getTime()
  const aSort = Number.isNaN(aTime) ? Number.POSITIVE_INFINITY : aTime
  const bSort = Number.isNaN(bTime) ? Number.POSITIVE_INFINITY : bTime

  if (aSort !== bSort) {
    return aSort - bSort
  }

  const aWeek = a.displayWeekNum ?? Number.POSITIVE_INFINITY
  const bWeek = b.displayWeekNum ?? Number.POSITIVE_INFINITY
  if (aWeek !== bWeek) {
    return aWeek - bWeek
  }

  return (
    a.event.name.localeCompare(b.event.name, 'en', { sensitivity: 'base' }) ||
    a.event.name.localeCompare(b.event.name, 'en')
  )
}

function formatSeriesHeaderClasses(events: readonly PreparedNewEvent[]): string | null {
  const classByLower = new Map<string, string>()
  for (const entry of events) {
    for (const rawClass of entry.event.carClasses) {
      const cleaned = sanitizeSingleLineText(rawClass)
      if (!cleaned) continue
      const key = cleaned.toLowerCase()
      if (!classByLower.has(key)) {
        classByLower.set(key, cleaned)
      }
    }
  }

  const sortedClasses = Array.from(classByLower.values()).sort(
    (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }) || a.localeCompare(b, 'en')
  )
  if (sortedClasses.length === 0) return null

  const included: string[] = []
  let currentLength = 0

  for (let i = 0; i < sortedClasses.length; i += 1) {
    const className = sortedClasses[i]
    const separatorLength = included.length > 0 ? 2 : 0
    const remainingAfterThis = sortedClasses.length - (i + 1)
    const overflowReserve =
      remainingAfterThis > 0 ? `, ...and ${remainingAfterThis} more`.length : 0

    if (
      included.length > 0 &&
      currentLength + separatorLength + className.length + overflowReserve >
        MAX_SERIES_HEADER_CLASSES_LENGTH
    ) {
      const remaining = sortedClasses.length - i
      included.push(`...and ${remaining} more`)
      break
    }

    const boundedClass =
      included.length === 0
        ? clampDiscordText(className, MAX_SERIES_HEADER_CLASSES_LENGTH - overflowReserve)
        : className
    included.push(boundedClass)
    currentLength += separatorLength + boundedClass.length
  }

  return included.join(', ')
}

function formatSeriesHeaderDuration(events: readonly PreparedNewEvent[]): {
  label: string | null
  hasMixedDurations: boolean
} {
  const durations = new Set<number>()
  for (const entry of events) {
    const mins = entry.event.durationMins
    if (typeof mins === 'number' && Number.isFinite(mins)) {
      const rounded = Math.round(mins)
      if (rounded > 0) {
        durations.add(rounded)
      }
    }
  }
  if (durations.size === 0) {
    return { label: null, hasMixedDurations: false }
  }
  const sorted = Array.from(durations).sort((a, b) => a - b)
  if (sorted.length === 1) {
    return { label: formatEventDuration(sorted[0]), hasMixedDurations: false }
  }
  return {
    label: `${formatEventDuration(sorted[0])}–${formatEventDuration(sorted[sorted.length - 1])}`,
    hasMixedDurations: true,
  }
}

function formatSeriesEventLine(
  prepared: PreparedNewEvent,
  rawSeriesName: string,
  includePerEventDuration: boolean,
  maxLineLength: number
): string {
  const { event, earliestRaceTime, displayWeekNum } = prepared
  const cleanTrack = sanitizeSingleLineText(event.track) || 'TBA'
  const cleanConfig = event.trackConfig ? sanitizeSingleLineText(event.trackConfig) : ''
  const rawTrack = cleanConfig ? `${cleanTrack} (${cleanConfig})` : cleanTrack
  const trackLabel = clampDiscordText(rawTrack, MAX_SERIES_EVENT_TRACK_LENGTH)

  let labelText: string
  if (displayWeekNum !== null) {
    labelText = `Wk ${displayWeekNum}: ${trackLabel}`
  } else {
    const rawEventName = sanitizeSingleLineText(event.name)
    const normalizedEventSeries = extractNotificationSeriesName(rawEventName)
    labelText =
      rawEventName &&
      rawEventName.toLowerCase() !== rawSeriesName.toLowerCase() &&
      normalizedEventSeries.toLowerCase() !== rawSeriesName.toLowerCase()
        ? `${clampDiscordText(rawEventName, 100)}: ${trackLabel}`
        : trackLabel
  }

  const dateLabel = !Number.isNaN(earliestRaceTime.getTime())
    ? `<t:${Math.floor(earliestRaceTime.getTime() / 1000)}:D>`
    : 'Unscheduled'

  const roundedDuration =
    typeof event.durationMins === 'number' && Number.isFinite(event.durationMins)
      ? Math.round(event.durationMins)
      : 0
  const durationSuffix =
    includePerEventDuration && roundedDuration > 0
      ? ` • ${formatEventDuration(roundedDuration)}`
      : ''

  const prefix = '• '
  const suffix = ` — ${dateLabel}${durationSuffix}`
  const trimmedUrl = typeof event.eventUrl === 'string' ? event.eventUrl.trim() : ''

  if (isSafeHttpUrl(trimmedUrl)) {
    const safeUrl = toSafeDiscordMarkdownUrl(trimmedUrl)
    const linkOverhead = '[]('.length + safeUrl.length + ')'.length
    const labelBudget = maxLineLength - prefix.length - suffix.length - linkOverhead
    if (labelBudget >= 8) {
      const safeLabel = clampEscapedDiscordLinkLabel(labelText, labelBudget)
      if (safeLabel.length > 0) {
        return `${prefix}[${safeLabel}](${safeUrl})${suffix}`
      }
    }
  }

  if (prefix.length + suffix.length < maxLineLength) {
    const plainBudget = maxLineLength - prefix.length - suffix.length
    const plainLabel = clampDiscordText(labelText, plainBudget)
    return `${prefix}${plainLabel}${suffix}`
  }

  return clampDiscordText(`${prefix}${labelText}${suffix}`, maxLineLength)
}

function formatBoldSeriesHeader(
  seriesName: string,
  metaParts: readonly string[],
  countSuffix: string | null,
  maxHeaderLen: number
): string {
  const fullBold = `**${seriesName}**`
  const metaJoined = metaParts.length > 0 ? ` • ${metaParts.join(' • ')}` : ''
  const trailing = `${metaJoined}${countSuffix ? ` ${countSuffix}` : ''}`
  const full = `${fullBold}${trailing}`
  if (full.length <= maxHeaderLen) {
    return full
  }
  const availableWithBold = maxHeaderLen - 4
  if (availableWithBold <= 0) {
    return clampDiscordText(seriesName, maxHeaderLen)
  }
  if (fullBold.length + 1 <= maxHeaderLen && trailing.length > 0) {
    const clampedTrailing = clampDiscordText(trailing, maxHeaderLen - fullBold.length)
    return `${fullBold}${clampedTrailing}`
  }
  return `**${clampDiscordText(seriesName, availableWithBold)}**`
}

/**
 * Chunks series-grouped digest sections into embed descriptions within `maxLength`.
 * Pairs every series header atomically with at least its first event bullet so a
 * chunk never ends with an orphaned header, and repeats the bold series name with
 * `(cont.)` when a single series spans multiple chunks.
 */
function chunkSeriesDigestGroups(
  groups: DigestSeriesGroup[],
  maxLength = MAX_NEW_EVENT_DIGEST_CHUNK_LENGTH
): string[] {
  const chunks: string[] = []
  let current = ''

  for (const group of groups) {
    if (group.formatLines.length === 0) continue

    const maxHeaderLen = Math.max(10, Math.min(maxLength - 20, Math.floor(maxLength * 0.6)))
    const header = group.buildHeader(maxHeaderLen)
    const continuedHeader = group.buildContinuedHeader(maxHeaderLen)

    const firstLineBudget = Math.max(1, maxLength - header.length - 1)
    const contLineBudget = Math.max(1, maxLength - continuedHeader.length - 1)

    const firstLine = clampDiscordText(group.formatLines[0](firstLineBudget), firstLineBudget)
    const firstBlock = `${header}\n${firstLine}`

    if (current.length === 0) {
      current = firstBlock
    } else if (current.length + 2 + firstBlock.length <= maxLength) {
      current = `${current}\n\n${firstBlock}`
    } else {
      chunks.push(current)
      current = firstBlock
    }

    for (let i = 1; i < group.formatLines.length; i += 1) {
      const candidateLine = clampDiscordText(group.formatLines[i](contLineBudget), contLineBudget)
      if (current.length + 1 + candidateLine.length <= maxLength) {
        current = `${current}\n${candidateLine}`
      } else {
        chunks.push(current)
        current = `${continuedHeader}\n${candidateLine}`
      }
    }
  }

  if (current.length > 0) {
    chunks.push(current)
  }

  return chunks
}

/**
 * Builds shortened series-grouped Discord embed(s) announcing newly discovered iRacing events.
 * Always omits individual race timeslot lists: groups events by series (sharing duration,
 * car classes, and multi-week count on the header), lists compact clickable per-week bullets
 * sorted chronologically, and chunks safely under Discord's embed character limits.
 */
export function buildNewEventEmbeds(
  events: NewEventNotificationData[],
  appTitle: string
): Array<{
  title: string
  url?: string
  description: string
  color: number
  footer: { text: string }
  timestamp: string
}> {
  if (events.length === 0) {
    return []
  }

  const timestamp = new Date().toISOString()
  const footerText = clampDiscordText(appTitle, DISCORD_MAX_EMBED_FOOTER_LENGTH)
  const preparedEvents = events.map(prepareNewEvent)

  const bySeries = new Map<string, PreparedNewEvent[]>()
  for (const entry of preparedEvents) {
    const list = bySeries.get(entry.seriesKey)
    if (list) {
      list.push(entry)
    } else {
      bySeries.set(entry.seriesKey, [entry])
    }
  }

  const sortedSeriesBuckets = Array.from(bySeries.entries())
    .map(([key, entries]) => {
      const sortedEntries = [...entries].sort(comparePreparedNewEvents)
      const earliestEntry = sortedEntries[0]
      const earliestMs = earliestEntry.earliestRaceTime.getTime()
      const sortTimeMs = Number.isNaN(earliestMs) ? Number.POSITIVE_INFINITY : earliestMs
      const rawSeriesName = earliestEntry.seriesName
      const displaySeriesName = clampDiscordText(rawSeriesName, MAX_SERIES_HEADER_NAME_LENGTH)
      return {
        key,
        rawSeriesName,
        displaySeriesName,
        sortTimeMs,
        entries: sortedEntries,
      }
    })
    .sort(
      (a, b) =>
        a.sortTimeMs - b.sortTimeMs ||
        a.displaySeriesName.localeCompare(b.displaySeriesName, 'en', { sensitivity: 'base' }) ||
        a.displaySeriesName.localeCompare(b.displaySeriesName, 'en')
    )

  const digestGroups: DigestSeriesGroup[] = sortedSeriesBuckets.map((bucket) => {
    const { label: durationLabel, hasMixedDurations } = formatSeriesHeaderDuration(bucket.entries)
    const classesLabel = formatSeriesHeaderClasses(bucket.entries)
    const allHaveKnownWeek = bucket.entries.every((e) => e.displayWeekNum !== null)
    const countSuffix =
      bucket.entries.length > 1
        ? `(${bucket.entries.length} ${allHaveKnownWeek ? 'weeks' : 'events'})`
        : null

    const metaParts: string[] = []
    if (durationLabel) metaParts.push(durationLabel)
    if (classesLabel) metaParts.push(classesLabel)

    return {
      key: bucket.key,
      seriesName: bucket.displaySeriesName,
      buildHeader: (maxHeaderLen: number) =>
        formatBoldSeriesHeader(bucket.displaySeriesName, metaParts, countSuffix, maxHeaderLen),
      buildContinuedHeader: (maxHeaderLen: number) => {
        const contSuffix = ' (cont.)'
        const availableWithBold = maxHeaderLen - 4 - contSuffix.length
        if (availableWithBold > 0) {
          return `**${clampDiscordText(bucket.displaySeriesName, availableWithBold)}${contSuffix}**`
        }
        return clampDiscordText(`${bucket.displaySeriesName}${contSuffix}`, maxHeaderLen)
      },
      formatLines: bucket.entries.map(
        (entry) => (maxLineLength: number) =>
          formatSeriesEventLine(entry, bucket.rawSeriesName, hasMixedDurations, maxLineLength)
      ),
    }
  })

  const baseTitle =
    preparedEvents.length === 1
      ? '🆕 New Event Discovered'
      : `🆕 ${preparedEvents.length} New Events Discovered`
  const firstTitle = clampDiscordText(baseTitle, DISCORD_MAX_EMBED_TITLE_LENGTH)
  const contTitle = clampDiscordText(`${baseTitle} (cont.)`, DISCORD_MAX_EMBED_TITLE_LENGTH)
  const maxTitleLength = Math.max(firstTitle.length, contTitle.length)
  const maxChunkLength = Math.min(
    MAX_NEW_EVENT_DIGEST_CHUNK_LENGTH,
    DISCORD_MAX_EMBED_DESCRIPTION_LENGTH,
    Math.max(100, DISCORD_MAX_EMBED_TOTAL_LENGTH - maxTitleLength - footerText.length)
  )

  const chunks = chunkSeriesDigestGroups(digestGroups, maxChunkLength)
  return chunks.map((chunk, index) => ({
    title: index === 0 ? firstTitle : contTitle,
    description: clampDiscordText(
      chunk,
      Math.min(DISCORD_MAX_EMBED_DESCRIPTION_LENGTH, maxChunkLength)
    ),
    color: 0x2ecc71, // Green
    footer: { text: footerText },
    timestamp,
  }))
}

/**
 * Builds a rich Event Spotlight Discord embed for manual admin announcements.
 */
export function buildEventSpotlightEmbed(data: EventSpotlightNotificationData, appTitle: string) {
  const validatedHeadline = validateAnnouncementHeadline(data.headline)
  const rawHeadline = validatedHeadline.valid
    ? validatedHeadline.headline
    : DEFAULT_ANNOUNCEMENT_HEADLINE
  const safeHeadline = clampDiscordText(neutralizeDiscordMentions(rawHeadline), 256)

  const cleanEventName = neutralizeDiscordMentions(
    sanitizeSingleLineText(data.eventName) || 'Event'
  )
  const title = clampDiscordText(`🏁 ${cleanEventName}`, DISCORD_MAX_EMBED_TITLE_LENGTH)

  const validatedActor = data.announcedByName?.trim()
    ? neutralizeDiscordMentions(sanitizeSingleLineText(data.announcedByName))
    : ''
  const footerText = clampDiscordText(
    validatedActor ? `Highlighted by ${validatedActor} • ${appTitle}` : appTitle,
    DISCORD_MAX_EMBED_FOOTER_LENGTH
  )

  const sections: string[] = []

  const validatedMessage = validateAnnouncementMessage(data.message)
  const rawMessage = validatedMessage.valid ? validatedMessage.message : null
  if (rawMessage) {
    const safeQuoteLines = neutralizeDiscordMentions(rawMessage)
      .split('\n')
      .map((line) => (line.length > 0 ? `> ${line}` : '>'))
    sections.push(safeQuoteLines.join('\n'))
  }

  const metaLines: string[] = []
  const cleanTrack = data.track ? neutralizeDiscordMentions(sanitizeSingleLineText(data.track)) : ''
  const cleanConfig = data.trackConfig
    ? neutralizeDiscordMentions(sanitizeSingleLineText(data.trackConfig))
    : ''
  if (cleanTrack) {
    const trackText = cleanConfig ? `${cleanTrack} (${cleanConfig})` : cleanTrack
    metaLines.push(`🏟️ **Track:** ${trackText}`)
  }

  const durationLabel = formatOptionalEventDuration(data.durationMins)
  if (durationLabel) {
    metaLines.push(`⏱️ **Duration:** ${durationLabel}`)
  }

  if (typeof data.tempValue === 'number' && Number.isFinite(data.tempValue)) {
    let weather = `${data.tempValue}°F`
    if (typeof data.precipChance === 'number' && Number.isFinite(data.precipChance)) {
      weather += `, ${data.precipChance}% Rain`
    }
    metaLines.push(`🌤️ **Weather:** ${weather}`)
  }

  const pitRulesSummary = formatDiscordPitRules(data.sportingRuleset)
  if (pitRulesSummary) {
    metaLines.push(`⛽ **Pit Rules:** ${pitRulesSummary}`)
  }

  if (typeof data.registeredCount === 'number' && data.registeredCount > 0) {
    const driverLabel = data.registeredCount === 1 ? 'driver' : 'drivers'
    metaLines.push(`👥 **Signed Up:** ${data.registeredCount} ${driverLabel}`)
  }

  if (metaLines.length > 0) {
    sections.push(metaLines.join('\n'))
  }

  const validRaceTimes = data.raceTimes
    .filter((time): time is Date => time instanceof Date && Number.isFinite(time.getTime()))
    .sort((a, b) => a.getTime() - b.getTime())

  if (validRaceTimes.length > 0) {
    const displayedTimes = validRaceTimes.slice(0, MAX_SPOTLIGHT_TIMESLOTS)
    const remainingCount = validRaceTimes.length - displayedTimes.length
    const timeLines = [
      '🕐 **Race Times:**',
      ...displayedTimes.map((time) => `• <t:${Math.floor(time.getTime() / 1000)}:F>`),
      ...(remainingCount > 0 ? [`• _...and ${remainingCount} more timeslots_`] : []),
    ]
    sections.push(timeLines.join('\n'))
  }

  const sortedClasses = Array.from(
    new Set(
      data.carClasses
        .map((c) => neutralizeDiscordMentions(sanitizeSingleLineText(c)))
        .filter((c) => c.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b))

  if (sortedClasses.length > 0) {
    sections.push(['🏎️ **Classes:**', ...sortedClasses.map((c) => `• ${c}`)].join('\n'))
  }

  const trimmedEventUrl = data.eventUrl?.trim()
  const safeEventUrl = isSafeHttpUrl(trimmedEventUrl) ? trimmedEventUrl : undefined

  const howToSignUp = buildHowToSignUpInstructions({
    eventUrl: safeEventUrl,
    userGuideUrl: data.userGuideUrl,
    includeViewButtonHint: true,
  })
  sections.push(`📝 **How to Sign Up**\n${howToSignUp}`)

  const maxDescriptionBudget = Math.max(
    0,
    Math.min(
      DISCORD_MAX_EMBED_DESCRIPTION_LENGTH,
      DISCORD_MAX_EMBED_TOTAL_LENGTH - title.length - safeHeadline.length - footerText.length
    )
  )
  const description = clampDiscordText(sections.join('\n\n'), maxDescriptionBudget)

  const embed: {
    author: { name: string }
    title: string
    description: string
    color: number
    timestamp: string
    footer: { text: string }
    url?: string
  } = {
    author: { name: safeHeadline },
    title,
    description,
    color: 0xf59e0b,
    timestamp: new Date().toISOString(),
    footer: { text: footerText },
  }

  if (safeEventUrl) {
    embed.url = safeEventUrl
  }

  return embed
}

/**
 * Builds the Discord link-button row for an Event Spotlight post, including
 * "View Event" (when safe HTTP(S)) and optionally "View Thread" (when both guildId
 * and threadId are valid Discord IDs).
 */
export function buildEventSpotlightButtons(options: {
  eventUrl: string
  guildId?: string | null
  threadId?: string | null
}) {
  const buttons: Array<{ type: 2; style: 5; label: string; url: string }> = []

  const trimmedUrl = options.eventUrl?.trim()
  if (isSafeHttpUrl(trimmedUrl) && trimmedUrl.length <= 512) {
    buttons.push(buildViewEventButton(trimmedUrl))
  }

  const trimmedGuildId = typeof options.guildId === 'string' ? options.guildId.trim() : ''
  const trimmedThreadId = typeof options.threadId === 'string' ? options.threadId.trim() : ''
  if (isSafeDiscordId(trimmedGuildId) && isSafeDiscordId(trimmedThreadId)) {
    buttons.push({
      type: 2,
      style: 5,
      label: 'View Thread',
      url: buildDiscordWebLink({ guildId: trimmedGuildId, threadId: trimmedThreadId }),
    })
  }

  if (buttons.length === 0) {
    return undefined
  }

  return [
    {
      type: 1 as const,
      components: buttons,
    },
  ]
}
