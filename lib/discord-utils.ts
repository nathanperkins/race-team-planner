import {
  DEFAULT_ANNOUNCEMENT_HEADLINE,
  neutralizeDiscordMentions,
  validateAnnouncementHeadline,
  validateAnnouncementMessage,
} from './event-announcement'
import { isSafeIRacePlanUrl, toSafeDiscordMarkdownUrl } from './iraceplan-utils'
import { getIracingSeasonInfo, type IracingSeasonInfo } from './season-utils'
import { formatDiscordPitRules } from './sporting-ruleset'
import {
  formatDentistryBadge,
  formatDentistrySummary,
  formatOrdinal,
  formatPodiumBadge,
  formatTrophyDuration,
  getDentistryAward,
  getIracingResultUrl,
  getPodiumTier,
  type TrophyTier,
} from './trophy-utils'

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

export interface RaceTimeslotData {
  raceStartTime: Date
  teams: Array<{
    name: string
    carClassName?: string
    avgSof?: number
    threadUrl?: string
    members: Array<{
      name: string
      carClass: string
      discordId?: string
      registrationId?: string
    }>
  }>
  unassigned?: Array<{
    name: string
    carClass: string
    discordId?: string
    registrationId?: string
  }>
}

export type RosterChange =
  | { type: 'added'; driverName: string; teamName: string }
  | {
      type: 'dropped'
      driverName: string
      fromTeam?: string
      stillRegisteredCount: number
      carClassName?: string
    }
  | { type: 'moved'; driverName: string; fromTeam: string; toTeam: string }
  | { type: 'unassigned'; driverName: string; fromTeam: string }
  | {
      type: 'teamClassChanged'
      teamName: string
      fromClass: string
      toClass: string
      drivers: string[]
    }

export interface TeamsAssignedNotificationData {
  eventName: string
  raceUrl: string
  track?: string
  trackConfig?: string
  durationMins?: number | null
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  carClasses: string[]
  timeslots: RaceTimeslotData[]
  threadId?: string | null
  mentionRegistrationIds?: string[]
  rosterChanges?: RosterChange[]
  teamThreads?: Record<string, string>
  teamNameById?: Map<string, string>
  adminName?: string
}

export interface RegistrationNotificationData {
  userName: string
  userAvatarUrl?: string
  eventName: string
  raceStartTime: Date
  durationMins?: number | null
  carClassId?: string
  carClassName: string
  eventUrl: string
  userGuideUrl?: string
  discordUser?: { id: string; name: string }
  otherRegisteredDrivers?: Array<{
    name: string
    carClassId?: string
    carClassName: string
    discordId?: string
  }>
  threadId: string
  guildId: string
  track?: string
  trackConfig?: string
}

type DiscordMessageComponent = Record<string, unknown>

function buildRegisteredByClassGroups(
  entries: Array<{ name: string; carClassName: string; discordId?: string }>,
  maxDrivers = 16
) {
  const grouped = new Map<string, string[]>()

  entries.slice(0, maxDrivers).forEach((entry) => {
    const className = entry.carClassName || 'Unknown Class'
    const list = grouped.get(className) ?? []
    list.push(entry.discordId ? `<@${entry.discordId}>` : entry.name)
    grouped.set(className, list)
  })

  return {
    grouped,
    truncatedCount: Math.max(entries.length - maxDrivers, 0),
  }
}

function formatRegisteredByClass(
  entries: Array<{ name: string; carClassName: string; discordId?: string }>,
  maxDrivers = 16
): string {
  const { grouped, truncatedCount } = buildRegisteredByClassGroups(entries, maxDrivers)

  const lines: string[] = []
  grouped.forEach((drivers, className) => {
    lines.push(`**${className}**`)
    lines.push(...drivers)
  })

  if (truncatedCount > 0) {
    lines.push(`...and ${truncatedCount} more`)
  }

  return lines.length > 0 ? lines.join('\n') : 'No one else yet.'
}

export interface OnboardingNotificationData {
  userName: string
  userAvatarUrl?: string
  iracingCustomerId: string
  iracingName?: string
  profileUrl: string
  discordUser?: { id: string; name: string }
  missingRequiredTeams?: string[]
}

/** Build a `discord://-/channels/...` deep link that opens the Discord
 * desktop/mobile app.  Use this for links displayed on web pages (e.g.
 * RaceDetails) so that they open the app instead of the browser. */
export function buildDiscordAppLink(options: { guildId: string; threadId: string }) {
  return `discord://-/channels/${options.guildId}/${options.threadId}`
}

/** Build an `https://discord.com/channels/...` link that works well within any
 * Discord client.  Use this for links embedded in Discord notifications so they
 * render as clickable links appropriately within the same platform. */
export function buildDiscordWebLink(options: { guildId: string; threadId: string }) {
  return `https://discord.com/channels/${options.guildId}/${options.threadId}`
}

/** Returns true when the given user-agent string belongs to a mobile browser
 * (iOS or Android) that is unlikely to have the discord:// URI scheme
 * registered at the OS level. On these platforms, web links should be used
 * instead of app deep links. */
export function isMobileUserAgent(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod/i.test(userAgent)
}

/** Build the appropriate Discord channel link for the given user agent.
 * Returns a `discord://` deep link on desktop (opens the native app) and an
 * `https://discord.com` link on mobile (where the deep link scheme is not
 * reliably registered). */
export function buildDiscordLink(options: {
  guildId: string
  threadId: string
  userAgent: string
}) {
  if (isMobileUserAgent(options.userAgent)) {
    return buildDiscordWebLink({ guildId: options.guildId, threadId: options.threadId })
  }
  return buildDiscordAppLink({ guildId: options.guildId, threadId: options.threadId })
}

const ALLOWED_EXTERNAL_HREF_PROTOCOLS = new Set(['https:', 'http:', 'discord:'])

/** Convert a `discord://` deep link to an `https://discord.com` URL on mobile,
 * leaving it unchanged on desktop. Handles both `discord://-/...` and
 * `discord://discord.com/...` formats. Rejects disallowed URI schemes (e.g.
 * `javascript:`, `data:`) by falling back to `#`. */
export function resolveDiscordHref(href: string, userAgent: string): string {
  const trimmed = href.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return '#'
  }

  if (!ALLOWED_EXTERNAL_HREF_PROTOCOLS.has(parsed.protocol)) {
    return '#'
  }

  if (parsed.protocol === 'discord:' && isMobileUserAgent(userAgent)) {
    return trimmed.replace(/^discord:\/\/(?:-\/|discord\.com\/)/i, 'https://discord.com/')
  }
  return trimmed
}

export function normalizeSeriesName(name: string) {
  return name
    .replace(/\s[-–—]\s\d{4}.*$/i, '')
    .replace(/\s[-–—]\sSeason\s?\d+.*$/i, '')
    .replace(/\s[-–—]\sWeek\s?\d+.*$/i, '')
    .trim()
}

