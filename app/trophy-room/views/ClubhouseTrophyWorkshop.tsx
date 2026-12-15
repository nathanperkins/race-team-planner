'use client'

import { Dices, Wrench } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import Tooltip from '@/components/Tooltip'
import type { TrophyClubhouseSizeMetric } from '@/lib/trophy-room-filters'
import type { TrophyTier } from '@/lib/trophy-utils'
import ClubhouseTrophyArtwork from './ClubhouseTrophyArtwork'
import {
  CLUBHOUSE_BUCKET_LEGENDS,
  CLUBHOUSE_WORKSHOP_STYLE_GROUPS,
  buildClubhouseWorkshopPreview,
  type ClubhousePatina,
  type ClubhouseWorkshopStyleChoice,
} from './clubhouseTrophyCatalog'
import styles from './ClubhouseTrophyWorkshop.module.css'

interface ClubhouseTrophyWorkshopProps {
  sizeMetric: TrophyClubhouseSizeMetric
  clubName?: string | null
}

interface MetricSliderSpec {
  min: number
  max: number
  step: number
  defaultValue: number
  unitLabel: string
  ticks: readonly [string, string, string, string]
  presets: ReadonlyArray<{ label: string; value: number }>
}

const SLIDER_SPECS: Record<TrophyClubhouseSizeMetric, MetricSliderSpec> = {
  'all-splits': {
    min: 10,
    max: 2400,
    step: 10,
    defaultValue: 1800,
    unitLabel: 'total cars',
    ticks: ['10 (Shop)', '120 (Club)', '500 (Major)', '2,400 (24h)'],
    presets: [
      { label: 'PEC 1-Split (14)', value: 14 },
      { label: 'GT Enduro (160)', value: 160 },
      { label: 'Glen 6h (650)', value: 650 },
      { label: 'Daytona 24h (2,200)', value: 2200 },
    ],
  },
  overall: {
    min: 6,
    max: 64,
    step: 1,
    defaultValue: 56,
    unitLabel: 'cars in split',
    ticks: ['6 (Small)', '25 (Medium)', '44 (Major)', '60+ (Massive)'],
    presets: [
      { label: 'PEC (12)', value: 12 },
      { label: 'Club 3h (30)', value: 30 },
      { label: 'Glen 6h (46)', value: 46 },
      { label: 'Daytona 24h (58)', value: 58 },
    ],
  },
  'in-class': {
    min: 4,
    max: 58,
    step: 1,
    defaultValue: 46,
    unitLabel: 'cars in class',
    ticks: ['4 (Small)', '14 (Medium)', '26 (Large)', '50+ (Huge)'],
    presets: [
      { label: 'PEC (7)', value: 7 },
      { label: 'GTP (16)', value: 16 },
      { label: 'IMSA GT3 (28)', value: 28 },
      { label: 'Spa GT3 (52)', value: 52 },
    ],
  },
}

function getPatinaClass(patina: ClubhousePatina): string {
  if (patina === 'patina-antique') return styles.patinaAntique
  if (patina === 'patina-warm') return styles.patinaWarm
  return ''
}

