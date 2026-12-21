'use client'

import { Database, RotateCcw, Sparkles, Wrench } from 'lucide-react'
import type { RefObject } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  TROPHY_BORDER_STYLE_OPTIONS,
  TROPHY_CLUBHOUSE_CURATION_OPTIONS,
  TROPHY_CLUBHOUSE_DUAL_OPTIONS,
  TROPHY_CLUBHOUSE_JITTER_OPTIONS,
  TROPHY_CLUBHOUSE_LABELS_OPTIONS,
  TROPHY_CLUBHOUSE_PLAQUE_OPTIONS,
  TROPHY_CLUBHOUSE_SIZE_OPTIONS,
  TROPHY_ICON_STYLE_OPTIONS,
  TROPHY_PLAQUES_SPECIALS_OPTIONS,
  TROPHY_SURFACE_STYLE_OPTIONS,
  type TrophyBorderStyle,
  type TrophyClubhouseCuration,
  type TrophyClubhouseDualLayout,
  type TrophyClubhouseJitter,
  type TrophyClubhouseLabels,
  type TrophyClubhousePlaqueLayout,
  type TrophyClubhouseSizeMetric,
  type TrophyIconStyle,
  type TrophyPlaquesSpecialsLayout,
  type TrophyRoomViewMode,
  type TrophySurfaceStyle,
} from '@/lib/trophy-room-filters'
import {
  BORDER_STYLE_TOOLTIPS,
  CLUBHOUSE_CURATION_TOOLTIPS,
  CLUBHOUSE_DUAL_TOOLTIPS,
  CLUBHOUSE_JITTER_TOOLTIPS,
  CLUBHOUSE_LABELS_TOOLTIPS,
  CLUBHOUSE_PLAQUE_TOOLTIPS,
  CLUBHOUSE_SIZE_TOOLTIPS,
  ICON_STYLE_TOOLTIPS,
  SPECIALS_LAYOUT_TOOLTIPS,
  SURFACE_STYLE_TOOLTIPS,
  VIEW_TITLES,
} from '../trophy-room-options'
import { PREVIEW_MOCK_RACE_COUNT } from '../views/previewMockData'
import styles from '../trophy-room.module.css'

export interface TrophyViewOptionsDrawerProps {
  viewOptionsPanelId: string
  viewMode: TrophyRoomViewMode
  activeViewCustomizedCount: number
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
  effectiveUseSampleData: boolean
  liveResultsCount: number
  hasDisplayItems: boolean
  showClubhouseWorkshop: boolean
  clubhouseWorkshopDrawerId: string
  workshopButtonRef: RefObject<HTMLButtonElement | null>
  onDataSourceChange: (nextSample: boolean) => void
  onToggleClubhouseWorkshop: () => void
}