export function chunkLines(lines: string[], maxLength = 1800) {
  const chunks: string[] = []
  let current = ''

  for (let line of lines) {
    // If the single line itself is longer than maxLength, it must be split
    if (line.length > maxLength) {
      // First push current if it has content
      if (current.length) {
        chunks.push(current)
        current = ''
      }

      // Split the long line into multiple chunks
      while (line.length > maxLength) {
        chunks.push(line.slice(0, maxLength))
        line = line.slice(maxLength)
      }
      current = line
      continue
    }

    const next = current.length ? `${current}\n${line}` : line
    if (next.length > maxLength) {
      chunks.push(current)
      current = line
    } else {
      current = next
    }
  }

  if (current.length) {
    chunks.push(current)
  }
  return chunks
}

export function formatTeamLines(
  teams: RaceTimeslotData['teams'],
  unassigned: RaceTimeslotData['unassigned']
) {
  const lines: string[] = []
  teams.forEach((team) => {
    const classLabel = team.carClassName ? ` • ${team.carClassName}` : ''
    const sofLabel = typeof team.avgSof === 'number' ? ` • ${team.avgSof} SOF` : ''
    lines.push(`**${team.name}**${classLabel}${sofLabel}`)
    if (team.threadUrl) {
      lines.push(`↳ [Team Thread](${team.threadUrl})`)
    }
    if (team.members.length === 0) {
      lines.push('• _No drivers assigned_')
      lines.push('')
      return
    }
    team.members.forEach((member) => {
      const label = member.discordId ? `<@${member.discordId}>` : member.name
      lines.push(`• ${label}`)
    })
    lines.push('')
  })

  if (unassigned && unassigned.length > 0) {
    const byClass = new Map<string, typeof unassigned>()
    for (const member of unassigned) {
      const group = byClass.get(member.carClass) ?? []
      group.push(member)
      byClass.set(member.carClass, group)
    }
    const sortedClasses = [...byClass.keys()].sort()
    for (const carClass of sortedClasses) {
      lines.push(`**Unassigned - ${carClass}**`)
      const members = byClass.get(carClass)
      if (!members) continue
      members.sort((a, b) => {
        const labelA = a.discordId ? `<@${a.discordId}>` : a.name
        const labelB = b.discordId ? `<@${b.discordId}>` : b.name
        return labelA.localeCompare(labelB)
      })
      for (const member of members) {
        const label = member.discordId ? `<@${member.discordId}>` : member.name
        lines.push(`• ${label}`)
      }
      lines.push('')
    }
  }

  return lines
}

export function formatMultiTimeslotTeamLines(timeslots: RaceTimeslotData[]) {
  const lines: string[] = []

  for (const slot of timeslots) {
    const unix = Math.floor(slot.raceStartTime.getTime() / 1000)
    const timeLabel = `<t:${unix}:F>`

    lines.push(`━━━━━━━━━━━━━━━━━━━━`)
    lines.push(`⏰ **${timeLabel}**`)
    lines.push(`━━━━━━━━━━━━━━━━━━━━`)
    lines.push('')

    const teamLines = formatTeamLines(slot.teams, slot.unassigned)
    if (teamLines.length === 0) {
      lines.push('_No teams or drivers assigned yet._')
      lines.push('')
    } else {
      lines.push(...teamLines)
    }
  }

  return lines
}

/** Collect a map of registrationId → discordId from all timeslots. */
export function collectDiscordIds(timeslots: RaceTimeslotData[]): Map<string, string> {
  const ids = new Map<string, string>()
  for (const slot of timeslots) {
    for (const team of slot.teams) {
      for (const member of team.members) {
        if (member.registrationId && member.discordId) {
          ids.set(member.registrationId, member.discordId)
        }
      }
    }
    if (slot.unassigned) {
      for (const member of slot.unassigned) {
        if (member.registrationId && member.discordId) {
          ids.set(member.registrationId, member.discordId)
        }
      }
    }
  }
  return ids
}

/** Format a date in ISO format (YYYY-MM-DD) for Discord thread names. */
export function formatISODate(
  date: Date,
  options?: { locale?: string; timeZone?: string }
): string {
  const timeZone = options?.timeZone ?? 'America/Los_Angeles'

  // en-CA locale naturally uses YYYY-MM-DD format
  const formatter = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  })
  return formatter.format(date)
}

/** Format date as M/D (no year) using locale/timezone. */
export function formatMonthDay(
  date: Date,
  options?: { locale?: string; timeZone?: string }
): string {
  const locale = options?.locale ?? 'en-US'
  const timeZone = options?.timeZone ?? 'America/Los_Angeles'
  const formatter = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    day: 'numeric',
    timeZone,
  })
  return formatter.format(date)
}

/** Build a Discord thread name for an event (date only, no specific time). */
export function buildEventThreadName(
  eventName: string,
  firstStartTime: Date,
  options?: { locale?: string; timeZone?: string; lastStartTime?: Date }
): string {
  const cleanName = normalizeSeriesName(eventName)
  const startDateLabel = formatMonthDay(firstStartTime, options)
  const endStartTime = options?.lastStartTime ?? firstStartTime
  const endDateLabel = formatMonthDay(endStartTime, options)
  const dateLabel =
    startDateLabel === endDateLabel ? startDateLabel : `${startDateLabel}-${endDateLabel}`
  return `${cleanName} (${dateLabel})`
}

function compactTeamNameForThread(teamName: string): string {
  const normalized = teamName.trim().replace(/\s+/g, ' ')
  if (normalized.length <= 85) return normalized
  return `${normalized.slice(0, 82).trim()}...`
}

export function resolveTeamThreadLabel(options: {
  teamName: string
  teamAlias?: string | null
  teamOfficialName?: string | null
}): string {
  const alias = options.teamAlias?.trim()
  if (alias) return compactTeamNameForThread(alias)

  const officialName = options.teamOfficialName?.trim() || options.teamName.trim()
  return compactTeamNameForThread(officialName)
}

/** Build a Discord thread name for a team in a specific race timeslot. */
export function buildTeamThreadName(options: {
  teamName: string
  teamAlias?: string | null
  teamOfficialName?: string | null
  eventName: string
  raceStartTime: Date
  locale?: string
  timeZone?: string
}): string {
  const locale = options.locale ?? 'en-US'
  const timeZone = options.timeZone ?? 'America/Los_Angeles'
  const teamThreadLabel = resolveTeamThreadLabel({
    teamName: options.teamName,
    teamAlias: options.teamAlias,
    teamOfficialName: options.teamOfficialName,
  })
  const cleanName = normalizeSeriesName(options.eventName)
  const dateLabel = new Intl.DateTimeFormat(locale, {
    month: 'numeric',
    day: 'numeric',
    timeZone,
  }).format(options.raceStartTime)
  const timeLabel = new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
  }).format(options.raceStartTime)
  return `${teamThreadLabel} • ${cleanName} (${dateLabel} ${timeLabel})`
}

