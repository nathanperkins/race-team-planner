'use client'

import { useId, type KeyboardEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Eye, UserCheck } from 'lucide-react'
import Tooltip from '@/components/Tooltip'
import type { DriverHubIdentity, DriverHubKpiSummary, DriverHubTab } from '@/lib/driver-hub-utils'
import styles from './driver-hub.module.css'

const CATEGORY_LABELS: Record<string, string> = {
  sports_car: 'Sports Car',
  formula_car: 'Formula Car',
  road: 'Road',
  road_touring: 'Road',
  oval: 'Oval',
  oval_touring: 'Oval',
  dirt_oval: 'Dirt Oval',
  dirt_road: 'Dirt Road',
}

function formatLicenseCategory(raw: string): string {
  const key = raw.trim().toLowerCase()
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key]
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim()
}

export interface DriverHubHeaderProps {
  driver: DriverHubIdentity
  isOwnProfile: boolean
  kpis: DriverHubKpiSummary
  activeTab: DriverHubTab
  onTabChange: (tab: DriverHubTab) => void
  tabCounts: {
    overview: number
    scheduled: number
    completed: number
  }
}

const TAB_ITEMS: ReadonlyArray<{ id: DriverHubTab; label: string }> = [
  { id: 'overview', label: 'Upcoming & Recent' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'completed', label: 'Completed' },
]