export default function TrophyViewOptionsDrawer({
  viewOptionsPanelId,
  viewMode,
  activeViewCustomizedCount,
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
  effectiveUseSampleData,
  liveResultsCount,
  hasDisplayItems,
  showClubhouseWorkshop,
  clubhouseWorkshopDrawerId,
  workshopButtonRef,
  onDataSourceChange,
  onToggleClubhouseWorkshop,
}: TrophyViewOptionsDrawerProps) {
  return (
    <div
      id={viewOptionsPanelId}
      className={styles.viewOptionsDrawer}
      role="region"
      aria-label={`${VIEW_TITLES[viewMode]} view options`}
    >
      <div className={styles.viewOptionsHeader}>
        <div className={styles.viewOptionsHeadingGroup}>
          <span className={styles.viewOptionsTitle}>{VIEW_TITLES[viewMode]} Options</span>
          <span className={styles.viewOptionsSavedHint}>Saved in this browser</span>
        </div>
        <Tooltip
          multiline
          position="bottom"
          content={`Reset ${VIEW_TITLES[viewMode]} options back to defaults without affecting other views.`}
        >
          <button
            type="button"
            className={styles.viewOptionsResetBtn}
            disabled={activeViewCustomizedCount === 0}
            onClick={onResetActiveViewOptions}
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>Reset to defaults</span>
          </button>
        </Tooltip>
      </div>

      <div className={styles.previewGroups}>
        {viewMode === 'clubhouse' ? (
          <>
            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Clubhouse trophy sizing metric"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Metric used to scale trophies from Little League shop cups up to monumental Crown Jewels."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Size</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_SIZE_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_SIZE_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhouseSizeMetric === option.value}
                      onClick={() => onClubhouseSizeMetricChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhouseSizeMetric === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Clubhouse dual-award layout"
            >
              <Tooltip
                multiline
                position="bottom"
                content="How races that win both a Podium finish and a Clean Driving Dentistry Award are arranged."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Pairs</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_DUAL_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_DUAL_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhouseDualLayout === option.value}
                      onClick={() => onClubhouseDualLayoutChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhouseDualLayout === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Clubhouse shelf curation mode"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Controls how many awards appear on the wall at once when your collection grows past 16."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Shelf</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_CURATION_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_CURATION_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhouseCuration === option.value}
                      onClick={() => onClubhouseCurationChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhouseCuration === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Clubhouse plaque placement layout"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Controls where Silver/Bronze series plaques hang relative to oak shelves (Special Events, Crown Jewels & Gold finishes are always physical trophies)."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Plaques</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_PLAQUE_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_PLAQUE_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhousePlaqueLayout === option.value}
                      onClick={() => onClubhousePlaqueLayoutChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhousePlaqueLayout === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Clubhouse placement jitter"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Controls how much random spacing, nail-height stagger, plank-depth shift, and hang tilt are applied so awards feel hand-placed instead of ruler-aligned."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Jitter</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_JITTER_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_JITTER_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhouseJitter === option.value}
                      onClick={() => onClubhouseJitterChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhouseJitter === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div className={styles.previewGroup} role="group" aria-label="Clubhouse wall labels">
              <Tooltip
                multiline
                position="bottom"
                content="Controls how many text labels and badges stay visible on the clubhouse wall versus appearing cleanly on hover."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Labels</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_CLUBHOUSE_LABELS_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={CLUBHOUSE_LABELS_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={clubhouseLabels === option.value}
                      onClick={() => onClubhouseLabelsChange(option.value)}
                      className={`${styles.previewButton} ${
                        clubhouseLabels === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className={styles.previewGroup} role="group" aria-label="Icon style">
              <Tooltip
                multiline
                position="bottom"
                content="Controls how ornate the trophy and dentistry emblems look across Gold, Silver, and Bronze."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Icons</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_ICON_STYLE_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={ICON_STYLE_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={iconStyle === option.value}
                      onClick={() => onIconStyleChange(option.value)}
                      className={`${styles.previewButton} ${
                        iconStyle === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Border and background style"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Controls the ornateness of plaque borders, corner trim, and tier framing."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Background</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_BORDER_STYLE_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={BORDER_STYLE_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={borderStyle === option.value}
                      onClick={() => onBorderStyleChange(option.value)}
                      className={`${styles.previewButton} ${
                        borderStyle === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            <div
              className={styles.previewGroup}
              role="group"
              aria-label="Surface and gradient style"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Adjusts the background surface finish (radial gradient glow, subtle sheen, flat dark, or carbon)."
              >
                <span className={styles.previewGroupLabel}>
                  <span>Surface</span>
                </span>
              </Tooltip>
              <div className={styles.previewButtonTrack}>
                {TROPHY_SURFACE_STYLE_OPTIONS.map((option) => (
                  <Tooltip
                    key={option.value}
                    multiline
                    position="bottom"
                    content={SURFACE_STYLE_TOOLTIPS[option.value]}
                  >
                    <button
                      type="button"
                      aria-pressed={surfaceStyle === option.value}
                      onClick={() => onSurfaceStyleChange(option.value)}
                      className={`${styles.previewButton} ${
                        surfaceStyle === option.value ? styles.previewButtonActive : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>{option.label}</span>
                    </button>
                  </Tooltip>
                ))}
              </div>
            </div>

            {viewMode === 'plaques' ? (
              <div className={styles.previewGroup} role="group" aria-label="Special events layout">
                <Tooltip
                  multiline
                  position="bottom"
                  content="Controls whether major endurance special events get spotlight hero banners or wider plaques."
                >
                  <span className={styles.previewGroupLabel}>
                    <span>Specials</span>
                  </span>
                </Tooltip>
                <div className={styles.previewButtonTrack}>
                  {TROPHY_PLAQUES_SPECIALS_OPTIONS.map((option) => (
                    <Tooltip
                      key={option.value}
                      multiline
                      position="bottom"
                      content={SPECIALS_LAYOUT_TOOLTIPS[option.value]}
                    >
                      <button
                        type="button"
                        aria-pressed={specialsLayout === option.value}
                        onClick={() => onSpecialsLayoutChange(option.value)}
                        className={`${styles.previewButton} ${
                          specialsLayout === option.value ? styles.previewButtonActive : ''
                        }`}
                      >
                        <span className={styles.previewLabel}>{option.label}</span>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              </div>
            ) : (
              <div
                className={styles.previewGroup}
                role="group"
                aria-label="Heritage Wall hero banner"
              >
                <Tooltip
                  multiline
                  position="bottom"
                  content="Toggles the featured top spotlight banner for the premier special event in Heritage Wall."
                >
                  <span className={styles.previewGroupLabel}>
                    <span>Hero</span>
                  </span>
                </Tooltip>
                <div className={styles.previewButtonTrack}>
                  <Tooltip
                    multiline
                    position="bottom"
                    content="Show the featured top special-event hero banner above the season list."
                  >
                    <button
                      type="button"
                      aria-pressed={specialsLayout === 'hero-wide' || specialsLayout === 'hero'}
                      onClick={() => onSpecialsLayoutChange('hero')}
                      className={`${styles.previewButton} ${
                        specialsLayout === 'hero-wide' || specialsLayout === 'hero'
                          ? styles.previewButtonActive
                          : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>On</span>
                    </button>
                  </Tooltip>
                  <Tooltip
                    multiline
                    position="bottom"
                    content="Hide the hero banner and show every event in the compact season list."
                  >
                    <button
                      type="button"
                      aria-pressed={specialsLayout === 'none' || specialsLayout === 'wide'}
                      onClick={() => onSpecialsLayoutChange('none')}
                      className={`${styles.previewButton} ${
                        specialsLayout === 'none' || specialsLayout === 'wide'
                          ? styles.previewButtonActive
                          : ''
                      }`}
                    >
                      <span className={styles.previewLabel}>Off</span>
                    </button>
                  </Tooltip>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {isAdmin && (
        <div className={styles.viewOptionsAdminRow}>
          <span className={styles.viewOptionsAdminLabel}>Admin Tools</span>
          <div className={styles.viewOptionsAdminControls}>
            <div
              className={styles.dataSourceGroup}
              role="group"
              aria-label="Trophy Room data source"
            >
              <Tooltip
                multiline
                position="bottom"
                content="Render your real synced iRacing race results from the database."
              >
                <button
                  type="button"
                  aria-pressed={!effectiveUseSampleData}
                  onClick={() => onDataSourceChange(false)}
                  className={`${styles.dataSourceButton} ${
                    !effectiveUseSampleData ? styles.dataSourceButtonLiveActive : ''
                  }`}
                >
                  <Database size={13} aria-hidden="true" />
                  <span>Live DB ({liveResultsCount})</span>
                </button>
              </Tooltip>
              <Tooltip
                multiline
                position="bottom"
                content="Preview layouts using 20 diverse sample races across all grid sizes and seasons — does not modify the database."
              >
                <button
                  type="button"
                  aria-pressed={effectiveUseSampleData}
                  onClick={() => onDataSourceChange(true)}
                  className={`${styles.dataSourceButton} ${
                    effectiveUseSampleData ? styles.dataSourceButtonSampleActive : ''
                  }`}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>Sample Data ({PREVIEW_MOCK_RACE_COUNT})</span>
                </button>
              </Tooltip>
            </div>

            {viewMode === 'clubhouse' && hasDisplayItems && (
              <Tooltip
                multiline
                position="bottom"
                content="Admin-only Trophy Workshop: inspect wall stats, event-size buckets, bespoke hardware styles, and dual-award pairs."
              >
                <button
                  ref={workshopButtonRef}
                  type="button"
                  aria-expanded={showClubhouseWorkshop}
                  aria-controls={showClubhouseWorkshop ? clubhouseWorkshopDrawerId : undefined}
                  onClick={onToggleClubhouseWorkshop}
                  className={`${styles.workshopToggleBtn} ${
                    showClubhouseWorkshop ? styles.workshopToggleBtnActive : ''
                  }`}
                >
                  <Wrench size={13} aria-hidden="true" />
                  <span>{showClubhouseWorkshop ? 'Hide Workshop' : 'Trophy Workshop'}</span>
                </button>
              </Tooltip>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
