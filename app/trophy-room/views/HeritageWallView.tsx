'use client'

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import Tooltip from '@/components/Tooltip'
import type { TrophyBorderStyle, TrophyIconStyle } from '@/lib/trophy-room-filters'
import {
  computeIncidentsPerHour,
  DENTISTRY_AWARD_EXPLANATION,
  formatDentistryBadge,
  formatIncidentsPerHour,
  formatPodiumAccessibleLabel,
  formatPodiumBadge,
  formatTrophyDuration,
  formatTrophyFinishStat,
  groupTrophyDisplayItemsBySeason,
  type TrophyDisplayItem,
  type TrophyTier,
} from '@/lib/trophy-utils'
import { DriverAvatarChips, formatRaceDate, getCarClassAccent } from './shared'
import { DentistryMedallionSvg, PodiumMedallionSvg } from './TrophyMedallions'
import type { TrophyRoomViewProps } from './types'
import styles from './HeritageWallView.module.css'

const PILL_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.pillGold,
  SILVER: styles.pillSilver,
  BRONZE: styles.pillBronze,
}

const HERO_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: '',
  SILVER: styles.heroTierSilver,
  BRONZE: styles.heroTierBronze,
}

const PLAQUE_TIER_CLASSES: Record<TrophyTier, string> = {
  GOLD: styles.plaqueTierGold,
  SILVER: styles.plaqueTierSilver,
  BRONZE: styles.plaqueTierBronze,
}

type ClassAccentStyle = CSSProperties & {
  '--hw-class-color': string
}

function formatSeasonBanner(seasonLabel: string): string {
  const trimmed = seasonLabel.trim()
  if (!trimmed) {
    return 'ARCHIVE'
  }

  const match = trimmed.match(/^(\d{4})\s*S(\d+)$/i)
  if (match) {
    return `${match[1]} SEASON ${match[2]}`
  }

  return trimmed.toUpperCase()
}

function formatSof(sof: number): string {
  if (!Number.isFinite(sof) || sof <= 0) {
    return '—'
  }
  return Math.trunc(sof).toLocaleString('en-US')
}

function toIsoDate(date: Date): string | undefined {
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

function scoreMarqueeCandidate(item: TrophyDisplayItem, index: number): number {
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

/**
 * Promotes the premier Special Event triumph (`isMarquee`, preferring P1, dual honors,
 * and longest duration), falling back cleanly to `items[0]` when no marquee matches.
 */
function selectHeroItem(items: readonly TrophyDisplayItem[]): TrophyDisplayItem | null {
  if (items.length === 0) {
    return null
  }

  let bestMarquee: TrophyDisplayItem | null = null
  let bestScore = -Infinity

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]
    if (!item.isMarquee) {
      continue
    }
    const score = scoreMarqueeCandidate(item, i)
    if (score > bestScore) {
      bestMarquee = item
      bestScore = score
    }
  }

  return bestMarquee ?? items[0]
}

function HeroMedallionBay({
  item,
  iconStyle,
}: {
  item: TrophyDisplayItem
  iconStyle: TrophyIconStyle
}) {
  if (item.isDual && item.podium && item.dentistry) {
    return (
      <div className={styles.heroDualBay}>
        <PodiumMedallionSvg
          tier={item.podium.tier}
          position={item.podium.finishPositionInClass}
          iconStyle={iconStyle}
          className={styles.heroDualPrimary}
        />
        <DentistryMedallionSvg
          tier={item.dentistry.tier}
          iconStyle={iconStyle}
          className={styles.heroDualSecondary}
        />
      </div>
    )
  }

  if (item.podium) {
    return (
      <PodiumMedallionSvg
        tier={item.podium.tier}
        position={item.podium.finishPositionInClass}
        iconStyle={iconStyle}
        className={styles.heroSvg}
      />
    )
  }

  if (item.dentistry) {
    return (
      <DentistryMedallionSvg
        tier={item.dentistry.tier}
        iconStyle={iconStyle}
        className={styles.heroSvg}
      />
    )
  }

  return null
}

