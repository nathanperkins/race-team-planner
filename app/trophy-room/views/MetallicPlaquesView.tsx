'use client'

import { useCallback, useEffect, useId, useRef, type CSSProperties, type PointerEvent } from 'react'
import Tooltip from '@/components/Tooltip'
import {
  DEFAULT_TROPHY_PLAQUES_SPECIALS,
  type TrophyBorderStyle,
  type TrophyIconStyle,
} from '@/lib/trophy-room-filters'
import {
  computeIncidentsPerHour,
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatIncidentsPerHour,
  formatPodiumAccessibleLabel,
  formatTrophyDuration,
  formatTrophyFinishStat,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import styles from './MetallicPlaquesView.module.css'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import { DentistryMedallionSvg, PodiumMedallionSvg } from './TrophyMedallions'
import type { TrophyRoomViewProps } from './types'

interface MetalPalette {
  hi: string
  bright: string
  mid: string
  deep: string
  dark: string
  ink: string
  rimStart: string
  rimMid: string
  rimEnd: string
  plateTop: string
  plateMid: string
  plateBot: string
  glow: string
  halo: string
  hairline: string
  pillBg: string
  pillBorder: string
  pillText: string
  foilHue: string
  posLabel: string
}

const METAL_PALETTES: Record<TrophyTier, MetalPalette> = {
  GOLD: {
    hi: '#fef9c3',
    bright: '#fde047',
    mid: '#f59e0b',
    deep: '#b45309',
    dark: '#5c2d0c',
    ink: '#3f1d06',
    rimStart: '#fef08a',
    rimMid: '#d97706',
    rimEnd: '#78350f',
    plateTop: 'rgba(66, 44, 12, 0.94)',
    plateMid: '#121826',
    plateBot: '#090e1a',
    glow: 'rgba(245, 158, 11, 0.34)',
    halo: 'rgba(251, 191, 36, 0.28)',
    hairline: 'rgba(253, 224, 71, 0.34)',
    pillBg: 'rgba(245, 158, 11, 0.16)',
    pillBorder: 'rgba(251, 191, 36, 0.48)',
    pillText: '#fef08a',
    foilHue: 'rgba(254, 240, 138, 0.26)',
    posLabel: '1',
  },
  SILVER: {
    hi: '#ffffff',
    bright: '#f1f5f9',
    mid: '#cbd5e1',
    deep: '#64748b',
    dark: '#1e293b',
    ink: '#0f172a',
    rimStart: '#f8fafc',
    rimMid: '#94a3b8',
    rimEnd: '#334155',
    plateTop: 'rgba(42, 53, 72, 0.94)',
    plateMid: '#111827',
    plateBot: '#090e1a',
    glow: 'rgba(203, 213, 225, 0.28)',
    halo: 'rgba(226, 232, 240, 0.24)',
    hairline: 'rgba(226, 232, 240, 0.30)',
    pillBg: 'rgba(203, 213, 225, 0.14)',
    pillBorder: 'rgba(203, 213, 225, 0.44)',
    pillText: '#f1f5f9',
    foilHue: 'rgba(226, 232, 240, 0.24)',
    posLabel: '2',
  },
  BRONZE: {
    hi: '#ffedd5',
    bright: '#fdba74',
    mid: '#ea8c38',
    deep: '#9a3412',
    dark: '#431407',
    ink: '#2d0c04',
    rimStart: '#fed7aa',
    rimMid: '#c25e1e',
    rimEnd: '#5a210c',
    plateTop: 'rgba(64, 30, 15, 0.94)',
    plateMid: '#141724',
    plateBot: '#0a0d17',
    glow: 'rgba(234, 140, 56, 0.30)',
    halo: 'rgba(251, 146, 60, 0.25)',
    hairline: 'rgba(253, 186, 116, 0.32)',
    pillBg: 'rgba(234, 140, 56, 0.16)',
    pillBorder: 'rgba(251, 146, 60, 0.45)',
    pillText: '#fed7aa',
    foilHue: 'rgba(253, 186, 116, 0.24)',
    posLabel: '3',
  },
}

const TIER_BORDER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.tierGold,
  SILVER: styles.tierSilver,
  BRONZE: styles.tierBronze,
}

type StageStyleVars = CSSProperties & {
  '--cc-glow': string
}

type PlaqueStyleVars = CSSProperties & {
  '--cc-rim-start': string
  '--cc-rim-mid': string
  '--cc-rim-end': string
  '--cc-plate-top': string
  '--cc-plate-mid': string
  '--cc-plate-bot': string
  '--cc-glow': string
  '--cc-halo': string
  '--cc-hairline': string
  '--cc-foil-hue': string
}

