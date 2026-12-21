import type {
  TrophyBorderStyle,
  TrophyClubhouseCuration,
  TrophyClubhouseDualLayout,
  TrophyClubhouseJitter,
  TrophyClubhouseLabels,
  TrophyClubhousePlaqueLayout,
  TrophyClubhouseSizeMetric,
  TrophyIconStyle,
  TrophyPlaquesSpecialsLayout,
  TrophyRoomRawSearchParams,
  TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import type { TrophyRaceResultInput } from '@/lib/trophy-utils'

export interface SerializedTrophyRaceResult extends Omit<TrophyRaceResultInput, 'startTime'> {
  startTime: string
}

export interface TrophyRoomClientProps {
  results: readonly SerializedTrophyRaceResult[]
  viewerTimeZone: string
  viewerCustomerId?: number | null
  isAdmin?: boolean
  clubName?: string | null
  rawSearchParams: TrophyRoomRawSearchParams
  serverNowIso: string
  defaultUseSampleData?: boolean
}

export interface ClubhouseViewOptions {
  sizeMetric: TrophyClubhouseSizeMetric
  dualLayout: TrophyClubhouseDualLayout
  curation: TrophyClubhouseCuration
  plaqueLayout: TrophyClubhousePlaqueLayout
  jitter: TrophyClubhouseJitter
  labels: TrophyClubhouseLabels
}

export interface PlaquesViewOptions {
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
}

export interface WallViewOptions {
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
}

export interface StoredViewOptionsByView {
  clubhouse: ClubhouseViewOptions
  plaques: PlaquesViewOptions
  wall: WallViewOptions
}

export interface PartialViewOptionsByView {
  clubhouse?: Partial<ClubhouseViewOptions>
  plaques?: Partial<PlaquesViewOptions>
  wall?: Partial<WallViewOptions>
}
