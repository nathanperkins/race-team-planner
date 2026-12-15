import { deduplicateCarClassNames } from '@/lib/car-class-utils'

export interface CalendarEventInput {
  uid: string
  title: string
  startTime: Date
  endTime: Date
  description: string
}

export interface CalendarDescriptionInput {
  eventName: string
  track: string
  trackConfig?: string | null
  startTime: Date
  endTime?: Date | null
  durationMins?: number | null
  tempValue?: number | null
  tempUnits?: number | null
  relHumidity?: number | null
  carClasses?: Array<{ name: string; shortName?: string | null; alias?: string | null }>
  appUrl: string
  discordUrl?: string | null
  timeZone?: string
}

function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

export function buildCalendarDescription(input: CalendarDescriptionInput): string {
  const lines: string[] = []

  const trackLine = input.trackConfig ? `${input.track} - ${input.trackConfig}` : input.track
  lines.push(input.eventName)
  lines.push(trackLine)
  lines.push('')

  const timeFormatOptions: Intl.DateTimeFormatOptions = {
    ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    weekday: 'short',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }
  lines.push(`Starts: ${input.startTime.toLocaleString('en-US', timeFormatOptions)}`)
  if (input.endTime) {
    lines.push(`Ends: ${input.endTime.toLocaleString('en-US', timeFormatOptions)}`)
  }

  const meta: string[] = []
  if (input.durationMins) meta.push(`Race Duration: ${formatDuration(input.durationMins)}`)
  if (input.tempValue != null) meta.push(`Temp: ${input.tempValue}°${input.tempUnits || 'F'}`)
  if (input.relHumidity != null) meta.push(`Humidity: ${input.relHumidity}%`)
  if (meta.length > 0) lines.push(meta.join(' | '))

  if (input.carClasses && input.carClasses.length > 0) {
    const names = deduplicateCarClassNames(input.carClasses).join(', ')
    if (names) {
      lines.push(`Classes: ${names}`)
    }
  }

  lines.push('')
  lines.push(`Event page: ${input.appUrl}`)
  if (input.discordUrl) lines.push(`Discord: ${input.discordUrl}`)

  return lines.join('\n')
}

/**
 * Rounds a date up to the next 15-minute boundary.
 * e.g. 1:54am -> 2:00am, 1:31am -> 1:45am, 2:00am -> 2:00am (already on boundary)
 */
export function ceilTo15Minutes(date: Date): Date {
  const ms = date.getTime()
  const interval = 15 * 60 * 1000
  return new Date(Math.ceil(ms / interval) * interval)
}

export function formatIcsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
}

export function foldLine(line: string): string {
  if (line.length <= 75) return line
  const parts: string[] = []
  parts.push(line.slice(0, 75))
  let i = 75
  while (i < line.length) {
    parts.push(' ' + line.slice(i, i + 74))
    i += 74
  }
  return parts.join('\r\n')
}

function escapeText(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

export function buildIcsString(event: CalendarEventInput): string {
  const now = formatIcsDate(new Date())
  const endTime = ceilTo15Minutes(event.endTime)
  const safeUid = event.uid.replace(/[\r\n]+/g, '')
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Race Team Planner//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    foldLine(`UID:${safeUid}@race-team-planner`),
    foldLine(`DTSTAMP:${now}`),
    foldLine(`DTSTART:${formatIcsDate(event.startTime)}`),
    foldLine(`DTEND:${formatIcsDate(endTime)}`),
    foldLine(`SUMMARY:${escapeText(event.title)}`),
    foldLine(`DESCRIPTION:${escapeText(event.description)}`),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
  return lines.join('\r\n')
}

export function buildGoogleCalendarUrl(event: CalendarEventInput): string {
  const dates = `${formatIcsDate(event.startTime)}/${formatIcsDate(ceilTo15Minutes(event.endTime))}`
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates,
    details: event.description,
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export function buildOutlookCalendarUrl(event: CalendarEventInput): string {
  const params = new URLSearchParams({
    subject: event.title,
    startdt: event.startTime.toISOString(),
    enddt: ceilTo15Minutes(event.endTime).toISOString(),
    body: event.description,
    path: '/calendar/action/compose',
    rru: 'addevent',
  })
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`
}

export function downloadIcs(event: CalendarEventInput, filename: string): void {
  const icsString = buildIcsString(event)
  const blob = new Blob([icsString], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