type PillStyleVars = CSSProperties & {
  '--cc-pill-bg': string
  '--cc-pill-border': string
  '--cc-pill-text': string
}

const MAX_TILT_DEG = 3.5

function canUsePointerTilt(pointerType: string): boolean {
  if (pointerType === 'touch') return false
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  if (window.matchMedia('(hover: none), (pointer: coarse)').matches) return false
  return true
}

function CornerFiligreeBrackets() {
  const svg = (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M2 20V5C2 3.3 3.3 2 5 2H20"
        stroke="#fde047"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M6 13.5V6H13.5" stroke="#f59e0b" strokeWidth="1.1" opacity="0.82" />
      <circle cx="5.2" cy="5.2" r="1.4" fill="#fef9c3" />
    </svg>
  )

  return (
    <>
      <span className={`${styles.filigree} ${styles.filigreeTl}`}>{svg}</span>
      <span className={`${styles.filigree} ${styles.filigreeTr}`}>{svg}</span>
      <span className={`${styles.filigree} ${styles.filigreeBr}`}>{svg}</span>
      <span className={`${styles.filigree} ${styles.filigreeBl}`}>{svg}</span>
    </>
  )
}

function scoreHeroCandidate(item: TrophyDisplayItem, index: number): number {
  const dualBoost = item.isDual ? 500 : 0
  const podiumPos = item.podium ? item.podium.finishPositionInClass : 5
  const podiumBoost = podiumPos === 1 ? 400 : podiumPos === 2 ? 250 : podiumPos === 3 ? 150 : 0
  const durationHours = item.raceDurationMins ? item.raceDurationMins / 60 : 0
  const durationBoost = Math.min(durationHours, 24) * 12
  const dentistryTier = item.dentistry?.tier ?? null
  const dentistryBoost =
    dentistryTier === 'GOLD'
      ? 90
      : dentistryTier === 'SILVER'
        ? 50
        : dentistryTier === 'BRONZE'
          ? 20
          : 0

  return dualBoost + podiumBoost + durationBoost + dentistryBoost - index * 0.5
}

function selectHeroItem(items: readonly TrophyDisplayItem[]): TrophyDisplayItem | null {
  if (items.length === 0) return null

  let bestMarquee: TrophyDisplayItem | null = null
  let bestScore = -Infinity

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (!item.isMarquee) continue
    const score = scoreHeroCandidate(item, i)
    if (score > bestScore) {
      bestMarquee = item
      bestScore = score
    }
  }

  return bestMarquee ?? items[0]
}

function MedallionShowcase({
  item,
  iconStyle,
  size = 'standard',
}: {
  item: TrophyDisplayItem
  iconStyle: TrophyIconStyle
  size?: 'standard' | 'wide' | 'hero'
}) {
  const singleClass =
    size === 'hero'
      ? styles.medallionHeroSingle
      : size === 'wide'
        ? styles.medallionWideSingle
        : styles.medallionSingle
  const dualPodiumClass =
    size === 'hero'
      ? styles.medallionHeroDualPodium
      : size === 'wide'
        ? styles.medallionWideDualPodium
        : styles.medallionDualPodium
  const dualDentistryClass =
    size === 'hero'
      ? styles.medallionHeroDualDentistry
      : size === 'wide'
        ? styles.medallionWideDualDentistry
        : styles.medallionDualDentistry

  if (item.isDual && item.podium && item.dentistry) {
    return (
      <div className={styles.dualStage}>
        <div className={styles.dualHalo} aria-hidden="true" />
        <div className={styles.dualCrests}>
          <div className={styles.dualLeft}>
            <PodiumMedallionSvg
              tier={item.podium.tier}
              position={item.podium.finishPositionInClass}
              iconStyle={iconStyle}
              className={`${styles.medallionSvg} ${dualPodiumClass}`}
            />
          </div>
          <div className={styles.dualClasp} aria-hidden="true">
            <span className={styles.dualClaspGem} />
          </div>
          <div className={styles.dualRight}>
            <DentistryMedallionSvg
              tier={item.dentistry.tier}
              iconStyle={iconStyle}
              className={`${styles.medallionSvg} ${dualDentistryClass}`}
            />
          </div>
        </div>
        <div className={styles.cleanPodiumTag}>
          <span className={styles.cleanPodiumStar} aria-hidden="true">
            ✦
          </span>
          <span>Clean Podium Dual Crest</span>
        </div>
      </div>
    )
  }

  if (item.podium) {
    return (
      <div className={styles.singleStage}>
        <div className={styles.singleHalo} aria-hidden="true" />
        <PodiumMedallionSvg
          tier={item.podium.tier}
          position={item.podium.finishPositionInClass}
          iconStyle={iconStyle}
          className={`${styles.medallionSvg} ${singleClass}`}
        />
      </div>
    )
  }

  if (item.dentistry) {
    return (
      <div className={styles.singleStage}>
        <div className={`${styles.singleHalo} ${styles.singleHaloEmerald}`} aria-hidden="true" />
        <DentistryMedallionSvg
          tier={item.dentistry.tier}
          iconStyle={iconStyle}
          className={`${styles.medallionSvg} ${singleClass}`}
        />
      </div>
    )
  }

  return null
}