/** Build embeds for teams assigned notification. */
export function buildTeamsAssignedEmbeds(data: TeamsAssignedNotificationData, appTitle: string) {
  const carClasses = [...data.carClasses].sort()

  // Build event info header
  const eventInfoLines: string[] = []

  if (data.track) {
    let trackVal = data.track
    if (data.trackConfig) trackVal += ` (${data.trackConfig})`
    eventInfoLines.push(`**🏟️ Track:** ${trackVal}`)
    eventInfoLines.push('')
  }

  const durationLabel = formatOptionalEventDuration(data.durationMins)
  if (durationLabel) {
    eventInfoLines.push(`**⏱️ Duration:** ${durationLabel}`)
    eventInfoLines.push('')
  }

  if (typeof data.tempValue === 'number') {
    let weather = `${data.tempValue}°F`
    if (typeof data.precipChance === 'number') {
      weather += `, ${data.precipChance}% Rain`
    }
    eventInfoLines.push(`**🌤️ Weather:** ${weather}`)
    eventInfoLines.push('')
  }

  const pitRulesSummary = formatDiscordPitRules(data.sportingRuleset)
  if (pitRulesSummary) {
    eventInfoLines.push(`**⛽ Pit Rules:** ${pitRulesSummary}`)
    eventInfoLines.push('')
  }

  eventInfoLines.push(`**🕐 Race Times:**`)
  data.timeslots.forEach((slot) => {
    const unix = Math.floor(slot.raceStartTime.getTime() / 1000)
    eventInfoLines.push(`• <t:${unix}:F>`)
  })
  eventInfoLines.push('')

  if (carClasses.length > 0) {
    eventInfoLines.push(`**🏎 Classes:**`)
    carClasses.forEach((carClass) => {
      eventInfoLines.push(`• ${carClass}`)
    })
    eventInfoLines.push('')
  }

  const teamLines = formatMultiTimeslotTeamLines(data.timeslots)
  const allLines = [...eventInfoLines, ...teamLines]
  const chunks = chunkLines(allLines, 3800)

  return chunks.map((chunk, index) => {
    const seriesName = normalizeSeriesName(data.eventName)
    const title =
      index === 0 ? `🏁 Event Thread: ${seriesName}` : `🏁 Event Thread: ${seriesName} (cont.)`

    // Add official description before event info for first chunk
    let description = chunk
    if (index === 0) {
      const officialDesc = `Official preparation and coordination thread for **${seriesName}**.\n\n`
      description = officialDesc + chunk
    }

    const embed: {
      title: string
      description: string
      color: number
      url: string
      timestamp: string
      footer: { text: string }
    } = {
      title,
      description,
      color: 0x5865f2, // Blurple
      url: data.raceUrl,
      timestamp: new Date().toISOString(),
      footer: {
        text: appTitle,
      },
    }

    return embed
  })
}

export interface TeamThreadEmbedData {
  teamName: string
  teamAlias?: string | null
  teamOfficialName?: string | null
  eventName: string
  raceStartTime: Date
  iracePlanUrl?: string | null
  raceUrl?: string
  track?: string
  trackConfig?: string
  tempValue?: number | null
  precipChance?: number | null
  sportingRuleset?: string | null
  carClassName?: string
  members?: string[]
  createdByName?: string
  editedByName?: string
}

/** Build action-row link buttons for a Discord team thread starter message. */
export function buildTeamThreadButtons(options: {
  eventUrl?: string | null
  mainEventThreadUrl?: string
  iracePlanUrl?: string | null
}) {
  const safeEventUrl = isSafeHttpUrl(options.eventUrl) ? options.eventUrl.trim() : null
  const safeMainEventThreadUrl = isSafeHttpUrl(options.mainEventThreadUrl)
    ? options.mainEventThreadUrl.trim()
    : null
  const safeIRacePlanUrl = isSafeIRacePlanUrl(options.iracePlanUrl)
    ? options.iracePlanUrl.trim()
    : null
  return [
    ...(safeEventUrl ? [buildViewEventButton(safeEventUrl)] : []),
    ...(safeMainEventThreadUrl ? [buildMainEventThreadButton(safeMainEventThreadUrl)] : []),
    ...(safeIRacePlanUrl ? [buildIRacePlanButton(safeIRacePlanUrl)] : []),
  ]
}

/** Build the starter embed for a Discord team preparation thread. */
export function buildTeamThreadEmbed(data: TeamThreadEmbedData, appTitle: string) {
  const teamThreadLabel = resolveTeamThreadLabel({
    teamName: data.teamName,
    teamAlias: data.teamAlias,
    teamOfficialName: data.teamOfficialName,
  })
  const safeIRacePlanUrl = isSafeIRacePlanUrl(data.iracePlanUrl) ? data.iracePlanUrl.trim() : null
  const pitRulesSummary = formatDiscordPitRules(data.sportingRuleset)

  return {
    title: `🏎️ Team Thread: ${teamThreadLabel}`,
    description: `Official preparation and coordination thread for **${teamThreadLabel}** in **${data.eventName}**.`,
    color: 0x5865f2, // Blurple
    url: data.raceUrl,
    fields: [
      {
        name: '🏎️ Team',
        value: teamThreadLabel,
        inline: true,
      },
      {
        name: '🏁 Class',
        value: data.carClassName || 'Unknown',
        inline: true,
      },
      {
        name: '🕐 Race Start',
        value: `<t:${Math.floor(data.raceStartTime.getTime() / 1000)}:F>`,
        inline: true,
      },
      ...(data.members !== undefined
        ? [
            {
              name: '👥 Members',
              value: data.members.length > 0 ? data.members.join('\n') : '*No drivers registered*',
              inline: false,
            },
          ]
        : []),
      ...(safeIRacePlanUrl
        ? [
            {
              name: '📋 Strategy Plan',
              value: `[Open in iRacePlan](${toSafeDiscordMarkdownUrl(safeIRacePlanUrl)})`,
              inline: true,
            },
          ]
        : []),
      ...(pitRulesSummary
        ? [
            {
              name: '⛽ Pit Rules',
              value: pitRulesSummary,
              inline: false,
            },
          ]
        : []),
      ...(data.track
        ? [
            {
              name: '🏟️ Track',
              value: data.trackConfig ? `${data.track} (${data.trackConfig})` : data.track,
              inline: true,
            },
          ]
        : []),
      ...(typeof data.tempValue === 'number'
        ? [
            {
              name: '🌤️ Weather',
              value:
                typeof data.precipChance === 'number'
                  ? `${data.tempValue}°F, ${data.precipChance}% Rain`
                  : `${data.tempValue}°F`,
              inline: true,
            },
          ]
        : []),
      ...(data.createdByName
        ? [
            {
              name: 'Created By',
              value: data.createdByName,
              inline: true,
            },
          ]
        : []),
      ...(data.editedByName
        ? [
            {
              name: 'Edited By',
              value: data.editedByName,
              inline: true,
            },
          ]
        : []),
    ],
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }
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

export const DEFAULT_APP_BASE_URL = 'http://localhost:3000'

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f) {
      return true
    }
  }
  return /\s/.test(value)
}