export default function DriverHubHeader({
  driver,
  isOwnProfile,
  kpis,
  activeTab,
  onTabChange,
  tabCounts,
}: DriverHubHeaderProps) {
  const dentistryTooltipId = useId()

  const hofRankDisplay =
    kpis.hallOfFame.rank !== null
      ? kpis.hallOfFame.isTied
        ? `=#${kpis.hallOfFame.rank}`
        : `#${kpis.hallOfFame.rank}`
      : 'Unranked'

  const hofSubtext =
    kpis.hallOfFame.verifiedRaceCount > 0
      ? `${kpis.hallOfFame.verifiedRaceCount} verified ${
          kpis.hallOfFame.verifiedRaceCount === 1 ? 'race' : 'races'
        }`
      : '0 verified races · Join a team race to rank'

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TAB_ITEMS.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TAB_ITEMS.length) % TAB_ITEMS.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = TAB_ITEMS.length - 1
    }

    if (nextIndex !== null) {
      event.preventDefault()
      const nextTab = TAB_ITEMS[nextIndex].id
      onTabChange(nextTab)
      const nextButton = document.getElementById(`driver-hub-tab-${nextTab}`)
      nextButton?.focus()
    }
  }

  return (
    <header className={styles.heroCard} aria-label="Driver Hub overview">
      <div className={styles.heroAccentBar} aria-hidden="true" />

      <div className={styles.heroTop}>
        <div className={styles.identityBlock}>
          <div
            className={`${styles.heroAvatarWrap} ${!isOwnProfile ? styles.heroAvatarTeammate : ''}`}
          >
            {driver.image ? (
              <Image
                src={driver.image}
                alt={driver.displayName}
                width={54}
                height={54}
                className={styles.heroAvatarImg}
              />
            ) : (
              <span aria-hidden="true">{driver.initials}</span>
            )}
          </div>

          <div className={styles.identityText}>
            <div className={styles.heroNameRow}>
              <h1 className={styles.heroTitle}>
                {isOwnProfile ? 'Driver Hub' : `${driver.displayName}'s Driver Hub`}
              </h1>
              {isOwnProfile ? (
                <span className={styles.contextBadgeOwn}>
                  <UserCheck size={12} aria-hidden="true" />
                  My Hub
                </span>
              ) : (
                <span className={styles.contextBadgeReadOnly}>
                  <Eye size={12} aria-hidden="true" />
                  Read-Only Teammate View
                </span>
              )}
            </div>

            {isOwnProfile && <p className={styles.heroDriverName}>{driver.displayName}</p>}

            {driver.licenses.length > 0 && (
              <div className={styles.licenseRow} aria-label="Synced iRacing licenses">
                {driver.licenses.map((license) => (
                  <span
                    key={`${license.categoryId}-${license.category}`}
                    className={styles.licenseChip}
                  >
                    <span
                      className={styles.licenseDot}
                      style={{ backgroundColor: license.color }}
                      aria-hidden="true"
                    />
                    <span className={styles.licenseCategory}>
                      {formatLicenseCategory(license.category)}
                    </span>
                    <span className={styles.licenseStat}>{license.groupName}</span>
                    <span className={styles.licenseDivider} aria-hidden="true">
                      ·
                    </span>
                    <span>SR {license.safetyRating.toFixed(2)}</span>
                    <span className={styles.licenseDivider} aria-hidden="true">
                      ·
                    </span>
                    <span>{license.irating.toLocaleString('en-US')} iR</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className={styles.kpiGrid} aria-label="Driver career summary">
          <Link
            href={kpis.hallOfFame.href}
            className={styles.kpiCard}
            data-testid="kpi-hall-of-fame"
          >
            <div className={styles.kpiLabelRow}>
              <span className={styles.kpiLabel}>Hall of Fame</span>
              <span className={styles.kpiWindowTag}>1Y</span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>{hofRankDisplay}</span>
            </div>
            <span className={styles.kpiSub}>{hofSubtext}</span>
          </Link>

          <Link
            href={kpis.podiums.href}
            className={`${styles.kpiCard} ${styles.kpiCardAmber}`}
            data-testid="kpi-podiums"
          >
            <div className={styles.kpiLabelRow}>
              <span className={`${styles.kpiLabel} ${styles.kpiLabelAmber}`}>Podiums</span>
            </div>
            <div className={styles.kpiValueRow}>
              <span className={styles.kpiValue}>{kpis.podiums.total}</span>
              <span className={styles.kpiBreakdown}>({kpis.podiums.breakdownLabel})</span>
            </div>
            <span className={styles.kpiSub}>
              {kpis.podiums.doubleAwardCount} double{' '}
              {kpis.podiums.doubleAwardCount === 1 ? 'award' : 'awards'}
            </span>
          </Link>

          <div className={styles.kpiCardShell} data-testid="kpi-dentistry">
            <Link href={kpis.dentistry.href} className={styles.kpiCardStretchedLink}>
              <div className={styles.kpiLabelRow}>
                <span className={`${styles.kpiLabel} ${styles.kpiLabelEmerald}`}>Dentistry</span>
              </div>
              <div className={styles.kpiValueRow}>
                <span className={styles.kpiValue}>{kpis.dentistry.total}</span>
                <span className={styles.kpiBreakdown}>({kpis.dentistry.breakdownLabel})</span>
              </div>
              <span className={styles.kpiSub}>Clean driving awards</span>
            </Link>

            <div className={styles.kpiInfoCorner}>
              <Tooltip
                id={dentistryTooltipId}
                content={kpis.dentistry.tooltip}
                position="bottom"
                multiline
                className={styles.kpiTooltipWrap}
              >
                <span
                  role="img"
                  tabIndex={0}
                  className={styles.kpiInfoTrigger}
                  aria-label="About Dentistry Awards"
                  aria-describedby={dentistryTooltipId}
                >
                  ?
                </span>
              </Tooltip>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.heroTabsBar}>
        <div className={styles.tabList} role="tablist" aria-label="Driver Hub views">
          {TAB_ITEMS.map((tabItem, index) => {
            const isActive = activeTab === tabItem.id
            const count = tabCounts[tabItem.id]
            return (
              <button
                key={tabItem.id}
                id={`driver-hub-tab-${tabItem.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`driver-hub-panel-${tabItem.id}`}
                tabIndex={isActive ? 0 : -1}
                className={`${styles.tabBtn} ${isActive ? styles.tabBtnActive : ''}`}
                onClick={() => onTabChange(tabItem.id)}
                onKeyDown={(e) => handleTabKeyDown(e, index)}
              >
                <span>{tabItem.label}</span>
                <span className={styles.tabCount}>{count}</span>
              </button>
            )
          })}
        </div>
      </div>
    </header>
  )
}
