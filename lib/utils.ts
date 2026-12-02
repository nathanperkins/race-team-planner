import { features } from './config'

export enum LicenseLevel {
  ROOKIE = 1,
  D = 2,
  C = 3,
  B = 4,
  A = 5,
  PRO = 6,
  PWC = 7,
}

const LICENSE_NAMES: Record<LicenseLevel, string> = {
  [LicenseLevel.ROOKIE]: 'Rookie',
  [LicenseLevel.D]: 'Class D',
  [LicenseLevel.C]: 'Class C',
  [LicenseLevel.B]: 'Class B',
  [LicenseLevel.A]: 'Class A',
  [LicenseLevel.PRO]: 'Pro',
  [LicenseLevel.PWC]: 'PWC',
}

export const OPEN_LICENSE_LABEL = 'Open to All'
export const OPEN_LICENSE_COLOR = '#14b8a6'

export interface LicenseBadgeInfo {
  license: string
  label: string
  color: string
  isOpenToAll: boolean
}

export function getLicenseForGroup(licenseGroup?: number | null): string {
  if (licenseGroup && LICENSE_NAMES[licenseGroup as LicenseLevel]) {
    return LICENSE_NAMES[licenseGroup as LicenseLevel]
  }

  return 'N/A'
}

export function getLicenseColor(name: string): string {
  switch (name) {
    case LICENSE_NAMES[LicenseLevel.A]:
      return '#3b82f6'
    case LICENSE_NAMES[LicenseLevel.B]:
      return '#22c55e'
    case LICENSE_NAMES[LicenseLevel.C]:
      return '#facc15'
    case LICENSE_NAMES[LicenseLevel.D]:
      return '#fb923c'
    case OPEN_LICENSE_LABEL:
      return OPEN_LICENSE_COLOR
    case 'N/A':
      return '#94a3b8'
    default:
      return '#ef4444'
  }
}

export function getLicenseBadgeInfo(licenseGroup?: number | null): LicenseBadgeInfo {
  const license = getLicenseForGroup(licenseGroup)
  const isOpenToAll = licenseGroup === null || licenseGroup === undefined
  if (isOpenToAll) {
    return {
      license,
      label: OPEN_LICENSE_LABEL,
      color: OPEN_LICENSE_COLOR,
      isOpenToAll: true,
    }
  }
  return {
    license,
    label: license,
    color: getLicenseColor(license),
    isOpenToAll: false,
  }
}

export function getLicenseLevelFromName(name?: string | null): LicenseLevel | null {
  if (!name) return null
  const normalized = name.trim().toLowerCase()
  if (normalized === 'r' || normalized === 'rookie' || normalized === 'class r') {
    return LicenseLevel.ROOKIE
  }
  if (normalized === 'd' || normalized === 'class d') return LicenseLevel.D
  if (normalized === 'c' || normalized === 'class c') return LicenseLevel.C
  if (normalized === 'b' || normalized === 'class b') return LicenseLevel.B
  if (normalized === 'a' || normalized === 'class a') return LicenseLevel.A
  if (normalized === 'pro') return LicenseLevel.PRO
  if (normalized === 'pwc') return LicenseLevel.PWC
  return null
}

export function isMockUser(user?: { email?: string | null; name?: string | null } | null): boolean {
  if (!features.mockAuth || !user) return false
  const email = user.email?.toLowerCase() || ''
  const name = user.name?.toLowerCase() || ''
  return email.endsWith('@example.com') || name.startsWith('mock ')
}

export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h > 0 && m > 0) return `${h}h${m}m`
  if (h > 0) return `${h}h`
  return `${m}m`
}

export function getRaceDurationMinutes(startTime: Date, endTime: Date): number {
  const diffMs = endTime.getTime() - startTime.getTime()
  return Math.round(diffMs / 60000)
}

export function getAutoMaxDriversPerTeam(durationMinutes: number): number | null {
  switch (durationMinutes) {
    case 120:
      return 2
    case 160:
      return 3
    case 180:
      return 3
    case 360:
      return 4
    case 720:
      return 5
    case 1440:
      return 7
    default:
      return null
  }
}

export function getSeriesNameOnly(eventName: string): string {
  // Extract series name by removing year, season, and week info
  // Patterns to remove: "- 2025", "- 2026", "- 2027", etc., "Season 1", "Week 1", etc.
  return eventName
    .replace(/\s*-\s*20\d{2}\b.*$/i, '') // Remove year and everything after it
    .trim()
}

export function isLicenseEligible(userLicenseLevel: LicenseLevel | null, license: string): boolean {
  const requiredLicenseLevel = getLicenseLevelFromName(license)
  return requiredLicenseLevel === null
    ? true
    : userLicenseLevel !== null && userLicenseLevel >= requiredLicenseLevel
}
