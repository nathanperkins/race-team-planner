'use client'

import {
  Award,
  ChevronDown,
  HelpCircle,
  LayoutGrid,
  List,
  RotateCcw,
  Search,
  SlidersHorizontal,
  User,
  X,
} from 'lucide-react'
import type { RefObject } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  TROPHY_ROOM_VIEW_OPTIONS,
  TROPHY_TIER_OPTIONS,
  TROPHY_TYPE_OPTIONS,
  parseTrophyTierParam,
  type TrophyBorderStyle,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhouseJitter,
  type TrophyClubhouseLabels,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyIconStyle,
  type TrophyPlaquesSpecialsLayout,
  type TrophyRoomTierFilter,
  type TrophyRoomTypeFilter,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import { DENTISTRY_AWARD_EXPLANATION } from '@/lib/trophy-utils'
import { VIEW_OPTION_TOOLTIPS, VIEW_TITLES } from '../trophy-room-options'
import { PREVIEW_MOCK_RACE_COUNT } from '../views/previewMockData'
import TrophyViewOptionsDrawer from './TrophyViewOptionsDrawer'
import styles from '../trophy-room.module.css'

export interface TrophyFiltersToolbarProps {
  tierSelectId: string
  classSelectId: string
  classTooltipId: string
  dentistryFilterTooltipId: string
  doubleAwardsFilterTooltipId: string
  searchInputId: string
  viewOptionsPanelId: string
  clubhouseWorkshopDrawerId: string
  tourButtonRef: RefObject<HTMLButtonElement | null>
  workshopButtonRef: RefObject<HTMLButtonElement | null>
  mine: boolean
  typeFilter: TrophyRoomTypeFilter
  tierFilter: TrophyRoomTierFilter
  resolvedCarClass: string
  dropdownCarClasses: readonly string[]
  isCarClassDisabled: boolean
  carClassDisabledReason: string | null
  searchInput: string
  viewMode: TrophyRoomViewMode
  showViewOptions: boolean
  activeViewCustomizedCount: number
  tourOpen: boolean
  toolbarSummary: string
  hasActiveFilters: boolean
  effectiveUseSampleData: boolean
  onToggleMine: () => void
  onTypeSelect: (nextType: TrophyRoomTypeFilter) => void
  onTierChange: (nextTier: TrophyRoomTierFilter) => void
  onCarClassChange: (nextClass: string) => void
  onSearchChange: (nextValue: string) => void
  onSearchSubmit: () => void
  onClearSearch: () => void
  onViewChange: (nextView: TrophyRoomViewMode) => void
  onToggleViewOptions: () => void
  onReplayTour: () => void
  onResetFilters: () => void
  onResetActiveViewOptions: () => void
  clubhouseSizeMetric: TrophyClubhouseSizeMetric
  clubhouseDualLayout: TrophyClubhouseDualLayout
  clubhouseCuration: TrophyClubhouseCuration
  clubhousePlaqueLayout: TrophyClubhousePlaqueLayout
  clubhouseJitter: TrophyClubhouseJitter
  clubhouseLabels: TrophyClubhouseLabels
  onClubhouseSizeMetricChange: (nextMetric: TrophyClubhouseSizeMetric) => void
  onClubhouseDualLayoutChange: (nextDual: TrophyClubhouseDualLayout) => void
  onClubhouseCurationChange: (nextCuration: TrophyClubhouseCuration) => void
  onClubhousePlaqueLayoutChange: (nextPlaqueLayout: TrophyClubhousePlaqueLayout) => void
  onClubhouseJitterChange: (nextJitter: TrophyClubhouseJitter) => void
  onClubhouseLabelsChange: (nextLabels: TrophyClubhouseLabels) => void
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  surfaceStyle: TrophySurfaceStyle
  specialsLayout: TrophyPlaquesSpecialsLayout
  onIconStyleChange: (nextStyle: TrophyIconStyle) => void
  onBorderStyleChange: (nextStyle: TrophyBorderStyle) => void
  onSurfaceStyleChange: (nextStyle: TrophySurfaceStyle) => void
  onSpecialsLayoutChange: (nextLayout: TrophyPlaquesSpecialsLayout) => void
  isAdmin: boolean
  liveResultsCount: number
  hasDisplayItems: boolean
  showClubhouseWorkshop: boolean
  onDataSourceChange: (nextSample: boolean) => void
  onToggleClubhouseWorkshop: () => void
}

