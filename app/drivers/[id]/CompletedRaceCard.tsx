'use client'

import { useId } from 'react'
import Link from 'next/link'
import {
  Award,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Info,
  Sparkles,
  Trophy,
  User,
} from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import Tooltip from '@/components/Tooltip'
import type { DriverHubCompletedEntry, DriverHubFinishTile } from '@/lib/driver-hub-utils'
import { getRegistrationOutcomeMeta, type RegistrationRowOutcome } from '@/lib/registration-filters'
import type { TrophyTier } from '@/lib/trophy-utils'
import styles from './driver-hub.module.css'

const COMPACT_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
}

const FULL_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const TIER_LABELS: Record<TrophyTier, string> = {
  GOLD: 'Gold',
  SILVER: 'Silver',
  BRONZE: 'Bronze',
}

export interface CompletedRaceCardProps {
  entry: DriverHubCompletedEntry
  isExpanded: boolean
  onToggleExpand: () => void
  clubName?: string | null
  isOwnProfile: boolean
}

export function isCompletedEntryExpandable(entry: DriverHubCompletedEntry): boolean {
  return (
    entry.outcome === 'VERIFIED' ||
    entry.outcome === 'SOLO_RACE' ||
    entry.outcome === 'NO_SRG_TEAMMATE' ||
    entry.subsessionId !== null ||
    entry.raceResultId !== null
  )
}

function getFinishTileClass(tone: DriverHubFinishTile['tone']): string {
  switch (tone) {
    case 'gold':
      return styles.finishGold
    case 'silver':
      return styles.finishSilver
    case 'bronze':
      return styles.finishBronze
    case 'warning':
      return styles.finishWarning
    case 'danger':
      return styles.finishDanger
    case 'pending':
      return styles.finishPending
    case 'muted':
      return styles.finishMuted
    case 'neutral':
      return styles.finishNeutral
  }
}

function getCardRailClass(entry: DriverHubCompletedEntry): string {
  if (entry.podiumTier === 'GOLD' || entry.finishTile.tone === 'gold') return styles.railGold
  if (entry.podiumTier === 'SILVER' || entry.finishTile.tone === 'silver') return styles.railSilver
  if (entry.podiumTier === 'BRONZE' || entry.finishTile.tone === 'bronze') return styles.railBronze
  if (entry.finishTile.tone === 'danger') return styles.railDanger
  if (entry.outcome === 'VERIFIED') return styles.railEmerald
  if (entry.outcome === 'PENDING_SYNC') return styles.railBlue
  return styles.railMuted
}

function getTierPillClass(tier: TrophyTier): string {
  switch (tier) {
    case 'GOLD':
      return styles.pillAmber
    case 'SILVER':
      return styles.pillSilver
    case 'BRONZE':
      return styles.pillBronze
  }
}

function renderOutcomeIcon(outcome: Exclude<RegistrationRowOutcome, 'UPCOMING'>) {
  switch (outcome) {
    case 'VERIFIED':
      return <CheckCircle2 size={12} aria-hidden="true" />
    case 'SOLO_RACE':
      return <User size={12} aria-hidden="true" />
    case 'NO_SRG_TEAMMATE':
      return <Info size={12} aria-hidden="true" />
    case 'DNS':
      return <CalendarOff size={12} aria-hidden="true" />
    case 'PENDING_SYNC':
      return <Clock size={12} aria-hidden="true" />
  }
}

function getOutcomeBadgeClass(tone: ReturnType<typeof getRegistrationOutcomeMeta>['tone']): string {
  switch (tone) {
    case 'verified':
      return styles.outcomeVerified
    case 'non-qualifying':
      return styles.outcomeNonQualifying
    case 'pending':
      return styles.outcomePending
    case 'muted':
      return styles.outcomeMuted
  }
}