/**
 * Resolve the application's base URL from `NEXTAUTH_URL` (or an explicit value),
 * trimming whitespace, validating an HTTP(S) URL, stripping trailing slashes,
 * and falling back to `http://localhost:3000`.
 */
export function resolveAppBaseUrl(rawUrl: string | undefined = process.env.NEXTAUTH_URL): string {
  const trimmed = rawUrl?.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) {
    return DEFAULT_APP_BASE_URL
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return DEFAULT_APP_BASE_URL
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.origin}${cleanPath}`
  } catch {
    return DEFAULT_APP_BASE_URL
  }
}

function toSafeDiscordHttpUrl(rawUrl?: string): string | null {
  const trimmed = rawUrl?.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    return trimmed
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/</g, '%3C')
      .replace(/>/g, '%3E')
  } catch {
    return null
  }
}

/**
 * Build concise, Discord-formatted "How to Sign Up" instructions for race
 * registration notifications, linking directly to the event page (when a valid
 * HTTP(S) URL is available) and optionally to the User Guide video.
 */
export function buildHowToSignUpInstructions(options?: {
  eventUrl?: string
  userGuideUrl?: string
  includeViewButtonHint?: boolean
}): string {
  const safeEventUrl = toSafeDiscordHttpUrl(options?.eventUrl)
  const safeUserGuideUrl = toSafeDiscordHttpUrl(options?.userGuideUrl)
  const includeViewButtonHint = options?.includeViewButtonHint ?? true

  let stepOne: string
  if (includeViewButtonHint && safeEventUrl) {
    stepOne = `1. Click **View Event** below (or open the [event page](${safeEventUrl})) and sign in with Discord.`
  } else if (includeViewButtonHint) {
    stepOne = '1. Click **View Event** below and sign in with Discord.'
  } else if (safeEventUrl) {
    stepOne = `1. Open the [event page](${safeEventUrl}) and sign in with Discord.`
  } else {
    stepOne = '1. Open the planner app and sign in with Discord.'
  }

  const lines = [
    stepOne,
    '2. First time? Link your iRacing Customer ID and agree to Team Expectations.',
    '3. Click **Register** on a timeslot and choose your car class.',
  ]

  if (safeUserGuideUrl) {
    lines.push(`📖 Need a walkthrough? Watch the [User Guide](${safeUserGuideUrl}).`)
  }

  return lines.join('\n')
}

export function buildRegistrationEmbed(
  data: RegistrationNotificationData,
  appTitle: string,
  options?: {
    includeRegisteredDrivers?: boolean
    includeViewEventLink?: boolean
    includeDiscussionLink?: boolean
    includeHowToSignUp?: boolean
  }
) {
  const unixTimestamp = Math.floor(data.raceStartTime.getTime() / 1000)
  const discordTimestamp = `<t:${unixTimestamp}:F>`
  const durationLabel = formatOptionalEventDuration(data.durationMins)

  const threadUrl = buildDiscordWebLink({ guildId: data.guildId, threadId: data.threadId })

  // Use simplified format when includeRegisteredDrivers is true
  if (options?.includeRegisteredDrivers) {
    const newRegistrant = {
      name: data.userName,
      carClassId: data.carClassId,
      carClassName: data.carClassName,
      discordId: data.discordUser?.id,
    }
    const others = (data.otherRegisteredDrivers ?? []).filter(
      (entry) => entry.name.trim().length > 0 && entry.carClassName.trim().length > 0
    )

    // Only include racers in the same class (prefer exact ID match when available)
    const sameClassRacers = [newRegistrant, ...others].filter((racer) =>
      data.carClassId && racer.carClassId
        ? racer.carClassId === data.carClassId
        : racer.carClassName === data.carClassName
    )

    const descriptionLines: string[] = []
    descriptionLines.push(`🏆 ${data.eventName}`)

    if (data.track) {
      const trackLine = data.trackConfig ? `${data.track} - ${data.trackConfig}` : data.track
      descriptionLines.push(`🏟️ ${trackLine}`)
    }

    descriptionLines.push(`📅 ${discordTimestamp}`)
    if (durationLabel) {
      descriptionLines.push(`⏱️ ${durationLabel}`)
    }
    descriptionLines.push(`🏎️ ${data.carClassName}`)
    descriptionLines.push('')
    descriptionLines.push('🧑‍🚀 Racers in Class')

    sameClassRacers.forEach((racer) => {
      const label = racer.discordId ? `<@${racer.discordId}>` : racer.name
      descriptionLines.push(`- ${label}`)
    })

    if (options?.includeHowToSignUp ?? true) {
      descriptionLines.push('')
      descriptionLines.push('📝 **How to Sign Up**')
      descriptionLines.push(
        buildHowToSignUpInstructions({
          eventUrl: data.eventUrl,
          userGuideUrl: data.userGuideUrl,
          includeViewButtonHint: true,
        })
      )
    }

    const embed: {
      title: string
      description: string
      color: number
      fields: Array<{ name: string; value: string; inline: boolean }>
      url: string
      timestamp: string
      footer: { text: string }
      thumbnail?: { url: string }
    } = {
      title: `🚦 ${data.userName} registered for a race!`,
      description: descriptionLines.join('\n'),
      color: 0x5865f2, // Discord blurple color
      fields: [],
      url: data.eventUrl,
      timestamp: new Date().toISOString(),
      footer: {
        text: appTitle,
      },
    }

    if (data.userAvatarUrl) {
      embed.thumbnail = {
        url: data.userAvatarUrl,
      }
    }

    return embed
  }

  // Legacy format for backward compatibility
  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    {
      name: '🏎️ Car Class',
      value: data.carClassName,
      inline: true,
    },
    {
      name: '🕐 Race Time',
      value: discordTimestamp,
      inline: true,
    },
    ...(durationLabel
      ? [
          {
            name: '⏱️ Duration',
            value: durationLabel,
            inline: true,
          },
        ]
      : []),
  ]

  if (options?.includeDiscussionLink ?? true) {
    fields.push({
      name: '💬 Discussion',
      value: `[View Event Thread](${threadUrl})`,
      inline: true,
    })
  }

  if (options?.includeViewEventLink) {
    fields.push({
      name: '🔗 View Event',
      value: `[Open Event Page](${data.eventUrl})`,
      inline: false,
    })
  }

  if (options?.includeHowToSignUp) {
    fields.push({
      name: '📝 How to Sign Up',
      value: buildHowToSignUpInstructions({
        eventUrl: data.eventUrl,
        userGuideUrl: data.userGuideUrl,
        includeViewButtonHint: false,
      }),
      inline: false,
    })
  }

  const embed: {
    title: string
    description: string
    color: number
    fields: Array<{ name: string; value: string; inline: boolean }>
    url: string
    timestamp: string
    footer: { text: string }
    thumbnail?: { url: string }
  } = {
    title: '🏁 New Race Registration',
    description: data.discordUser
      ? `<@${data.discordUser.id}> has registered for **${data.eventName}**`
      : `**${data.userName}** has registered for **${data.eventName}**`,
    color: 0x5865f2, // Discord blurple color
    fields,
    url: data.eventUrl,
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }

  if (data.userAvatarUrl) {
    embed.thumbnail = {
      url: data.userAvatarUrl,
    }
  }

  return embed
}

export function buildRegistrationComponentsV2(
  data: RegistrationNotificationData
): DiscordMessageComponent[] {
  const unixTimestamp = Math.floor(data.raceStartTime.getTime() / 1000)
  const discussionUrl = buildDiscordWebLink({ guildId: data.guildId, threadId: data.threadId })
  const actor = data.discordUser ? `<@${data.discordUser.id}>` : `**${data.userName}**`
  const others = (data.otherRegisteredDrivers ?? []).filter(
    (entry) => entry.name.trim().length > 0 && entry.carClassName.trim().length > 0
  )

  const headerSummary = [
    '\uD83C\uDFC1 **New Race Registration**',
    `${actor} has registered for **${data.eventName}**`,
  ].join('\n')
  const rosterSummary = [
    '\uD83D\uDC65 **Already Registered By Class**',
    formatRegisteredByClass(others),
  ].join('\n')
  const carClassLine = `\uD83C\uDFCE\uFE0F **Car Class:** ${data.carClassName}`
  const raceTimeLine = `\uD83D\uDD52 **Race Time:** <t:${unixTimestamp}:F>`

  const viewEventButton = buildViewEventButton(data.eventUrl)
  const viewThreadButton = {
    type: 2,
    style: 5,
    label: 'View Thread',
    url: discussionUrl,
  }

  const headerComponent = data.userAvatarUrl
    ? {
        type: 9,
        components: [
          {
            type: 10,
            content: headerSummary,
          },
        ],
        accessory: {
          type: 11,
          media: {
            url: data.userAvatarUrl,
          },
        },
      }
    : {
        type: 10,
        content: headerSummary,
      }

  if (data.userAvatarUrl) {
    return [
      {
        type: 17,
        components: [
          headerComponent,
          {
            type: 9,
            components: [{ type: 10, content: carClassLine }],
            accessory: viewEventButton,
          },
          {
            type: 9,
            components: [{ type: 10, content: raceTimeLine }],
            accessory: viewThreadButton,
          },
          {
            type: 10,
            content: rosterSummary,
          },
        ],
      },
    ]
  }

  return [
    {
      type: 17,
      components: [
        headerComponent,
        {
          type: 10,
          content: [carClassLine, raceTimeLine].join('\n'),
        },
        {
          type: 10,
          content: rosterSummary,
        },
        {
          type: 1,
          components: [viewEventButton, viewThreadButton],
        },
      ],
    },
  ]
}

/**
 * Builds a Discord embed for roster changes notifications.
 */
export function buildRosterChangesEmbed(
  rosterChanges: RosterChange[],
  appTitle: string,
  adminName: string | undefined,
  raceStartTime: Date
): {
  title: string
  description: string
  color: number
  fields: Array<{ name: string; value: string; inline: boolean }>
  timestamp: string
  footer: { text: string }
} {
  // Group changes by type for better organization
  const added = rosterChanges.filter((c) => c.type === 'added')
  const dropped = rosterChanges.filter((c) => c.type === 'dropped')
  const moved = rosterChanges.filter((c) => c.type === 'moved')
  const unassigned = rosterChanges.filter((c) => c.type === 'unassigned')
  const teamClassChanged = rosterChanges.filter((c) => c.type === 'teamClassChanged')

  const fields: Array<{ name: string; value: string; inline: boolean }> = []

  const unix = Math.floor(raceStartTime.getTime() / 1000)
  fields.push({
    name: '🕐 Timeslot',
    value: `<t:${unix}:F>`,
    inline: false,
  })

  if (added.length > 0) {
    fields.push({
      name: '✅ Added',
      value: added.map((c) => `**${c.driverName}** → ${c.teamName}`).join('\n'),
      inline: false,
    })
  }

  if (moved.length > 0) {
    fields.push({
      name: '🔄 Moved',
      value: moved.map((c) => `**${c.driverName}**: ${c.fromTeam} → ${c.toTeam}`).join('\n'),
      inline: false,
    })
  }

  if (teamClassChanged.length > 0) {
    fields.push({
      name: '🏎️ Car Class Changed',
      value: teamClassChanged
        .map((c) => {
          const driversList = c.drivers.map((d) => `• ${d}`).join('\n')
          return `**${c.teamName}**: ${c.fromClass} → ${c.toClass}\n${driversList}`
        })
        .join('\n\n'),
      inline: false,
    })
  }

  if (unassigned.length > 0) {
    fields.push({
      name: '⬇️ Unassigned from Team',
      value: unassigned.map((c) => `**${c.driverName}** (from ${c.fromTeam})`).join('\n'),
      inline: false,
    })
  }

  if (dropped.length > 0) {
    fields.push({
      name: '🚫 Dropped from Race',
      value: dropped
        .map((c) => {
          const details: string[] = []
          const carClassName = c.carClassName?.trim()
          if (carClassName && carClassName !== 'Unknown') {
            details.push(carClassName)
          }
          if (c.fromTeam && c.fromTeam !== 'Unassigned') {
            details.push(`was on ${c.fromTeam}`)
          }
          const detailsNote = details.length > 0 ? ` (${details.join(', ')})` : ''
          const stillNote =
            c.stillRegisteredCount > 0
              ? ` — *still registered in ${c.stillRegisteredCount} other timeslot${c.stillRegisteredCount === 1 ? '' : 's'}*`
              : ''
          return `**${c.driverName}**${detailsNote}${stillNote}`
        })
        .join('\n'),
      inline: false,
    })
  }

  const changeCount = `${rosterChanges.length} change${rosterChanges.length === 1 ? '' : 's'}`
  const description = adminName
    ? `${changeCount} made by **${adminName}**`
    : `${changeCount} to the roster`

  return {
    title: '📋 Roster Changes',
    description,
    color: 0xffa500, // Orange
    fields,
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }
}

/** Build a "View Event" link button component for Discord action rows. */
export function buildViewEventButton(url: string) {
  return { type: 2 as const, style: 5 as const, label: 'View Event', url }
}

/** Build a "View Main Event Thread" link button component for Discord action rows. */
export function buildMainEventThreadButton(url: string) {
  return { type: 2, style: 5, label: 'View Main Event Thread', url }
}

/** Build an "Open iRacePlan" link button component for Discord team thread action rows. */
export function buildIRacePlanButton(url: string) {
  return { type: 2, style: 5, label: 'Open iRacePlan', url }
}

/**
 * Parse a failed Discord API response body.
 * Returns parsed JSON if the body is valid JSON, otherwise returns `{ raw: text }`.
 */
export async function parseDiscordErrorBody(response: Response): Promise<Record<string, unknown>> {
  const errorText = await response.text()
  try {
    return JSON.parse(errorText) as Record<string, unknown>
  } catch {
    return { raw: errorText }
  }
}

export function buildOnboardingEmbed(data: OnboardingNotificationData, appTitle: string) {
  const embed: {
    title: string
    description: string
    color: number
    fields: Array<{ name: string; value: string; inline: boolean }>
    url: string
    timestamp: string
    footer: { text: string }
    thumbnail?: { url: string }
  } = {
    title: '👋 New User Onboarded',
    description: data.discordUser
      ? `<@${data.discordUser.id}> has completed the onboarding process.`
      : `**${data.userName}** has completed the onboarding process.`,
    color: 0x00ff00, // Green
    fields: [
      {
        name: '🆔 iRacing ID',
        value: data.iracingCustomerId,
        inline: true,
      },
    ],
    url: data.profileUrl,
    timestamp: new Date().toISOString(),
    footer: {
      text: appTitle,
    },
  }

  if (data.iracingName) {
    embed.fields.push({
      name: '🏎️ iRacing Name',
      value: data.iracingName,
      inline: true,
    })
  }

  if (data.missingRequiredTeams && data.missingRequiredTeams.length > 0) {
    const teamList = data.missingRequiredTeams.map((team) => `**${team}**`).join(', ')
    embed.fields.push({
      name: '⚠️ iRacing Team Invites Needed',
      value: clampDiscordText(
        `Admins: please send this driver an iRacing team invite for ${teamList} using their iRacing ID above.`,
        DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH
      ),
      inline: false,
    })
  }

  if (data.userAvatarUrl) {
    embed.thumbnail = {
      url: data.userAvatarUrl,
    }
  }

  return embed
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

const MAX_NEW_EVENT_DIGEST_CHUNK_LENGTH = 3800
const MAX_SERIES_HEADER_NAME_LENGTH = 120
const MAX_SERIES_HEADER_CLASSES_LENGTH = 240
const MAX_SERIES_EVENT_TRACK_LENGTH = 160
const DISCORD_MAX_EMBED_TITLE_LENGTH = 256
const DISCORD_MAX_EMBED_DESCRIPTION_LENGTH = 4096
const DISCORD_MAX_EMBED_FIELD_NAME_LENGTH = 256
const DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH = 1024
const DISCORD_MAX_EMBED_FOOTER_LENGTH = 2048
const DISCORD_MAX_EMBED_TOTAL_LENGTH = 6000

export interface DiscordEmbedLike {
  title?: string
  description?: string
  footer?: { text?: string }
  author?: { name?: string }
  fields?: Array<{ name?: string; value?: string }>
}

/**
 * Computes Discord's counted character length for a single embed
 * (title, description, footer text, author name, and field names/values).
 */
export function getDiscordEmbedCharCount(embed: DiscordEmbedLike): number {
  let total = 0
  if (embed.title) total += embed.title.length
  if (embed.description) total += embed.description.length
  if (embed.footer?.text) total += embed.footer.text.length
  if (embed.author?.name) total += embed.author.name.length
  if (embed.fields) {
    for (const field of embed.fields) {
      if (field.name) total += field.name.length
      if (field.value) total += field.value.length
    }
  }
  return total
}

function clampDiscordText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  if (maxLength <= 3) return text.slice(0, Math.max(0, maxLength))
  return `${text.slice(0, maxLength - 3)}...`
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

function formatEventDuration(minutes: number): string {
  const rounded = Math.round(minutes)
  const hours = Math.floor(rounded / 60)
  const mins = rounded % 60
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`
  if (hours > 0) return `${hours}h`
  return `${mins}m`
}

