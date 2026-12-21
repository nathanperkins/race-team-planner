import { isSafeIRacePlanUrl, toSafeDiscordMarkdownUrl } from '../iraceplan-utils'
import { formatDiscordPitRules } from '../sporting-ruleset'
import {
  buildIRacePlanButton,
  buildMainEventThreadButton,
  buildViewEventButton,
  chunkLines,
  formatMonthDay,
  formatOptionalEventDuration,
  isSafeHttpUrl,
  normalizeSeriesName,
} from './links'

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