export default function CompletedRaceCard({
  entry,
  isExpanded,
  onToggleExpand,
  clubName,
  isOwnProfile,
}: CompletedRaceCardProps) {
  const drawerId = useId()
  const classTooltipId = useId()
  const outcomeTooltipId = useId()
  const canExpand = isCompletedEntryExpandable(entry)
  const normalizedClubName = clubName?.trim() || null

  const outcomeMeta = getRegistrationOutcomeMeta(entry.outcome, {
    teamSwapped: entry.teamSwapped,
    teamResolvedFromUnassigned: entry.teamResolvedFromUnassigned,
    registeredTeamName: entry.registeredTeamName,
    verifiedTeamName: entry.teamDisplayName,
    timeslotSwapped: entry.timeslotSwapped,
    collapsedBackupCount: entry.collapsedBackupCount,
    withinSyncWindow: entry.withinSyncWindow,
    clubName: normalizedClubName,
  })

  const trackLabel = entry.trackConfig
    ? `${entry.trackName} (${entry.trackConfig})`
    : entry.trackName

  const linkageSummary =
    entry.entrySource === 'REGISTERED'
      ? entry.timeslotSwapped
        ? 'Linked to planner registration (raced in a different timeslot than originally registered)'
        : entry.teamSwapped && entry.registeredTeamName
          ? `Linked to planner registration (swapped from ${entry.registeredTeamName} to ${entry.teamDisplayName} in official results)`
          : entry.teamResolvedFromUnassigned
            ? `Linked to planner registration (resolved to ${entry.teamDisplayName} in official results)`
            : 'Linked to planner registration'
      : entry.resultSource === 'ADMIN_IMPORT'
        ? 'Spontaneous iRacing result (admin import — no prior planner signup)'
        : 'Spontaneous iRacing run (no prior planner signup)'

  return (
    <article
      className={`${styles.completedCard} ${getCardRailClass(entry)} ${
        canExpand && isExpanded ? styles.completedCardOpen : ''
      }`}
      data-testid="completed-race-card"
      data-event-name={entry.eventName}
      data-outcome={entry.outcome}
      data-source={entry.entrySource}
    >
      <div className={styles.completedRow}>
        <div className={styles.completedDateCol}>
          <FormattedDate date={entry.sortTime} format={COMPACT_DATE_FORMAT} hideTimezone />
        </div>

        <div
          className={`${styles.finishTile} ${getFinishTileClass(entry.finishTile.tone)}`}
          data-testid="finish-tile"
        >
          {entry.finishTile.label}
        </div>

        <div className={styles.completedMain}>
          <div className={styles.completedLine1}>
            <span className={styles.completedMobileDate}>
              <FormattedDate date={entry.sortTime} format={COMPACT_DATE_FORMAT} hideTimezone />
            </span>

            {entry.eventId ? (
              <Link
                href={`/events?eventId=${entry.eventId}`}
                className={styles.completedEventTitle}
              >
                {entry.eventName}
              </Link>
            ) : (
              <span className={styles.completedEventTitle}>{entry.eventName}</span>
            )}

            <span
              className={`${styles.sourceTag} ${
                entry.entrySource === 'REGISTERED'
                  ? styles.sourceRegistered
                  : styles.sourceSpontaneous
              }`}
            >
              {entry.entrySource === 'REGISTERED' ? 'Registered' : 'Spontaneous'}
            </span>

            {entry.isBackupSlot && (
              <span className={`${styles.pill} ${styles.pillSlate}`}>Backup Slot</span>
            )}
          </div>

          <div className={styles.completedLine2}>
            <span className={styles.completedTrack}>{trackLabel}</span>

            <Tooltip
              id={classTooltipId}
              content={entry.carClassHoverTitle ?? ''}
              disabled={!entry.carClassHoverTitle}
              position="bottom"
            >
              <span
                className={`${styles.classPill} ${entry.carClassHoverTitle ? styles.classPillAliased : ''}`}
                tabIndex={entry.carClassHoverTitle ? 0 : undefined}
                aria-describedby={entry.carClassHoverTitle ? classTooltipId : undefined}
              >
                {entry.carClassName}
              </span>
            </Tooltip>

            <span className={styles.teamTag}>
              <span>{entry.teamDisplayName}</span>
              {entry.teamSwapped && entry.registeredTeamName && (
                <span className={styles.swapNote}>(from {entry.registeredTeamName})</span>
              )}
            </span>

            {entry.collapsedBackupCount > 0 && (
              <span className={styles.backupChip}>
                +{entry.collapsedBackupCount} backup{' '}
                {entry.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'} collapsed
              </span>
            )}
          </div>
        </div>

        <div className={styles.completedRight}>
          <div className={styles.completedBadges}>
            <Tooltip
              id={outcomeTooltipId}
              content={outcomeMeta.tooltip}
              position="bottom"
              multiline
              className={styles.outcomeTooltipWrap}
            >
              <span
                className={`${styles.outcomeBadge} ${getOutcomeBadgeClass(outcomeMeta.tone)}`}
                tabIndex={0}
                aria-describedby={outcomeTooltipId}
              >
                {renderOutcomeIcon(entry.outcome)}
                {outcomeMeta.label}
              </span>
            </Tooltip>

            {entry.podiumTier && (
              <span className={`${styles.pill} ${getTierPillClass(entry.podiumTier)}`}>
                <Trophy size={11} aria-hidden="true" />
                {TIER_LABELS[entry.podiumTier]} Podium
              </span>
            )}

            {entry.dentistryAward && (
              <span className={`${styles.pill} ${getTierPillClass(entry.dentistryAward.tier)}`}>
                <Sparkles size={11} aria-hidden="true" />
                {TIER_LABELS[entry.dentistryAward.tier]} Dentistry
              </span>
            )}
          </div>

          {canExpand && (
            <button
              type="button"
              className={`${styles.detailsBtn} ${isExpanded ? styles.detailsBtnOpen : ''}`}
              aria-expanded={isExpanded}
              aria-controls={drawerId}
              onClick={onToggleExpand}
            >
              {isExpanded ? (
                <>
                  Hide
                  <ChevronUp size={13} aria-hidden="true" />
                </>
              ) : (
                <>
                  Details
                  <ChevronDown size={13} aria-hidden="true" />
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {canExpand && isExpanded && (
        <div
          id={drawerId}
          role="region"
          className={styles.drawer}
          data-testid="completed-telemetry-drawer"
          aria-label={`Race telemetry for ${entry.eventName}`}
        >
          <div className={styles.drawerStatsGrid}>
            <div className={styles.drawerStat}>
              <div className={styles.drawerStatLabel}>Strength of Field</div>
              <div className={styles.drawerStatVal}>
                {entry.strengthOfField !== null
                  ? `${entry.strengthOfField.toLocaleString('en-US')} SOF`
                  : '—'}
              </div>
            </div>

            <div className={styles.drawerStat}>
              <div className={styles.drawerStatLabel}>Laps Completed</div>
              <div className={styles.drawerStatVal}>
                {entry.lapsComplete !== null ? entry.lapsComplete.toLocaleString('en-US') : '—'}
              </div>
            </div>

            <div className={styles.drawerStat}>
              <div className={styles.drawerStatLabel}>Incidents</div>
              <div className={styles.drawerStatVal}>
                {entry.incidents !== null ? `${entry.incidents}x` : '—'}
              </div>
            </div>

            <div className={styles.drawerStat}>
              <div className={styles.drawerStatLabel}>Clean Rate</div>
              <div
                className={`${styles.drawerStatVal} ${
                  entry.dentistryAward ? styles.drawerStatClean : ''
                }`}
              >
                {entry.incidentsPerHour !== null ? `${entry.incidentsPerHour.toFixed(2)}x/hr` : '—'}
              </div>
            </div>
          </div>

          {entry.drivers.length > 0 && (
            <div>
              <h4 className={styles.drawerSectionHeading}>
                Crew &amp; Stint Telemetry ({entry.drivers.length}{' '}
                {entry.drivers.length === 1 ? 'driver' : 'drivers'})
              </h4>
              <ul className={styles.stintsGrid}>
                {entry.drivers.map((driver) => (
                  <li key={`${driver.custId}-${driver.name}`} className={styles.stintRow}>
                    <div className={styles.stintDriver}>
                      <span className={styles.stintName}>{driver.name}</span>
                      {driver.isTargetDriver && isOwnProfile && (
                        <span className={styles.youTag}>You</span>
                      )}
                    </div>
                    <div className={styles.stintMetrics}>
                      <span>{driver.lapsComplete} laps</span>
                      <span>{driver.incidents}x</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={styles.drawerProvenance}>
            <span>{linkageSummary}</span>
            <span>
              <FormattedDate date={entry.sortTime} format={FULL_TIME_FORMAT} />
            </span>
          </div>

          {entry.collapsedBackupCount > 0 && entry.collapsedBackupTimes.length > 0 && (
            <div className={styles.drawerProvenance}>
              <span>
                Collapsed backup {entry.collapsedBackupCount === 1 ? 'timeslot' : 'timeslots'}:{' '}
                {entry.collapsedBackupTimes.map((bt, idx) => (
                  <span key={`${entry.key}-bt-${idx}`}>
                    {idx > 0 ? ', ' : ''}
                    <FormattedDate date={bt} format={FULL_TIME_FORMAT} />
                  </span>
                ))}
              </span>
            </div>
          )}

          <div className={styles.drawerFooter}>
            <div className={styles.drawerLinks}>
              {entry.eventId && (
                <Link href={`/events?eventId=${entry.eventId}`} className={styles.externalLinkBtn}>
                  Event Details
                </Link>
              )}

              {entry.iRacingResultUrl && (
                <a
                  href={entry.iRacingResultUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${styles.externalLinkBtn} ${styles.externalLinkCyan}`}
                >
                  iRacing Result
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              )}

              {entry.trophyRoomHref && (
                <Link
                  href={entry.trophyRoomHref}
                  className={`${styles.externalLinkBtn} ${styles.externalLinkIndigo}`}
                >
                  <Award size={12} aria-hidden="true" />
                  Trophy Room
                </Link>
              )}
            </div>

            {(entry.isDisqualified || entry.isFinished === false) && (
              <span className={styles.drawerReasonNote}>
                {entry.isDisqualified
                  ? `Disqualified${entry.reasonOut ? ` · ${entry.reasonOut}` : ''}`
                  : `Did Not Finish${entry.reasonOut ? ` · ${entry.reasonOut}` : ''}`}
              </span>
            )}
          </div>
        </div>
      )}
    </article>
  )
}