export default function ClubhouseTrophyWorkshop({
  sizeMetric,
  clubName,
}: ClubhouseTrophyWorkshopProps) {
  const sliderId = useId()
  const styleSelectId = useId()
  const tierSelectId = useId()

  const [sliderByMetric, setSliderByMetric] = useState<Record<TrophyClubhouseSizeMetric, number>>({
    'all-splits': SLIDER_SPECS['all-splits'].defaultValue,
    overall: SLIDER_SPECS.overall.defaultValue,
    'in-class': SLIDER_SPECS['in-class'].defaultValue,
  })
  const [styleChoice, setStyleChoice] = useState<ClubhouseWorkshopStyleChoice>('AUTO_PODIUM')
  const [tier, setTier] = useState<TrophyTier>('GOLD')
  const [variantSeed, setVariantSeed] = useState(1)
  const [showDualPair, setShowDualPair] = useState(false)

  const spec = SLIDER_SPECS[sizeMetric]
  const sliderValue = sliderByMetric[sizeMetric]

  const setSliderValue = (nextVal: number) => {
    setSliderByMetric((prev) => ({ ...prev, [sizeMetric]: nextVal }))
  }

  const preview = useMemo(
    () =>
      buildClubhouseWorkshopPreview({
        sizeMetric,
        sliderValue,
        styleChoice,
        tier,
        variantSeed,
        showDualPair,
        clubName,
      }),
    [sizeMetric, sliderValue, styleChoice, tier, variantSeed, showDualPair, clubName]
  )

  const entry = preview.primary
  const pairedDentistry = preview.pairedDentistry

  const bucketInfo =
    CLUBHOUSE_BUCKET_LEGENDS[sizeMetric].find((b) => b.key === entry.visual.bucket) ??
    CLUBHOUSE_BUCKET_LEGENDS[sizeMetric][0]

  const isWallPlaque = entry.visual.placement === 'wall'
  const canToggleDualPair =
    entry.focusKind === 'PODIUM' && (!isWallPlaque || styleChoice === 'AUTO_PODIUM')

  return (
    <section
      className={styles.workshopCard}
      aria-label="Clubhouse Trophy Workshop"
      data-testid="clubhouse-trophy-workshop"
    >
      <div className={styles.header}>
        <div>
          <h3 className={styles.title}>
            <Wrench size={15} aria-hidden="true" />
            <span>Trophy Workshop &amp; Size Lab</span>
          </h3>
          <p className={styles.subtitle}>
            Slide event size to test how trophies scale from Little League shop cups to monumental
            heirlooms, or pick any bespoke special-event trophy, standing plaque, or wall plaque
            directly.
          </p>
        </div>

        <div className={styles.controlsRow}>
          <Tooltip
            multiline
            position="bottom"
            content="Choose Auto to scale dynamically with the slider, or inspect any bespoke special-event trophy or plaque directly."
          >
            <select
              id={styleSelectId}
              aria-label="Workshop trophy style"
              value={styleChoice}
              onChange={(e) => setStyleChoice(e.target.value as ClubhouseWorkshopStyleChoice)}
              className={styles.select}
            >
              {CLUBHOUSE_WORKSHOP_STYLE_GROUPS.map((group) => (
                <optgroup key={group.groupLabel} label={group.groupLabel}>
                  {group.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Tooltip>

          <Tooltip
            multiline
            position="bottom"
            content="Preview Gold (P1 / ≤2x/hr), Silver (P2 / ≤3x/hr), or Bronze (P3 / ≤4x/hr) metallic finishes."
          >
            <select
              id={tierSelectId}
              aria-label="Workshop award tier"
              value={tier}
              onChange={(e) => setTier(e.target.value as TrophyTier)}
              className={styles.select}
            >
              <option value="GOLD">Gold (P1 / ≤2x/hr)</option>
              <option value="SILVER">Silver (P2 / ≤3x/hr)</option>
              <option value="BRONZE">Bronze (P3 / ≤4x/hr)</option>
            </select>
          </Tooltip>

          <Tooltip
            multiline
            position="bottom"
            content="Roll a different procedural shop archetype, metallic column color, and marble/walnut base material for this event size."
          >
            <button
              type="button"
              className={styles.variantBtn}
              onClick={() => setVariantSeed((s) => s + 1)}
            >
              <Dices size={14} aria-hidden="true" />
              <span>Next Variant</span>
            </button>
          </Tooltip>
        </div>
      </div>

      <div className={styles.bodyGrid}>
        <div className={styles.leftCol}>
          <div className={styles.sliderBlock}>
            <div className={styles.sliderHeader}>
              <label htmlFor={sliderId} className={styles.sliderLabel}>
                Event Size (
                {sizeMetric === 'all-splits'
                  ? 'All Splits Est.'
                  : sizeMetric === 'overall'
                    ? 'Single Split'
                    : 'In Class'}
                )
              </label>
              <span className={styles.sliderValue}>
                {sliderValue.toLocaleString()} {spec.unitLabel}
              </span>
            </div>
            <input
              id={sliderId}
              type="range"
              min={spec.min}
              max={spec.max}
              step={spec.step}
              value={sliderValue}
              onChange={(e) => setSliderValue(Number(e.target.value))}
              className={styles.slider}
            />
            <div className={styles.sliderTicks}>
              {spec.ticks.map((tick) => (
                <span key={tick}>{tick}</span>
              ))}
            </div>
          </div>

          <div className={styles.presetsRow} role="group" aria-label="Event size presets">
            {spec.presets.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setSliderValue(preset.value)
                  if (styleChoice !== 'AUTO_PODIUM' && styleChoice !== 'AUTO_DENTISTRY') {
                    setStyleChoice('AUTO_PODIUM')
                  }
                }}
                className={`${styles.presetBtn} ${
                  sliderValue === preset.value ? styles.presetBtnActive : ''
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {canToggleDualPair && (
            <Tooltip
              multiline
              content="Preview how a race that wins both a Podium finish and a Clean Driving Dentistry Award displays as two full-sized trophies side-by-side."
            >
              <label className={styles.dualPairCheck}>
                <input
                  type="checkbox"
                  checked={showDualPair}
                  onChange={(e) => setShowDualPair(e.target.checked)}
                />
                <span>Preview Dual Race Pair (Full-Size Dentistry Trophy Beside It)</span>
              </label>
            </Tooltip>
          )}

          <div className={styles.readoutCard}>
            <div className={styles.readoutTop}>
              <span className={styles.readoutBucket}>
                {bucketInfo.icon} {bucketInfo.title} ({bucketInfo.range})
              </span>
              <span className={styles.readoutLayer}>{entry.visual.layer}</span>
            </div>
            <div className={styles.readoutDesc}>
              {entry.visual.variantDesc}
              {pairedDentistry ? ` + ${pairedDentistry.visual.variantDesc}` : ''}
            </div>
            <div className={styles.readoutHint}>
              {isWallPlaque
                ? 'Wall-mounted on cinderblock nail'
                : pairedDentistry
                  ? 'Full-size dual pair standing side-by-side on scarred oak plank'
                  : 'Shelf-standing on scarred oak plank'}{' '}
              · Click &ldquo;Next Variant&rdquo; to roll another shop/material combo
            </div>
          </div>
        </div>

        <div className={`${styles.stage} ${isWallPlaque ? styles.stageWallMode : ''}`}>
          <span className={styles.stageTag}>
            {entry.visual.isBespoke ? `★ ${entry.shortTag}` : entry.shortTag}
          </span>
          {isWallPlaque && <span className={styles.stageNail} aria-hidden="true" />}

          {pairedDentistry ? (
            <div className={styles.fullSizePair}>
              <div className={styles.pairPiece}>
                <div className={`${styles.artworkHost} ${getPatinaClass(entry.visual.patina)}`}>
                  <ClubhouseTrophyArtwork entry={entry} clubName={clubName} />
                </div>
                <span className={styles.pairCaption}>Podium Award</span>
              </div>
              <div className={styles.pairPiece}>
                <div
                  className={`${styles.artworkHost} ${getPatinaClass(pairedDentistry.visual.patina)}`}
                >
                  <ClubhouseTrophyArtwork entry={pairedDentistry} clubName={clubName} />
                </div>
                <span className={`${styles.pairCaption} ${styles.pairCaptionDent}`}>
                  🦷 Clean Driving Award
                </span>
              </div>
            </div>
          ) : (
            <div
              className={`${styles.artworkHost} ${isWallPlaque ? styles.artworkHostWall : ''} ${getPatinaClass(entry.visual.patina)}`}
              style={
                isWallPlaque
                  ? { transform: `rotate(${entry.visual.tiltDeg.toFixed(1)}deg)` }
                  : undefined
              }
            >
              <ClubhouseTrophyArtwork entry={entry} clubName={clubName} />
            </div>
          )}

          {!isWallPlaque && (
            <div
              className={`${styles.shelfPlank} ${pairedDentistry ? styles.shelfPlankWide : ''}`}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
    </section>
  )
}