export default function TrophyFiltersToolbar({
  tierSelectId,
  classSelectId,
  classTooltipId,
  dentistryFilterTooltipId,
  doubleAwardsFilterTooltipId,
  searchInputId,
  viewOptionsPanelId,
  clubhouseWorkshopDrawerId,
  tourButtonRef,
  workshopButtonRef,
  mine,
  typeFilter,
  tierFilter,
  resolvedCarClass,
  dropdownCarClasses,
  isCarClassDisabled,
  carClassDisabledReason,
  searchInput,
  viewMode,
  showViewOptions,
  activeViewCustomizedCount,
  tourOpen,
  toolbarSummary,
  hasActiveFilters,
  effectiveUseSampleData,
  onToggleMine,
  onTypeSelect,
  onTierChange,
  onCarClassChange,
  onSearchChange,
  onSearchSubmit,
  onClearSearch,
  onViewChange,
  onToggleViewOptions,
  onReplayTour,
  onResetFilters,
  onResetActiveViewOptions,
  clubhouseSizeMetric,
  clubhouseDualLayout,
  clubhouseCuration,
  clubhousePlaqueLayout,
  clubhouseJitter,
  clubhouseLabels,
  onClubhouseSizeMetricChange,
  onClubhouseDualLayoutChange,
  onClubhouseCurationChange,
  onClubhousePlaqueLayoutChange,
  onClubhouseJitterChange,
  onClubhouseLabelsChange,
  iconStyle,
  borderStyle,
  surfaceStyle,
  specialsLayout,
  onIconStyleChange,
  onBorderStyleChange,
  onSurfaceStyleChange,
  onSpecialsLayoutChange,
  isAdmin,
  liveResultsCount,
  hasDisplayItems,
  showClubhouseWorkshop,
  onDataSourceChange,
  onToggleClubhouseWorkshop,
}: TrophyFiltersToolbarProps) {
  return (
    <section className={styles.filtersToolbar} aria-label="Trophy Room filters">
      <div className={styles.filtersControlsRow} data-tour-target="filters">
        <button
          type="button"
          aria-pressed={mine}
          onClick={onToggleMine}
          className={`${styles.myTrophiesButton} ${mine ? styles.myTrophiesButtonActive : ''}`}
        >
          <User size={14} aria-hidden="true" />
          <span>My Trophies</span>
        </button>

        <div className={styles.typeGroup} role="group" aria-label="Trophy type filter">
          {TROPHY_TYPE_OPTIONS.map((option) => {
            const tooltipConfig =
              option.value === 'dentistry'
                ? { id: dentistryFilterTooltipId, content: DENTISTRY_AWARD_EXPLANATION }
                : option.value === 'double'
                  ? {
                      id: doubleAwardsFilterTooltipId,
                      content:
                        'Races where the team earned both a Podium Trophy and a Dentistry Award in the same event.',
                    }
                  : null

            const button = (
              <button
                key={option.value}
                type="button"
                aria-pressed={typeFilter === option.value}
                aria-describedby={tooltipConfig?.id}
                onClick={() => onTypeSelect(option.value)}
                className={`${styles.typeButton} ${
                  typeFilter === option.value ? styles.typeButtonActive : ''
                }`}
              >
                {option.label}
              </button>
            )

            if (tooltipConfig) {
              return (
                <Tooltip
                  key={option.value}
                  id={tooltipConfig.id}
                  content={tooltipConfig.content}
                  position="bottom"
                  multiline
                  className={styles.typeTooltipWrap}
                >
                  {button}
                </Tooltip>
              )
            }

            return button
          })}
        </div>

        <div className={styles.selectField}>
          <label htmlFor={tierSelectId} className={styles.filterLabel}>
            Tier
          </label>
          <select
            id={tierSelectId}
            aria-label="Award Tier"
            className={styles.filterSelect}
            value={tierFilter}
            onChange={(e) => onTierChange(parseTrophyTierParam(e.target.value))}
          >
            {TROPHY_TIER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.selectField}>
          <label htmlFor={classSelectId} className={styles.filterLabel}>
            Class
          </label>
          <Tooltip
            id={classTooltipId}
            content={carClassDisabledReason ?? ''}
            disabled={!isCarClassDisabled}
            multiline
            className={styles.classTooltipWrap}
          >
            <select
              id={classSelectId}
              aria-label="Car Class"
              className={styles.filterSelect}
              value={resolvedCarClass}
              disabled={isCarClassDisabled}
              aria-describedby={isCarClassDisabled ? classTooltipId : undefined}
              onChange={(e) => onCarClassChange(e.target.value)}
            >
              <option value="">All Classes</option>
              {dropdownCarClasses.map((carClass) => (
                <option key={carClass} value={carClass}>
                  {carClass}
                </option>
              ))}
            </select>
          </Tooltip>
        </div>

        <div className={styles.searchField}>
          <label htmlFor={searchInputId} className={styles.srOnly}>
            Search by event or track
          </label>
          <Search size={14} className={styles.searchIcon} aria-hidden="true" />
          <input
            id={searchInputId}
            type="search"
            aria-label="Search by event or track"
            placeholder="Search event or track..."
            className={styles.searchInput}
            value={searchInput}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onSearchSubmit()
              }
            }}
          />
          {searchInput.length > 0 && (
            <button
              type="button"
              aria-label="Clear search"
              className={styles.clearSearchButton}
              onClick={onClearSearch}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className={styles.filtersViewRow} data-tour-target="views">
        <div className={styles.previewGroup} role="group" aria-label="Trophy Room view">
          <Tooltip
            multiline
            position="bottom"
            content="Switch between Trophy Room presentation layouts. Each view remembers its own display options in this browser."
          >
            <span className={styles.previewGroupLabel}>
              <LayoutGrid size={13} aria-hidden="true" />
              <span>View</span>
            </span>
          </Tooltip>
          <div className={styles.previewButtonTrack}>
            {TROPHY_ROOM_VIEW_OPTIONS.map((option) => (
              <Tooltip
                key={option.id}
                multiline
                position="bottom"
                content={VIEW_OPTION_TOOLTIPS[option.id]}
              >
                <button
                  type="button"
                  aria-pressed={viewMode === option.id}
                  onClick={() => onViewChange(option.id)}
                  className={`${styles.previewButton} ${
                    viewMode === option.id ? styles.previewButtonActive : ''
                  }`}
                >
                  {option.id === 'plaques' ? (
                    <LayoutGrid size={13} aria-hidden="true" />
                  ) : option.id === 'clubhouse' ? (
                    <Award size={13} aria-hidden="true" />
                  ) : (
                    <List size={13} aria-hidden="true" />
                  )}
                  <span className={styles.previewLabel}>{option.title}</span>
                </button>
              </Tooltip>
            ))}
          </div>
        </div>

        <div className={styles.filtersViewActions}>
          <Tooltip
            multiline
            position="bottom"
            content={`Show or hide customization options for ${VIEW_TITLES[viewMode]}. Selections are saved per view in this browser.`}
          >
            <button
              type="button"
              aria-expanded={showViewOptions}
              aria-controls={viewOptionsPanelId}
              onClick={onToggleViewOptions}
              className={`${styles.viewOptionsToggle} ${
                showViewOptions ? styles.viewOptionsToggleOpen : ''
              }`}
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
              <span>View Options</span>
              {activeViewCustomizedCount > 0 && (
                <span
                  className={styles.viewOptionsBadge}
                  aria-label={`${activeViewCustomizedCount} customized`}
                >
                  {activeViewCustomizedCount}
                </span>
              )}
              <ChevronDown
                size={13}
                aria-hidden="true"
                className={`${styles.viewOptionsChevron} ${
                  showViewOptions ? styles.viewOptionsChevronOpen : ''
                }`}
              />
            </button>
          </Tooltip>

          <Tooltip
            multiline
            position="bottom"
            content="Take a quick 4-step walkthrough of timeframes, filters, views, and award details."
          >
            <button
              ref={tourButtonRef}
              type="button"
              onClick={onReplayTour}
              aria-label="Start Trophy Room tour"
              aria-expanded={tourOpen}
              className={styles.tourReplayButton}
            >
              <HelpCircle size={13} aria-hidden="true" />
              <span>Tour</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {showViewOptions && (
        <TrophyViewOptionsDrawer
          viewOptionsPanelId={viewOptionsPanelId}
          viewMode={viewMode}
          activeViewCustomizedCount={activeViewCustomizedCount}
          onResetActiveViewOptions={onResetActiveViewOptions}
          clubhouseSizeMetric={clubhouseSizeMetric}
          clubhouseDualLayout={clubhouseDualLayout}
          clubhouseCuration={clubhouseCuration}
          clubhousePlaqueLayout={clubhousePlaqueLayout}
          clubhouseJitter={clubhouseJitter}
          clubhouseLabels={clubhouseLabels}
          onClubhouseSizeMetricChange={onClubhouseSizeMetricChange}
          onClubhouseDualLayoutChange={onClubhouseDualLayoutChange}
          onClubhouseCurationChange={onClubhouseCurationChange}
          onClubhousePlaqueLayoutChange={onClubhousePlaqueLayoutChange}
          onClubhouseJitterChange={onClubhouseJitterChange}
          onClubhouseLabelsChange={onClubhouseLabelsChange}
          iconStyle={iconStyle}
          borderStyle={borderStyle}
          surfaceStyle={surfaceStyle}
          specialsLayout={specialsLayout}
          onIconStyleChange={onIconStyleChange}
          onBorderStyleChange={onBorderStyleChange}
          onSurfaceStyleChange={onSurfaceStyleChange}
          onSpecialsLayoutChange={onSpecialsLayoutChange}
          isAdmin={isAdmin}
          effectiveUseSampleData={effectiveUseSampleData}
          liveResultsCount={liveResultsCount}
          hasDisplayItems={hasDisplayItems}
          showClubhouseWorkshop={showClubhouseWorkshop}
          clubhouseWorkshopDrawerId={clubhouseWorkshopDrawerId}
          workshopButtonRef={workshopButtonRef}
          onDataSourceChange={onDataSourceChange}
          onToggleClubhouseWorkshop={onToggleClubhouseWorkshop}
        />
      )}

      <div className={styles.filtersMetaRow}>
        <p className={styles.resultsSummary} aria-live="polite">
          {toolbarSummary}
        </p>

        {hasActiveFilters && (
          <button type="button" className={styles.resetFiltersButton} onClick={onResetFilters}>
            <RotateCcw size={13} aria-hidden="true" />
            <span>Reset filters</span>
          </button>
        )}
      </div>

      {effectiveUseSampleData && (
        <div className={styles.previewSampleNotice} role="status">
          <span className={styles.previewSamplePill}>Sample Preview</span>
          <span>
            Showing {PREVIEW_MOCK_RACE_COUNT} sample trophies for admin layout preview — live
            database untouched
          </span>
        </div>
      )}
    </section>
  )
}
