import type {
  TrophyBorderStyle,
  TrophyIconStyle,
  TrophyPlaquesSpecialsLayout,
} from '@/lib/trophy-room-filters'
import type { TrophyDisplayItem } from '@/lib/trophy-utils'

export interface TrophyRoomViewProps {
  items: readonly TrophyDisplayItem[]
  timeZone: string
  viewerCustomerId: number | null
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  specialsLayout?: TrophyPlaquesSpecialsLayout
  onInspect: (item: TrophyDisplayItem) => void
}