function formatOptionalEventDuration(durationMins?: number | null): string | null {
  if (typeof durationMins !== 'number' || !Number.isFinite(durationMins)) {
    return null
  }
  const rounded = Math.round(durationMins)
  if (rounded <= 0) {
    return null
  }
  return formatEventDuration(rounded)
}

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
 * Returns true only for valid `https://` or `http://` URLs.
 * Used to guard Discord embed URLs and link button targets against invalid or dangerous schemes.
 */
export function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed || hasControlOrWhitespace(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export interface RaceResultNotificationDriver {
  custId: number
  displayName: string
  plannerName?: string | null
  lapsComplete?: number
  incidents?: number
}

export interface RaceResultNotificationData {
  eventName: string
  trackName: string
  trackConfig?: string | null
  carClassName: string
  teamName: string
  subsessionId: number
  startTime: Date
  raceDurationMins?: number | null
  finishPosition: number
  finishPositionInClass: number
  carsInClass: number
  carsOverall: number
  strengthOfField: number
  lapsComplete: number
  incidents: number
  isFinished: boolean
  isDisqualified: boolean
  reasonOut?: string | null
  drivers: RaceResultNotificationDriver[]
  eventUrl?: string | null
  trophyRoomUrl?: string | null
}

const PODIUM_MEDAL_EMOJI: Record<TrophyTier, string> = {
  GOLD: '🥇',
  SILVER: '🥈',
  BRONZE: '🥉',
}

const PODIUM_EMBED_COLORS: Record<TrophyTier, number> = {
  GOLD: 0xf59e0b,
  SILVER: 0x94a3b8,
  BRONZE: 0xd97706,
}

function formatRaceResultDriversField(drivers: readonly RaceResultNotificationDriver[]): string {
  if (drivers.length === 0) {
    return '_No drivers recorded_'
  }

  const resolved = drivers
    .map((driver) => {
      const plannerName = driver.plannerName?.trim()
      const iracingName = driver.displayName.trim()
      return {
        custId: driver.custId,
        name: plannerName || iracingName || `Driver #${driver.custId}`,
      }
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.custId - b.custId
    )

  const lines: string[] = []
  let currentLength = 0
  const maxContentBudget = DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH - 32 // reserve room for overflow line

  for (let i = 0; i < resolved.length; i += 1) {
    const entryLine = clampDiscordText(`• ${resolved[i].name}`, 200)
    const addedLength = lines.length > 0 ? entryLine.length + 1 : entryLine.length
    if (lines.length > 0 && currentLength + addedLength > maxContentBudget) {
      const remaining = resolved.length - i
      lines.push(`• ...and ${remaining} more`)
      break
    }
    lines.push(entryLine)
    currentLength += addedLength
  }

  return clampDiscordText(lines.join('\n'), DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH)
}

/**
 * Builds a celebratory post-race result Discord embed for the main notifications channel.
 * Celebrates Podium Trophies and clean-driving Dentistry Awards using `lib/trophy-utils.ts`
 * and handles regular finishes, DNF, and DQ cleanly while respecting Discord embed character limits.
 */
export function buildRaceResultEmbed(
  data: RaceResultNotificationData,
  appTitle: string
): {
  title: string
  url?: string
  description: string
  color: number
  fields: Array<{ name: string; value: string; inline: boolean }>
  footer: { text: string }
  timestamp: string
} {
  const podiumTier = getPodiumTier(data)
  const dentistryAward = getDentistryAward({
    ...data,
    raceDurationMins: data.raceDurationMins ?? null,
  })

  const titlePrefix = podiumTier ? PODIUM_MEDAL_EMOJI[podiumTier] : dentistryAward ? '🦷✨' : '🏁'
  const title = clampDiscordText(
    `${titlePrefix} ${data.teamName} — ${data.eventName}`,
    DISCORD_MAX_EMBED_TITLE_LENGTH
  )

  let color = 0x3b82f6 // Blue for completed regular finishes
  if (podiumTier) {
    color = PODIUM_EMBED_COLORS[podiumTier]
  } else if (dentistryAward) {
    color = 0x10b981 // Emerald for clean-driving Dentistry Awards
  } else if (data.isDisqualified || !data.isFinished) {
    color = 0x64748b // Slate for DNF / DQ
  }

  const trimmedConfig = data.trackConfig?.trim()
  const trackLabel = trimmedConfig ? `${data.trackName} (${trimmedConfig})` : data.trackName

  const descriptionLines: string[] = [
    `🏟️ **Track:** ${trackLabel}`,
    `🏎️ **Class:** ${data.carClassName} • **Split SOF:** ${data.strengthOfField.toLocaleString('en-US')}`,
  ]

  if (typeof data.raceDurationMins === 'number' && data.raceDurationMins > 0) {
    const durationLabel = formatTrophyDuration(data.raceDurationMins)
    if (durationLabel) {
      descriptionLines.push(`⏱️ **Duration:** ${durationLabel}`)
    }
  }

  if (data.isDisqualified) {
    const reason = data.reasonOut?.trim()
    descriptionLines.push(`⚠️ **Status:** Disqualified${reason ? ` (${reason})` : ''}`)
  } else if (!data.isFinished) {
    const reason = data.reasonOut?.trim()
    descriptionLines.push(`⚠️ **Status:** DNF${reason ? ` (${reason})` : ''}`)
  }

  if (podiumTier || dentistryAward) {
    descriptionLines.push('')
    if (podiumTier) {
      descriptionLines.push(
        `${PODIUM_MEDAL_EMOJI[podiumTier]} **Podium Trophy:** ${formatPodiumBadge(
          data.finishPositionInClass,
          data.carsInClass,
          data.carClassName
        )}`
      )
    }
    if (dentistryAward && typeof data.raceDurationMins === 'number') {
      descriptionLines.push(
        `🦷✨ **Dentistry Award:** ${formatDentistryBadge(dentistryAward)} (${formatDentistrySummary(
          data.incidents,
          data.raceDurationMins
        )})`
      )
    }
  }

  const classFinishValue = formatPodiumBadge(
    data.finishPositionInClass,
    data.carsInClass,
    data.carClassName
  )
  const overallFinishValue =
    data.carsOverall > 0
      ? `${formatOrdinal(data.finishPosition)} of ${data.carsOverall}`
      : formatOrdinal(data.finishPosition)

  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    {
      name: clampDiscordText('🏁 Class Finish', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(classFinishValue, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('📊 Overall', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(overallFinishValue, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('📈 Split SOF', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(
        data.strengthOfField.toLocaleString('en-US'),
        DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH
      ),
      inline: true,
    },
    {
      name: clampDiscordText('🔄 Laps', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(String(data.lapsComplete), DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('⚠️ Incidents', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: clampDiscordText(`${data.incidents}x`, DISCORD_MAX_EMBED_FIELD_VALUE_LENGTH),
      inline: true,
    },
    {
      name: clampDiscordText('👥 Drivers', DISCORD_MAX_EMBED_FIELD_NAME_LENGTH),
      value: formatRaceResultDriversField(data.drivers),
      inline: false,
    },
  ]

  const iracingResultUrl = getIracingResultUrl(data.subsessionId)
  const embedUrl = isSafeHttpUrl(data.eventUrl)
    ? data.eventUrl.trim()
    : isSafeHttpUrl(iracingResultUrl)
      ? iracingResultUrl
      : undefined

  return {
    title,
    ...(embedUrl ? { url: embedUrl } : {}),
    description: clampDiscordText(
      descriptionLines.join('\n'),
      Math.min(DISCORD_MAX_EMBED_DESCRIPTION_LENGTH, 2000)
    ),
    color,
    fields,
    footer: { text: clampDiscordText(appTitle, DISCORD_MAX_EMBED_FOOTER_LENGTH) },
    timestamp: new Date().toISOString(),
  }
}

/**
 * Builds action-row link buttons for a post-race result Discord notification.
 * Validates all target URLs with `isSafeHttpUrl` before emitting components.
 * Emits a View Trophy Room link button when the result earned a Podium Trophy or Dentistry Award.
 */
export function buildRaceResultButtons(
  data: RaceResultNotificationData
): DiscordMessageComponent[] | undefined {
  const buttons: Array<{ type: 2; style: 5; label: string; url: string }> = []

  const iracingResultUrl = getIracingResultUrl(data.subsessionId)
  if (isSafeHttpUrl(iracingResultUrl)) {
    buttons.push({
      type: 2,
      style: 5,
      label: 'iRacing Result',
      url: iracingResultUrl,
    })
  }

  if (isSafeHttpUrl(data.eventUrl)) {
    buttons.push(buildViewEventButton(data.eventUrl.trim()))
  }

  const hasAward = Boolean(
    getPodiumTier(data) ||
    getDentistryAward({
      ...data,
      raceDurationMins: data.raceDurationMins ?? null,
    })
  )
  if (hasAward && isSafeHttpUrl(data.trophyRoomUrl)) {
    buttons.push({
      type: 2,
      style: 5,
      label: 'View Trophy Room',
      url: data.trophyRoomUrl.trim(),
    })
  }

  if (buttons.length === 0) {
    return undefined
  }

  return [{ type: 1, components: buttons }]
}

const DISCORD_PATH_SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/

/**
 * Validates that a Discord thread/message ID contains only path-safe characters
 * (blocking `/`, `..`, `?`, `#`, and whitespace while allowing synthetic IDs in tests).
 */
export function isSafeDiscordId(value: unknown): value is string {
  return typeof value === 'string' && DISCORD_PATH_SAFE_ID_PATTERN.test(value)
}

const SAFE_DISCORD_ERROR_MESSAGES = new Set([
  'Discord is not configured',
  'Discord bot is not configured',
  'Thread not found or deleted in Discord',
  'Thread or starter message not found in Discord',
  'Missing Discord permissions',
  'Discord authentication failed',
  'Discord rate limit exceeded',
  'Discord service temporarily unavailable',
  'Discord request timed out',
  'No linked event thread found',
  'No linked team thread ID',
  'Invalid Discord thread ID',
  'A Discord thread refresh is already in progress for this event.',
])

/**
 * Maps Discord API HTTP status codes and runtime errors to concise, user-safe
 * messages without exposing raw API responses, tokens, or stack traces.
 */
export function formatSafeDiscordErrorMessage(error: unknown, status?: number): string {
  if (typeof status === 'number') {
    if (status === 404) return 'Thread or starter message not found in Discord'
    if (status === 403) return 'Missing Discord permissions'
    if (status === 401) return 'Discord authentication failed'
    if (status === 429) return 'Discord rate limit exceeded'
    if (status >= 500 && status <= 599) return 'Discord service temporarily unavailable'
    return `Discord API error (${status})`
  }

  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return 'Discord request timed out'
    }
    const msg = error.message
    if (SAFE_DISCORD_ERROR_MESSAGES.has(msg) || /^Discord API error \(\d{3}\)$/.test(msg)) {
      return msg
    }
    const statusMatch = msg.match(/:\s*(\d{3})\b/)
    if (statusMatch) {
      return formatSafeDiscordErrorMessage(undefined, Number(statusMatch[1]))
    }
    if (/\b404\b/i.test(msg)) return 'Thread or starter message not found in Discord'
    if (/\b403\b/i.test(msg)) return 'Missing Discord permissions'
    if (/\b401\b/i.test(msg)) return 'Discord authentication failed'
    if (/\b429\b/i.test(msg)) return 'Discord rate limit exceeded'
    if (/\b5\d\d\b/.test(msg)) return 'Discord service temporarily unavailable'
    if (/timeout|timed out/i.test(msg)) return 'Discord request timed out'
  }

  return 'Failed to update Discord thread'
}

export type StrategyLinkChangeAction = 'added' | 'updated' | 'cleared'
export type StrategyLinkChangeSource = 'admin' | 'auto_sync'

export interface StrategyLinkThreadNotificationData {
  action: StrategyLinkChangeAction
  url?: string | null
  source: StrategyLinkChangeSource
  teamName?: string | null
  actorName?: string | null
}

export interface StrategyLinkThreadNotificationPayload {
  content: string
  flags: 4096
  allowed_mentions: { parse: [] }
}

/**
 * Determines whether a strategy link transition represents an addition, update,
 * removal, or no-op (unchanged). Normalizes whitespace before comparing.
 */
export function resolveStrategyLinkChangeAction(
  previousUrl: string | null | undefined,
  nextUrl: string | null | undefined
): StrategyLinkChangeAction | null {
  const prev = typeof previousUrl === 'string' && previousUrl.trim() ? previousUrl.trim() : null
  const next = typeof nextUrl === 'string' && nextUrl.trim() ? nextUrl.trim() : null

  if (prev === next) return null
  if (!prev && next) return 'added'
  if (prev && !next) return 'cleared'
  return 'updated'
}

function sanitizeDiscordPlainLabel(value?: string | null): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  return trimmed
    .replace(/@everyone/gi, 'everyone')
    .replace(/@here/gi, 'here')
    .replace(/[\r\n]+/g, ' ')
}

/**
 * Builds a silent Discord team-thread notification message announcing that a
 * team's iRacePlan strategy link was added, updated, or cleared.
 *
 * Security & noise invariants:
 * - Always uses silent flag (`4096`) and `allowed_mentions: { parse: [] }`.
 * - Never includes `@everyone` or `@here` pings.
 * - Rejects invalid or non-iRacePlan URLs (`null` return) when adding/updating.
 */
export function buildStrategyLinkThreadNotification(
  data: StrategyLinkThreadNotificationData
): StrategyLinkThreadNotificationPayload | null {
  const safeActor = sanitizeDiscordPlainLabel(data.actorName)
  const safeTeam = sanitizeDiscordPlainLabel(data.teamName)
  const teamPrefix = safeTeam ? ` for **${safeTeam}**` : ''

  if (data.action === 'cleared') {
    const byLine = data.source === 'admin' && safeActor ? ` by **${safeActor}**` : ''
    return {
      content: `📋 **iRacePlan Strategy Link Cleared**\nThe strategy plan link${teamPrefix} was removed${byLine}.`,
      flags: 4096,
      allowed_mentions: { parse: [] },
    }
  }

  if (!isSafeIRacePlanUrl(data.url)) {
    return null
  }

  const safeMarkdownUrl = toSafeDiscordMarkdownUrl(data.url.trim())

  if (data.action === 'added') {
    if (data.source === 'auto_sync') {
      return {
        content: `📋 **iRacePlan Strategy Link Synced**\nAuto-synced strategy plan${teamPrefix}: [Open in iRacePlan](${safeMarkdownUrl})`,
        flags: 4096,
        allowed_mentions: { parse: [] },
      }
    }
    const byLine = safeActor ? ` by **${safeActor}**` : ''
    return {
      content: `📋 **iRacePlan Strategy Link Added**\nStrategy plan${teamPrefix} added${byLine}: [Open in iRacePlan](${safeMarkdownUrl})`,
      flags: 4096,
      allowed_mentions: { parse: [] },
    }
  }

  const byLine = data.source === 'admin' && safeActor ? ` by **${safeActor}**` : ''
  return {
    content: `📋 **iRacePlan Strategy Link Updated**\nStrategy plan${teamPrefix} updated${byLine}: [Open in iRacePlan](${safeMarkdownUrl})`,
    flags: 4096,
    allowed_mentions: { parse: [] },
  }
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

const MAX_SPOTLIGHT_TIMESLOTS = 10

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