function EmblemBay({ item, iconStyle }: { item: TrophyDisplayItem; iconStyle: TrophyIconStyle }) {
  const isDual = Boolean(item.podium && item.dentistry)
  const sizeClass = isDual ? styles.crestDual : styles.crestPlaque
  const bayClass = [styles.emblemBay, isDual ? styles.emblemDual : ''].filter(Boolean).join(' ')

  return (
    <div className={bayClass}>
      {item.podium && (
        <PodiumMedallionSvg
          tier={item.podium.tier}
          position={item.podium.finishPositionInClass}
          iconStyle={iconStyle}
          className={`${styles.crestSvg} ${sizeClass}`}
        />
      )}
      {item.dentistry && (
        <DentistryMedallionSvg
          tier={item.dentistry.tier}
          iconStyle={iconStyle}
          className={`${styles.crestSvg} ${sizeClass}`}
        />
      )}
    </div>
  )
}

function AwardBadges({ item }: { item: TrophyDisplayItem }) {
  const dentistryTooltipId = useId()

  return (
    <>
      {item.podium && (
        <span
          className={`${styles.awardPill} ${PILL_TIER_CLASSES[item.podium.tier]}`}
          aria-label={formatPodiumAccessibleLabel(
            item.podium.finishPositionInClass,
            item.podium.carsInClass,
            item.podium.carClassName
          )}
        >
          {formatPodiumBadge(
            item.podium.finishPositionInClass,
            item.podium.carsInClass,
            item.podium.carClassName
          )}
        </span>
      )}

      {item.dentistry && (
        <Tooltip
          id={dentistryTooltipId}
          content={DENTISTRY_AWARD_EXPLANATION}
          position="bottom"
          multiline
          className={styles.dentistryTooltipWrap}
        >
          <span
            className={`${styles.awardPill} ${PILL_TIER_CLASSES[item.dentistry.tier]} ${styles.pillDentistry}`}
            tabIndex={0}
            aria-describedby={dentistryTooltipId}
          >
            {formatDentistryBadge(item.dentistry.award)}
          </span>
        </Tooltip>
      )}

      {item.isDual && <span className={styles.dualTag}>Double Honors</span>}
    </>
  )
}