function formatMarqueeRibbonLabel(raceDurationMins: number | null): string {
  if (raceDurationMins !== null && Number.isFinite(raceDurationMins) && raceDurationMins > 0) {
    if (raceDurationMins >= 60 && raceDurationMins % 60 === 0) {
      return `★ ${raceDurationMins / 60}H SPECIAL`
    }
    const formatted = formatTrophyDuration(raceDurationMins)
    if (formatted && formatted.length <= 5) {
      return `★ ${formatted.toUpperCase()} SPECIAL`
    }
  }
  return '★ SPECIAL'
}

function formatPodiumPillText(
  finishPositionInClass: number,
  carsInClass: number,
  carClassName: string
): string {
  const trimmedClass = carClassName.trim()
  const posPart =
    Number.isFinite(carsInClass) && carsInClass > 0
      ? `P${Math.trunc(finishPositionInClass)}/${Math.trunc(carsInClass)}`
      : `P${Math.trunc(finishPositionInClass)}`

  return trimmedClass ? `${posPart} ${trimmedClass}` : posPart
}

function countSeasonAwards(seasonItems: readonly TrophyDisplayItem[]): number {
  let awards = 0
  for (const item of seasonItems) {
    if (item.podium) awards += 1
    if (item.dentistry) awards += 1
  }
  return awards
}

function buildPlaqueStyles(item: TrophyDisplayItem): {
  stageStyle: StageStyleVars
  plaqueStyle: PlaqueStyleVars
  podiumMetal: MetalPalette | null
  podiumPillStyle: PillStyleVars | undefined
} {
  const isDentistryOnly = !item.podium && Boolean(item.dentistry)
  const metal = METAL_PALETTES[item.primaryTier]

  const rimStart = isDentistryOnly ? '#6ee7b7' : metal.rimStart
  const rimMid = isDentistryOnly ? '#10b981' : metal.rimMid
  const rimEnd = isDentistryOnly ? '#064e3b' : metal.rimEnd
  const plateTop = isDentistryOnly ? 'rgba(9, 46, 42, 0.95)' : metal.plateTop
  const glow = isDentistryOnly ? 'rgba(16, 185, 129, 0.34)' : metal.glow
  const halo = isDentistryOnly ? 'rgba(16, 185, 129, 0.28)' : metal.halo
  const hairline = isDentistryOnly ? 'rgba(52, 211, 153, 0.34)' : metal.hairline
  const foilHue = isDentistryOnly ? 'rgba(110, 231, 183, 0.24)' : metal.foilHue

  const podiumMetal = item.podium ? METAL_PALETTES[item.podium.tier] : null
  const podiumPillStyle: PillStyleVars | undefined = podiumMetal
    ? {
        '--cc-pill-bg': podiumMetal.pillBg,
        '--cc-pill-border': podiumMetal.pillBorder,
        '--cc-pill-text': podiumMetal.pillText,
      }
    : undefined

  return {
    stageStyle: { '--cc-glow': glow },
    plaqueStyle: {
      '--cc-rim-start': rimStart,
      '--cc-rim-mid': rimMid,
      '--cc-rim-end': rimEnd,
      '--cc-plate-top': plateTop,
      '--cc-plate-mid': metal.plateMid,
      '--cc-plate-bot': metal.plateBot,
      '--cc-glow': glow,
      '--cc-halo': halo,
      '--cc-hairline': hairline,
      '--cc-foil-hue': foilHue,
    },
    podiumMetal,
    podiumPillStyle,
  }
}

