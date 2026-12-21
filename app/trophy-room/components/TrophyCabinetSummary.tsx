'use client'

import type { TrophyRoomTierFilter, TrophyRoomTypeFilter } from '@/lib/trophy-room-filters'
import type { TeamTrophyTotals } from '@/lib/trophy-utils'
import styles from '../trophy-room.module.css'

export interface TrophyCabinetSummaryProps {
  totals: TeamTrophyTotals
  typeFilter: TrophyRoomTypeFilter
  tierFilter: TrophyRoomTierFilter
  onCabinetShortcut: (targetType: TrophyRoomTypeFilter, targetTier: TrophyRoomTierFilter) => void
}

export default function TrophyCabinetSummary({
  totals,
  typeFilter,
  tierFilter,
  onCabinetShortcut,
}: TrophyCabinetSummaryProps) {
  const stats = [
    {
      type: 'podium' as const,
      tier: 'gold' as const,
      count: totals.podiumGold,
      label: 'Gold Podiums',
      toneClass: styles.cabinetStatGold,
      activeClass: styles.cabinetStatGoldActive,
    },
    {
      type: 'podium' as const,
      tier: 'silver' as const,
      count: totals.podiumSilver,
      label: 'Silver Podiums',
      toneClass: styles.cabinetStatSilver,
      activeClass: styles.cabinetStatSilverActive,
    },
    {
      type: 'podium' as const,
      tier: 'bronze' as const,
      count: totals.podiumBronze,
      label: 'Bronze Podiums',
      toneClass: styles.cabinetStatBronze,
      activeClass: styles.cabinetStatBronzeActive,
    },
    {
      type: 'dentistry' as const,
      tier: 'gold' as const,
      count: totals.dentistryGold,
      label: 'Gold Dentistry',
      toneClass: styles.cabinetStatDentistryGold,
      activeClass: styles.cabinetStatDentistryGoldActive,
    },
    {
      type: 'dentistry' as const,
      tier: 'silver' as const,
      count: totals.dentistrySilver,
      label: 'Silver Dentistry',
      toneClass: styles.cabinetStatDentistrySilver,
      activeClass: styles.cabinetStatDentistrySilverActive,
    },
    {
      type: 'dentistry' as const,
      tier: 'bronze' as const,
      count: totals.dentistryBronze,
      label: 'Bronze Dentistry',
      toneClass: styles.cabinetStatDentistryBronze,
      activeClass: styles.cabinetStatDentistryBronzeActive,
    },
  ] as const

  return (
    <section className={styles.cabinetTotals} aria-label="Team cabinet summary">
      {stats.map((stat) => {
        const isActive = typeFilter === stat.type && tierFilter === stat.tier
        return (
          <button
            key={`${stat.type}-${stat.tier}`}
            type="button"
            aria-pressed={isActive}
            aria-label={`${stat.count} ${stat.label} — filter to ${stat.label}`}
            onClick={() => onCabinetShortcut(stat.type, stat.tier)}
            title={isActive ? `Clear ${stat.label} filter` : `Filter to ${stat.label}`}
            className={`${styles.cabinetStat} ${stat.toneClass} ${
              isActive ? stat.activeClass : ''
            }`}
          >
            <span className={styles.cabinetStatValue}>{stat.count}</span>
            <span className={styles.cabinetStatLabel}>{stat.label}</span>
          </button>
        )
      })}
    </section>
  )
}
