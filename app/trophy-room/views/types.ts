import type { TrophyDisplayItem } from '@/lib/trophy-utils'

export interface TrophyRoomViewProps {
  items: readonly TrophyDisplayItem[]
  timeZone: string
  viewerCustomerId: number | null
  paired: boolean
  density?: 'showcase' | 'compact'
  onInspect: (item: TrophyDisplayItem) => void
}