function usePlaqueTilt() {
  const plaqueRef = useRef<HTMLElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null)

  const resetTilt = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    pendingCoordsRef.current = null
    const el = plaqueRef.current
    if (!el) return
    el.classList.remove(styles.tilting)
    el.style.setProperty('--cc-rx', '0deg')
    el.style.setProperty('--cc-ry', '0deg')
    el.style.setProperty('--cc-glint', '0')
  }, [])

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = null
      }
    }
  }, [])

  const applyTilt = useCallback(() => {
    rafIdRef.current = null
    const el = plaqueRef.current
    const coords = pendingCoordsRef.current
    if (!el || !coords) return

    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const px = Math.min(1, Math.max(0, (coords.x - rect.left) / rect.width))
    const py = Math.min(1, Math.max(0, (coords.y - rect.top) / rect.height))

    const rotY = (px - 0.5) * 2 * MAX_TILT_DEG
    const rotX = (0.5 - py) * 2 * MAX_TILT_DEG
    const foilAngle = 95 + px * 55 - py * 20

    el.style.setProperty('--cc-rx', `${rotX.toFixed(2)}deg`)
    el.style.setProperty('--cc-ry', `${rotY.toFixed(2)}deg`)
    el.style.setProperty('--cc-mx', `${(px * 100).toFixed(1)}%`)
    el.style.setProperty('--cc-my', `${(py * 100).toFixed(1)}%`)
    el.style.setProperty('--cc-foil-angle', `${foilAngle.toFixed(1)}deg`)
    el.style.setProperty('--cc-glint', '1')
  }, [])

  const handlePointerEnter = useCallback((event: PointerEvent<HTMLElement>) => {
    if (!canUsePointerTilt(event.pointerType)) return
    plaqueRef.current?.classList.add(styles.tilting)
  }, [])

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!canUsePointerTilt(event.pointerType)) return
      pendingCoordsRef.current = { x: event.clientX, y: event.clientY }
      if (rafIdRef.current === null) {
        rafIdRef.current = requestAnimationFrame(applyTilt)
      }
    },
    [applyTilt]
  )

  return { plaqueRef, resetTilt, handlePointerEnter, handlePointerMove }
}