function MarqueeHeroBanner({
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
  const heroRef = useRef<HTMLElement | null>(null)
  const rafIdRef = useRef<number | null>(null)
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null)
  const classHex = getCarClassAccent(item.carClassName)
  const trackDisplay = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = toIsoDate(item.startTime)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''

  const finishVal = formatTrophyFinishStat(
    item.podium?.finishPositionInClass ?? item.finishPositionInClass,
    item.podium?.carsInClass ?? item.carsInClass,
    ' / '
  )

  const resolvedIncidents = item.dentistry?.award.incidents ?? item.incidents
  const incidentsPerHour =
    item.dentistry?.award.incidentsPerHour ??
    computeIncidentsPerHour(resolvedIncidents, item.raceDurationMins)
  const cleanVal = incidentsPerHour !== null ? formatIncidentsPerHour(incidentsPerHour) : '—'
  const cleanSub =
    resolvedIncidents !== null && incidentsPerHour !== null
      ? `${resolvedIncidents}x total`
      : 'Podium Honor'
  const durationSub = item.lapsComplete
    ? `${item.lapsComplete.toLocaleString('en-US')} laps`
    : 'Endurance'

  const eyebrowTitle = item.isMarquee ? 'MARQUEE SPECIAL EVENT' : 'FEATURED ENDURANCE HONOR'
  const showSeriesSub =
    Boolean(item.seriesName) &&
    item.seriesName?.trim().toLowerCase() !== item.eventName.trim().toLowerCase()

  const cancelPendingSpotlight = useCallback(() => {
    if (rafIdRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafIdRef.current)
      rafIdRef.current = null
    }
    pendingCoordsRef.current = null
  }, [])

  useEffect(() => cancelPendingSpotlight, [cancelPendingSpotlight])

  const applySpotlight = useCallback(() => {
    rafIdRef.current = null
    const heroEl = heroRef.current
    const coords = pendingCoordsRef.current
    if (!heroEl || !coords) {
      return
    }
    const rect = heroEl.getBoundingClientRect()
    if (!rect.width || !rect.height) {
      return
    }
    const xPct = Math.max(0, Math.min(100, ((coords.x - rect.left) / rect.width) * 100))
    const yPct = Math.max(0, Math.min(100, ((coords.y - rect.top) / rect.height) * 100))
    heroEl.style.setProperty('--hw-mx', `${xPct.toFixed(1)}%`)
    heroEl.style.setProperty('--hw-my', `${yPct.toFixed(1)}%`)
  }, [])

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'touch' || typeof window === 'undefined') {
        return
      }
      if (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        return
      }
      pendingCoordsRef.current = { x: event.clientX, y: event.clientY }
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(applySpotlight)
      }
    },
    [applySpotlight]
  )

  const heroClass = [
    styles.hero,
    HERO_TIER_CLASSES[item.primaryTier],
    item.isDual ? styles.heroDual : '',
    borderStyle === 'ornate' ? styles.ornateBorder : '',
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle: ClassAccentStyle = {
    '--hw-class-color': classHex,
  }

  return (
    <section
      className={styles.heroSection}
      aria-label={item.isMarquee ? 'Marquee Special Event' : 'Featured Endurance Honor'}
    >
      <article
        ref={heroRef}
        className={heroClass}
        style={accentStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
        onPointerMove={handlePointerMove}
        onPointerLeave={cancelPendingSpotlight}
        onPointerCancel={cancelPendingSpotlight}
      >
        <div className={styles.heroBackdrop} aria-hidden="true">
          <div className={styles.heroKerb} />
          <div className={styles.heroSpotlight} />
        </div>

        <header className={styles.heroEyebrow}>
          <div className={styles.heroEyebrowLeft}>
            <span className={styles.kerbFlag} aria-hidden="true" />
            <span className={styles.eyebrowKicker}>{eyebrowTitle}</span>
            {item.seasonLabel && (
              <>
                <span className={styles.eyebrowSep} aria-hidden="true">
                  /
                </span>
                <span className={styles.eyebrowMeta}>{formatSeasonBanner(item.seasonLabel)}</span>
              </>
            )}
            {formattedDate && (
              <>
                <span className={styles.eyebrowSep} aria-hidden="true">
                  /
                </span>
                <time dateTime={isoDate} className={styles.eyebrowMeta}>
                  {formattedDate}
                </time>
              </>
            )}
          </div>

          <div className={styles.heroEyebrowRight}>
            {item.carClassName && (
              <Tooltip
                content={item.carClassHoverTitle ?? ''}
                disabled={!item.carClassHoverTitle}
                position="bottom"
                className={styles.classTooltipWrap}
              >
                <span
                  className={`${styles.classBadge} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
                  tabIndex={item.carClassHoverTitle ? 0 : undefined}
                >
                  <span
                    className={styles.classSwatch}
                    style={{ backgroundColor: classHex }}
                    aria-hidden="true"
                  />
                  {item.carClassName}
                </span>
              </Tooltip>
            )}
          </div>
        </header>

        <button
          type="button"
          className={styles.heroCardTrigger}
          onClick={() => onInspect(item)}
          aria-label={`Inspect trophy details for ${item.eventName}`}
        />

        <div className={styles.heroGrid}>
          <div className={styles.heroPedestal}>
            <div className={styles.heroHalo} aria-hidden="true" />
            <HeroMedallionBay item={item} iconStyle={iconStyle} />
            <div className={styles.pedestalBase} aria-hidden="true" />
          </div>

          <div className={styles.heroChronicle}>
            <div className={styles.awardRow}>
              <AwardBadges item={item} />
            </div>

            <h2 className={styles.heroTitle}>{item.eventName}</h2>

            <div className={styles.heroSubline}>
              {trackDisplay && <span className={styles.heroTrack}>{trackDisplay}</span>}
              {showSeriesSub && item.seriesName && (
                <>
                  <span className={styles.metaDot} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.heroSeries}>{item.seriesName}</span>
                </>
              )}
            </div>

            {item.teamName && (
              <div className={styles.heroTeam}>
                Entry: <strong>{item.teamName}</strong>
              </div>
            )}

            <div className={styles.crewBlock}>
              <div className={styles.crewLabel}>Team Crew</div>
              <DriverAvatarChips
                drivers={item.drivers}
                viewerCustomerId={viewerCustomerId}
                size="md"
              />
            </div>
          </div>

          <aside className={styles.heroTelemetry} aria-label="Race telemetry summary">
            <div className={styles.teleGrid}>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>FINISH</span>
                <span className={`${styles.teleVal} ${styles.teleAccent}`}>{finishVal}</span>
                <Tooltip
                  content={item.carClassHoverTitle ?? ''}
                  disabled={!item.carClassHoverTitle}
                  position="top"
                  className={styles.classTooltipWrap}
                >
                  <span
                    className={`${styles.teleSub} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
                    tabIndex={item.carClassHoverTitle ? 0 : undefined}
                  >
                    {item.carClassName || 'Class'}
                  </span>
                </Tooltip>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>SPLIT SOF</span>
                <span className={styles.teleVal}>{formatSof(item.strengthOfField)}</span>
                <span className={styles.teleSub}>Strength of Field</span>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>DURATION</span>
                <span className={styles.teleVal}>{durationLabel || '—'}</span>
                <span className={styles.teleSub}>{durationSub}</span>
              </div>
              <div className={styles.teleBox}>
                <span className={styles.teleLabel}>CLEAN RATE</span>
                <span className={`${styles.teleVal} ${item.dentistry ? styles.teleClean : ''}`}>
                  {cleanVal}
                </span>
                <span className={styles.teleSub}>{cleanSub}</span>
              </div>
            </div>
          </aside>
        </div>
      </article>
    </section>
  )
}

function TimelinePlaque({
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
  const classHex = getCarClassAccent(item.carClassName)
  const trackDisplay = item.trackConfig ? `${item.trackName} — ${item.trackConfig}` : item.trackName
  const formattedDate = formatRaceDate(item.startTime, timeZone)
  const isoDate = toIsoDate(item.startTime)
  const durationLabel = item.raceDurationMins ? formatTrophyDuration(item.raceDurationMins) : ''

  const plaqueClass = [
    styles.plaque,
    PLAQUE_TIER_CLASSES[item.primaryTier],
    item.isDual ? styles.plaqueDual : '',
    borderStyle === 'ornate' ? styles.ornateBorder : '',
  ]
    .filter(Boolean)
    .join(' ')

  const accentStyle: ClassAccentStyle = {
    '--hw-class-color': classHex,
  }

  return (
    <div className={styles.timelineItem}>
      <span className={styles.timelineTick} aria-hidden="true" />
      <article
        className={plaqueClass}
        style={accentStyle}
        data-trophy-kind={item.isDual ? 'dual' : item.primaryKind.toLowerCase()}
        data-trophy-tier={item.primaryTier.toLowerCase()}
      >
        <div className={styles.classBar} aria-hidden="true" />

        <button
          type="button"
          className={styles.plaqueCardTrigger}
          onClick={() => onInspect(item)}
          aria-label={`Inspect trophy details for ${item.eventName}`}
        />

        <div className={styles.plaqueInner}>
          <EmblemBay item={item} iconStyle={iconStyle} />

          <div className={styles.plaqueBody}>
            <div className={styles.plaqueTags}>
              {item.isMarquee && <span className={styles.marqueeTag}>Special Event</span>}
              <AwardBadges item={item} />
              {item.carClassName && (
                <Tooltip
                  content={item.carClassHoverTitle ?? ''}
                  disabled={!item.carClassHoverTitle}
                  position="bottom"
                  className={styles.classTooltipWrap}
                >
                  <span
                    className={`${styles.classBadge} ${styles.classBadgeSm} ${item.carClassHoverTitle ? styles.classTooltipTarget : ''}`}
                    tabIndex={item.carClassHoverTitle ? 0 : undefined}
                  >
                    <span
                      className={styles.classSwatch}
                      style={{ backgroundColor: classHex }}
                      aria-hidden="true"
                    />
                    {item.carClassName}
                  </span>
                </Tooltip>
              )}
              {durationLabel && <span className={styles.durationTag}>{durationLabel}</span>}
            </div>

            <h3 className={styles.plaqueTitle}>{item.eventName}</h3>

            <div className={styles.plaqueCircuit}>
              {trackDisplay && <span className={styles.plaqueTrack}>{trackDisplay}</span>}
              {item.teamName && (
                <>
                  <span className={styles.metaDot} aria-hidden="true">
                    ·
                  </span>
                  <span className={styles.plaqueTeam}>{item.teamName}</span>
                </>
              )}
            </div>

            <div className={styles.plaqueCrew}>
              <DriverAvatarChips
                drivers={item.drivers}
                viewerCustomerId={viewerCustomerId}
                size="md"
              />
            </div>
          </div>

          <div className={styles.plaqueTelemetry}>
            <div className={styles.plaqueStats}>
              {formattedDate && (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>DATE</span>
                  <time dateTime={isoDate} className={styles.plaqueStatV}>
                    {formattedDate}
                  </time>
                </div>
              )}
              {item.strengthOfField > 0 && (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>SOF</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>
                    {formatSof(item.strengthOfField)}
                  </span>
                </div>
              )}
              {item.dentistry ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>INCIDENTS</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono} ${styles.cleanText}`}>
                    {item.dentistry.award.incidents}x
                  </span>
                </div>
              ) : item.lapsComplete ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>LAPS</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>
                    {item.lapsComplete.toLocaleString('en-US')}
                  </span>
                </div>
              ) : durationLabel ? (
                <div className={styles.plaqueStat}>
                  <span className={styles.plaqueStatK}>DURATION</span>
                  <span className={`${styles.plaqueStatV} ${styles.mono}`}>{durationLabel}</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </article>
    </div>
  )
}

/**
 * Endurance Heritage Wall — Compact, scannable chronological season timeline below
 * a featured Special Event hero banner, sharing the Trophy Room's ornate/standard
 * medallions and progressive tier border styles.
 */
const SURFACE_CLASSES = {
  gradient: '',
  subtle: styles.surfaceSubtle,
  solid: styles.surfaceSolid,
  carbon: styles.surfaceCarbon,
} as const

export default function HeritageWallView({
  items,
  timeZone,
  viewerCustomerId,
  iconStyle,
  borderStyle,
  surfaceStyle = 'gradient',
  specialsLayout = 'hero-wide',
  onInspect,
}: TrophyRoomViewProps) {
  const surfaceClass = SURFACE_CLASSES[surfaceStyle]
  const showHero = specialsLayout === 'hero-wide' || specialsLayout === 'hero'
  const heroItem = useMemo(() => (showHero ? selectHeroItem(items) : null), [items, showHero])

  const timelineItems = useMemo(
    () => (heroItem ? items.filter((item) => item.itemId !== heroItem.itemId) : items),
    [heroItem, items]
  )

  const seasonGroups = useMemo(
    () => groupTrophyDisplayItemsBySeason(timelineItems),
    [timelineItems]
  )

  if (items.length === 0) {
    return (
      <div
        className={`${styles.wall} ${surfaceClass}`}
        data-view-concept="wall"
        data-surface={surfaceStyle}
      >
        <section className={styles.empty} aria-label="Empty Heritage Wall">
          <div className={styles.emptyEmblems} aria-hidden="true">
            <PodiumMedallionSvg
              tier="GOLD"
              position={1}
              iconStyle={iconStyle}
              className={styles.crestPlaque}
            />
            <DentistryMedallionSvg
              tier="GOLD"
              iconStyle={iconStyle}
              className={styles.crestPlaque}
            />
          </div>
          <h2 className={styles.emptyTitle}>No endurance honors match this view</h2>
          <p className={styles.emptyCopy}>
            Adjust the active filters to explore the Endurance Heritage Wall. Podium trophies
            celebrate P1–P3 class finishes, and {DENTISTRY_AWARD_EXPLANATION}
          </p>
        </section>
      </div>
    )
  }

  return (
    <div
      className={`${styles.wall} ${surfaceClass}`}
      data-view-concept="wall"
      data-surface={surfaceStyle}
    >
      {heroItem && (
        <MarqueeHeroBanner
          item={heroItem}
          timeZone={timeZone}
          viewerCustomerId={viewerCustomerId}
          iconStyle={iconStyle}
          borderStyle={borderStyle}
          onInspect={onInspect}
        />
      )}

      {seasonGroups.length > 0 && (
        <section
          className={styles.timelineSection}
          aria-label="Chronological Season Heritage Timeline"
        >
          <div className={styles.timelineRail} aria-hidden="true" />
          {seasonGroups.map((group) => (
            <div key={group.seasonLabel} className={styles.seasonGroup}>
              <header className={styles.seasonHeader}>
                <span className={styles.seasonNode} aria-hidden="true" />
                <h2 className={styles.seasonTitle}>{formatSeasonBanner(group.seasonLabel)}</h2>
                <span className={styles.seasonRule} aria-hidden="true" />
                <span className={styles.seasonCount}>
                  {group.items.length} {group.items.length === 1 ? 'Honor' : 'Honors'}
                </span>
              </header>

              <div className={styles.seasonPlaques}>
                {group.items.map((item) => (
                  <TimelinePlaque
                    key={item.itemId}
                    item={item}
                    timeZone={timeZone}
                    viewerCustomerId={viewerCustomerId}
                    iconStyle={iconStyle}
                    borderStyle={borderStyle}
                    onInspect={onInspect}
                  />
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