function MetallicHeroPlaque({
  item,
  timeZone,
  viewerCustomerId,
  iconStyle,
  borderStyle,
  onInspect,
}: {
  item: TrophyDisplayItem
  timeZone: string
  viewerCustomerId: number | null
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const dentistryTooltipId = useId()
  const { plaqueRef, resetTilt, handlePointerEnter, handlePointerMove } = usePlaqueTilt()
  const { stageStyle, plaqueStyle, podiumMetal, podiumPillStyle } = buildPlaqueStyles(item)
  const classAccent = getCarClassAccent(item.carClassName)
  const durationLabel =
    item.raceDurationMins !== null && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''
  const trackLine =
    item.trackConfig &&
    item.trackConfig.trim().toLowerCase() !== item.trackName.trim().toLowerCase()
      ? `${item.trackName} — ${item.trackConfig}`
      : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined

  const finishVal = formatTrophyFinishStat(
    item.podium?.finishPositionInClass ?? item.finishPositionInClass,
    item.podium?.carsInClass ?? item.carsInClass,
    '/'
  )
  const incidentsPerHour =
    item.dentistry?.award.incidentsPerHour ??
    computeIncidentsPerHour(item.incidents, item.raceDurationMins)
  const cleanVal = incidentsPerHour !== null ? formatIncidentsPerHour(incidentsPerHour) : '—'

  return (
    <section
      className={styles.heroSection}
      aria-label={item.isMarquee ? 'Marquee Special Event' : 'Featured Championship'}
    >
      <header className={styles.seasonBar}>
        <span className={styles.seasonDiamond} aria-hidden="true" />
        <h2 className={`${styles.seasonTitle} ${styles.heroSectionTitle}`}>
          {item.isMarquee ? 'Marquee Special Event' : 'Featured Championship'}
        </h2>
        <span className={styles.seasonRule} aria-hidden="true" />
        {item.seasonLabel && <span className={styles.seasonMeta}>{item.seasonLabel}</span>}
      </header>

      <div
        className={`${styles.plaqueStage} ${styles.isMarquee} ${TIER_BORDER_CLASSES[item.primaryTier]} ${
          borderStyle === 'ornate' ? styles.ornateBorder : ''
        }`}
        style={stageStyle}
      >
        <article
          ref={plaqueRef}
          className={styles.plaque}
          style={plaqueStyle}
          data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
          data-trophy-tier={item.primaryTier.toLowerCase()}
          onPointerEnter={handlePointerEnter}
          onPointerMove={handlePointerMove}
          onPointerLeave={resetTilt}
          onPointerCancel={resetTilt}
        >
          <div className={styles.plaqueFrame}>
            <div className={styles.plaqueFrameBg} aria-hidden="true" />
            <div className={styles.plaqueInner}>
              <div className={styles.plaqueClipBackdrop} aria-hidden="true">
                <div className={styles.brushedGrain} />
                <div className={styles.engravedBorder} />
                {borderStyle === 'ornate' && item.primaryTier === 'GOLD' && (
                  <CornerFiligreeBrackets />
                )}
                <span className={`${styles.rivet} ${styles.rivetTl}`} />
                <span className={`${styles.rivet} ${styles.rivetTr}`} />
                <span className={`${styles.rivet} ${styles.rivetBl}`} />
                <span className={`${styles.rivet} ${styles.rivetBr}`} />
              </div>

              <div className={styles.foilSheen} aria-hidden="true" />

              {item.isMarquee && (
                <div className={styles.plaqueOverlayClip} aria-hidden="true">
                  <div className={styles.marqueeRibbon} title="Special Endurance Event">
                    <span className={styles.marqueeRibbonText}>
                      {formatMarqueeRibbonLabel(item.raceDurationMins)}
                    </span>
                  </div>
                </div>
              )}

              <div className={styles.plaqueHeader}>
                <div className={styles.heroHeaderLeft}>
                  <span className={styles.teamTag}>{item.teamName?.trim() || 'Team Entry'}</span>
                  {formattedDate && (
                    <time dateTime={isoDate} className={styles.heroDateTag}>
                      {formattedDate}
                    </time>
                  )}
                </div>
                {item.isMarquee && <span className={styles.marqueeSpacer} aria-hidden="true" />}
              </div>

              <div className={styles.heroGrid}>
                <div className={styles.heroMedallionCol}>
                  <MedallionShowcase item={item} iconStyle={iconStyle} size="hero" />
                </div>

                <div className={styles.heroCenterCol}>
                  <div className={`${styles.awardRow} ${styles.awardRowLeft}`}>
                    {item.podium && podiumMetal && podiumPillStyle && (
                      <Tooltip
                        content={item.carClassHoverTitle ?? ''}
                        disabled={!item.carClassHoverTitle}
                        position="top"
                        className={styles.classTooltipWrap}
                      >
                        <span
                          className={`${styles.awardPill} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
                          style={podiumPillStyle}
                          tabIndex={item.carClassHoverTitle ? 0 : undefined}
                          aria-label={formatPodiumAccessibleLabel(
                            item.podium.finishPositionInClass,
                            item.podium.carsInClass,
                            item.podium.carClassName
                          )}
                        >
                          <span
                            className={styles.awardDot}
                            style={{ backgroundColor: podiumMetal.bright }}
                            aria-hidden="true"
                          />
                          <span>
                            {formatPodiumPillText(
                              item.podium.finishPositionInClass,
                              item.podium.carsInClass,
                              item.podium.carClassName
                            )}
                          </span>
                        </span>
                      </Tooltip>
                    )}
                    {item.dentistry && (
                      <Tooltip
                        id={dentistryTooltipId}
                        content={DENTISTRY_AWARD_EXPLANATION}
                        position="top"
                        multiline
                        className={styles.dentistryTooltipWrap}
                      >
                        <span
                          className={`${styles.awardPill} ${styles.awardPillDentistry}`}
                          tabIndex={0}
                          aria-describedby={dentistryTooltipId}
                        >
                          <span
                            className={`${styles.awardDot} ${styles.awardDotEmerald}`}
                            aria-hidden="true"
                          />
                          <span>{formatDentistryBadge(item.dentistry.award)}</span>
                        </span>
                      </Tooltip>
                    )}
                  </div>

                  <h3 className={styles.heroEventTitle}>{item.eventName}</h3>
                  <p className={`${styles.trackLine} ${styles.trackLineLeft}`} title={trackLine}>
                    <span
                      className={styles.classDot}
                      style={{ backgroundColor: classAccent }}
                      aria-hidden="true"
                    />
                    <span className={styles.trackText}>{trackLine}</span>
                  </p>

                  <div className={styles.crewWrap}>
                    <DriverAvatarChips
                      drivers={item.drivers}
                      viewerCustomerId={viewerCustomerId}
                      size="md"
                    />
                  </div>
                </div>

                <div className={styles.heroTelemetryCol}>
                  <div className={styles.heroTeleGrid}>
                    <div className={styles.heroTeleBox}>
                      <div className={styles.telemetryLabel}>Finish</div>
                      <div
                        className={`${styles.heroTeleVal} ${styles.mono} ${styles.heroTeleAccent}`}
                      >
                        {finishVal}
                      </div>
                    </div>
                    <div className={styles.heroTeleBox}>
                      <div className={styles.telemetryLabel}>Split SOF</div>
                      <div className={`${styles.heroTeleVal} ${styles.mono}`}>
                        {item.strengthOfField > 0
                          ? item.strengthOfField.toLocaleString('en-US')
                          : '—'}
                      </div>
                    </div>
                    <div className={styles.heroTeleBox}>
                      <div className={styles.telemetryLabel}>Clean Rate</div>
                      <div
                        className={`${styles.heroTeleVal} ${styles.mono} ${
                          item.dentistry ? styles.valEmerald : ''
                        }`}
                      >
                        {cleanVal}
                      </div>
                    </div>
                    <div className={styles.heroTeleBox}>
                      <div className={styles.telemetryLabel}>Duration</div>
                      <div className={`${styles.heroTeleVal} ${styles.mono}`}>
                        {durationLabel || '—'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className={styles.plaqueCardTrigger}
                onClick={() => {
                  resetTilt()
                  onInspect(item)
                }}
                aria-label={`Inspect trophy details for ${item.eventName}`}
              />
            </div>
          </div>
        </article>
      </div>
    </section>
  )
}

function MetallicPlaqueCard({
  item,
  timeZone,
  viewerCustomerId,
  iconStyle,
  borderStyle,
  isWide,
  isFullRow = false,
  onInspect,
}: {
  item: TrophyDisplayItem
  timeZone: string
  viewerCustomerId: number | null
  iconStyle: TrophyIconStyle
  borderStyle: TrophyBorderStyle
  isWide: boolean
  isFullRow?: boolean
  onInspect: (item: TrophyDisplayItem) => void
}) {
  const dentistryTooltipId = useId()
  const { plaqueRef, resetTilt, handlePointerEnter, handlePointerMove } = usePlaqueTilt()
  const { stageStyle, plaqueStyle, podiumMetal, podiumPillStyle } = buildPlaqueStyles(item)
  const classAccent = getCarClassAccent(item.carClassName)
  const trimmedClass = item.carClassName.trim()

  const durationLabel =
    item.raceDurationMins !== null && item.raceDurationMins > 0
      ? formatTrophyDuration(item.raceDurationMins)
      : ''

  const headerDurationText = durationLabel
    ? item.raceDurationMins !== null && item.raceDurationMins >= 180
      ? `${durationLabel} Endurance`
      : durationLabel
    : ''

  const trackLine =
    item.trackConfig &&
    item.trackConfig.trim().toLowerCase() !== item.trackName.trim().toLowerCase()
      ? `${item.trackName} — ${item.trackConfig}`
      : item.trackName

  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = Number.isFinite(item.startTime.getTime())
    ? item.startTime.toISOString()
    : undefined

  const thirdColLabel = item.dentistry
    ? 'Clean Rate'
    : durationLabel
      ? 'Duration'
      : item.lapsComplete && item.lapsComplete > 0
        ? 'Laps'
        : 'Duration'
  const thirdColValue = item.dentistry
    ? `${item.dentistry.award.incidentsPerHour.toFixed(2)}x/hr`
    : durationLabel
      ? durationLabel
      : item.lapsComplete && item.lapsComplete > 0
        ? item.lapsComplete.toLocaleString('en-US')
        : '—'

  const awardBadges = (
    <div className={`${styles.awardRow} ${isWide ? styles.awardRowLeft : ''}`}>
      {item.podium && podiumMetal && podiumPillStyle && (
        <Tooltip
          content={item.carClassHoverTitle ?? ''}
          disabled={!item.carClassHoverTitle}
          position="top"
          className={styles.classTooltipWrap}
        >
          <span
            className={`${styles.awardPill} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
            style={podiumPillStyle}
            tabIndex={item.carClassHoverTitle ? 0 : undefined}
            aria-label={formatPodiumAccessibleLabel(
              item.podium.finishPositionInClass,
              item.podium.carsInClass,
              item.podium.carClassName
            )}
          >
            <span
              className={styles.awardDot}
              style={{ backgroundColor: podiumMetal.bright }}
              aria-hidden="true"
            />
            <span>
              {formatPodiumPillText(
                item.podium.finishPositionInClass,
                item.podium.carsInClass,
                item.podium.carClassName
              )}
            </span>
          </span>
        </Tooltip>
      )}
      {item.dentistry && (
        <Tooltip
          id={dentistryTooltipId}
          content={DENTISTRY_AWARD_EXPLANATION}
          position="top"
          multiline
          className={styles.dentistryTooltipWrap}
        >
          <span
            className={`${styles.awardPill} ${styles.awardPillDentistry}`}
            tabIndex={0}
            aria-describedby={dentistryTooltipId}
          >
            <span className={`${styles.awardDot} ${styles.awardDotEmerald}`} aria-hidden="true" />
            <span>{formatDentistryBadge(item.dentistry.award)}</span>
          </span>
        </Tooltip>
      )}
    </div>
  )

  const telemetryStrip = (
    <div className={`${styles.telemetryStrip} ${isWide ? styles.telemetryStripWide : ''}`}>
      <div className={styles.telemetryCell}>
        <div className={styles.telemetryLabel}>Class</div>
        <Tooltip
          content={item.carClassHoverTitle ?? ''}
          disabled={!item.carClassHoverTitle}
          position="top"
          className={styles.telemetryClassTooltipWrap}
        >
          <div
            className={`${styles.telemetryVal} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
            tabIndex={item.carClassHoverTitle ? 0 : undefined}
            title={item.carClassHoverTitle ? undefined : trimmedClass || 'Open'}
          >
            <span
              className={styles.telemetryDot}
              style={{ backgroundColor: classAccent }}
              aria-hidden="true"
            />
            <span className={styles.telemetryValText}>{trimmedClass || 'Open'}</span>
          </div>
        </Tooltip>
      </div>
      <div className={styles.telemetryCell}>
        <div className={styles.telemetryLabel}>Split SOF</div>
        <div className={`${styles.telemetryVal} ${styles.mono}`}>
          {item.strengthOfField > 0 ? item.strengthOfField.toLocaleString('en-US') : '—'}
        </div>
      </div>
      <div className={styles.telemetryCell}>
        <div className={styles.telemetryLabel}>{thirdColLabel}</div>
        <div
          className={`${styles.telemetryVal} ${styles.mono} ${
            item.dentistry ? styles.valEmerald : ''
          }`}
        >
          {thirdColValue}
        </div>
      </div>
    </div>
  )

  return (
    <div
      className={`${styles.plaqueStage} ${item.isMarquee ? styles.isMarquee : ''} ${
        isWide ? styles.isWide : ''
      } ${isFullRow ? styles.isFullRow : ''} ${TIER_BORDER_CLASSES[item.primaryTier]} ${
        borderStyle === 'ornate' ? styles.ornateBorder : ''
      }`}
      style={stageStyle}
    >
      <article
        ref={plaqueRef}
        className={styles.plaque}
        style={plaqueStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={resetTilt}
        onPointerCancel={resetTilt}
      >
        <div className={styles.plaqueFrame}>
          <div className={styles.plaqueFrameBg} aria-hidden="true" />
          <div className={styles.plaqueInner}>
            <div className={styles.plaqueClipBackdrop} aria-hidden="true">
              <div className={styles.brushedGrain} />
              <div className={styles.engravedBorder} />
              {borderStyle === 'ornate' && item.primaryTier === 'GOLD' && (
                <CornerFiligreeBrackets />
              )}
              <span className={`${styles.rivet} ${styles.rivetTl}`} />
              <span className={`${styles.rivet} ${styles.rivetTr}`} />
              <span className={`${styles.rivet} ${styles.rivetBl}`} />
              <span className={`${styles.rivet} ${styles.rivetBr}`} />
            </div>

            <div className={styles.foilSheen} aria-hidden="true" />

            {item.isMarquee && (
              <div className={styles.plaqueOverlayClip} aria-hidden="true">
                <div className={styles.marqueeRibbon} title="Marquee Endurance Special Event">
                  <span className={styles.marqueeRibbonText}>
                    {formatMarqueeRibbonLabel(item.raceDurationMins)}
                  </span>
                </div>
              </div>
            )}

            <div className={styles.plaqueHeader}>
              <span className={styles.teamTag}>{item.teamName?.trim() || 'Team Entry'}</span>
              {!item.isMarquee && headerDurationText ? (
                <span className={styles.durationTag}>{headerDurationText}</span>
              ) : item.isMarquee ? (
                <span className={styles.marqueeSpacer} aria-hidden="true" />
              ) : null}
            </div>

            {isWide ? (
              <div className={styles.wideBody}>
                <div className={styles.wideMedallionCol}>
                  <MedallionShowcase item={item} iconStyle={iconStyle} size="wide" />
                </div>
                <div className={styles.wideDetailsCol}>
                  <div className={`${styles.identityBlock} ${styles.identityBlockLeft}`}>
                    {awardBadges}
                    <h3 className={`${styles.eventTitle} ${styles.eventTitleWide}`}>
                      {item.eventName}
                    </h3>
                    <p className={`${styles.trackLine} ${styles.trackLineLeft}`} title={trackLine}>
                      <span
                        className={styles.classDot}
                        style={{ backgroundColor: classAccent }}
                        aria-hidden="true"
                      />
                      <span className={styles.trackText}>{trackLine}</span>
                    </p>
                  </div>
                  {telemetryStrip}
                </div>
              </div>
            ) : (
              <>
                <div className={styles.medallionZone}>
                  <MedallionShowcase item={item} iconStyle={iconStyle} size="standard" />
                </div>

                <div className={styles.identityBlock}>
                  {awardBadges}
                  <h3 className={styles.eventTitle}>{item.eventName}</h3>
                  <p className={styles.trackLine} title={trackLine}>
                    <span
                      className={styles.classDot}
                      style={{ backgroundColor: classAccent }}
                      aria-hidden="true"
                    />
                    <span className={styles.trackText}>{trackLine}</span>
                  </p>
                </div>

                {telemetryStrip}
              </>
            )}

            <div className={styles.plaqueBottom}>
              <div className={styles.crewWrap}>
                <DriverAvatarChips
                  drivers={item.drivers}
                  viewerCustomerId={viewerCustomerId}
                  size="md"
                />
              </div>

              {formattedDate && (
                <footer className={styles.plaqueFooter}>
                  <time dateTime={isoDate} className={styles.footerDate}>
                    {formattedDate}
                  </time>
                </footer>
              )}
            </div>

            <button
              type="button"
              className={styles.plaqueCardTrigger}
              onClick={() => {
                resetTilt()
                onInspect(item)
              }}
              aria-label={`Inspect trophy details for ${item.eventName}`}
            />
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * Collector's Metallic Plaques — Season-grouped chamfered forged-metal championship plaques
 * with optional Premier Hero Plaque, wide 2-column Special Event plaques, ornate/standard
 * Trophy Cup & Dentistry Tooth medallions, and progressive tier borders.
 */
const SURFACE_CLASSES = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
} as const

export default function MetallicPlaquesView({
  items,
  timeZone,
  viewerCustomerId,
  iconStyle,
  borderStyle,
  surfaceStyle = 'gradient',
  specialsLayout = DEFAULT_TROPHY_PLAQUES_SPECIALS,
  onInspect,
}: TrophyRoomViewProps) {
  const surfaceClass = SURFACE_CLASSES[surfaceStyle]

  if (items.length === 0) {
    return (
      <section
        className={`${styles.galleryRoot} ${surfaceClass}`}
        data-view-concept="plaques"
        data-surface={surfaceStyle}
        aria-label="Collector's metallic trophy plaques"
      >
        <div className={styles.emptyState}>
          No championship plaques match the current filters. Try clearing a filter to inspect the
          full collector wall.
        </div>
      </section>
    )
  }

  const showHero = specialsLayout === 'hero-wide' || specialsLayout === 'hero'
  const useWideSpecials = specialsLayout === 'hero-wide' || specialsLayout === 'wide'

  const heroItem = showHero ? selectHeroItem(items) : null
  const remainingItems = heroItem ? items.filter((i) => i.itemId !== heroItem.itemId) : items
  const seasonGroups = groupTrophyDisplayItemsBySeason(remainingItems)

  return (
    <section
      className={`${styles.galleryRoot} ${surfaceClass}`}
      data-view-concept="plaques"
      data-surface={surfaceStyle}
      aria-label="Collector's metallic trophy plaques"
    >
      {heroItem && (
        <MetallicHeroPlaque
          item={heroItem}
          timeZone={timeZone}
          viewerCustomerId={viewerCustomerId}
          iconStyle={iconStyle}
          borderStyle={borderStyle}
          onInspect={onInspect}
        />
      )}

      {seasonGroups.map((group) => {
        const awardCount = countSeasonAwards(group.items)
        const plaqueWord = group.items.length === 1 ? 'plaque' : 'plaques'
        const awardWord = awardCount === 1 ? 'award' : 'awards'
        const metaText =
          awardCount > group.items.length
            ? `${group.items.length} ${plaqueWord} · ${awardCount} ${awardWord}`
            : `${group.items.length} ${plaqueWord}`

        return (
          <section
            key={group.seasonLabel}
            className={styles.seasonSection}
            aria-label={group.seasonLabel}
          >
            <header className={styles.seasonBar}>
              <span className={styles.seasonDiamond} aria-hidden="true" />
              <h2 className={styles.seasonTitle}>{group.seasonLabel}</h2>
              <span className={styles.seasonRule} aria-hidden="true" />
              <span className={styles.seasonMeta}>{metaText}</span>
            </header>

            <div className={styles.plaqueGrid}>
              {group.items.map((item) => (
                <MetallicPlaqueCard
                  key={item.itemId}
                  item={item}
                  timeZone={timeZone}
                  viewerCustomerId={viewerCustomerId}
                  iconStyle={iconStyle}
                  borderStyle={borderStyle}
                  isWide={useWideSpecials && item.isMarquee}
                  isFullRow={useWideSpecials && item.isMarquee && group.items.length === 1}
                  onInspect={onInspect}
                />
              ))}
            </div>
          </section>
        )
      })}
    </section>
  )
}
