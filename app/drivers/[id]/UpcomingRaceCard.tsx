'use client'

import { useId } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import {
  AlertTriangle,
  Clock,
  ExternalLink,
  Lock,
  MapPin,
  MessageSquare,
  ShieldAlert,
  UserX,
  Users,
} from 'lucide-react'
import AddToCalendarButton from '@/components/AddToCalendarButton'
import DropRegistrationButton from '@/components/DropRegistrationButton'
import EditableCarClass from '@/components/EditableCarClass'
import EditableRaceTime from '@/components/EditableRaceTime'
import FormattedDate from '@/components/FormattedDate'
import OverlapWarningBanner from '@/components/OverlapWarningBanner'
import Tooltip from '@/components/Tooltip'
import type {
  DriverHubReadinessWarning,
  DriverHubUpcomingEntry,
  DriverHubUpcomingStatus,
} from '@/lib/driver-hub-utils'
import { getDriverInitials } from '@/lib/hall-of-fame-utils'
import { formatTrophyDuration } from '@/lib/trophy-utils'
import styles from './driver-hub.module.css'

const UPCOMING_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

export interface UpcomingRaceCardProps {
  entry: DriverHubUpcomingEntry
  canEdit: boolean
  isOwnProfile: boolean
  appBaseUrl: string
  discordGuildId?: string
}

function getStatusClasses(status: DriverHubUpcomingStatus): { rail: string; pill: string } {
  switch (status) {
    case 'CONFIRMED':
      return { rail: styles.railEmerald, pill: styles.pillEmerald }
    case 'FORMING':
      return { rail: styles.railBlue, pill: styles.pillBlue }
    case 'BACKUP':
      return { rail: styles.railMuted, pill: styles.pillSlate }
  }
}

function getRulesetPillClass(tone: NonNullable<DriverHubUpcomingEntry['ruleset']>['tone']): string {
  switch (tone) {
    case 'accent':
      return styles.pillViolet
    case 'warning':
      return styles.pillAmber
    case 'info':
      return styles.pillCyan
    case 'default':
    case 'muted':
      return styles.pillSlate
  }
}

function renderReadinessIcon(code: DriverHubReadinessWarning['code']) {
  switch (code) {
    case 'MISSING_TEAM_MEMBERSHIP':
      return <UserX size={15} className={styles.readinessIcon} aria-hidden="true" />
    case 'NOT_QUALIFIED_LICENSE':
      return <ShieldAlert size={15} className={styles.readinessIcon} aria-hidden="true" />
    case 'LOW_SAFETY_RATING':
      return <AlertTriangle size={15} className={styles.readinessIcon} aria-hidden="true" />
  }
}

export default function UpcomingRaceCard({
  entry,
  canEdit,
  isOwnProfile,
  appBaseUrl,
  discordGuildId,
}: UpcomingRaceCardProps) {
  const readonlyClassTooltipId = useId()
  const lockedSlotTooltipId = useId()
  const lockedClassTooltipId = useId()

  const { rail, pill } = getStatusClasses(entry.status)
  const trackLabel = entry.trackConfig
    ? `${entry.trackName} — ${entry.trackConfig}`
    : entry.trackName

  const lockedClassTooltip = entry.carClassHoverTitle
    ? `${entry.carClassHoverTitle} — Teams Assigned, contact an admin to change`
    : 'Teams Assigned, contact an admin to change'

  return (
    <article
      className={`${styles.upcomingCard} ${rail}`}
      data-testid="upcoming-race-card"
      data-event-name={entry.eventName}
    >
      <div className={styles.upcomingHead}>
        <div className={styles.upcomingTitleBlock}>
          <div className={styles.upcomingMetaRow}>
            <span className={`${styles.pill} ${pill}`}>{entry.statusLabel}</span>
            {entry.ruleset && (
              <span
                className={`${styles.pill} ${getRulesetPillClass(entry.ruleset.tone)}`}
                title={entry.ruleset.summary}
              >
                {entry.ruleset.shortLabel}
              </span>
            )}
            {entry.durationMins !== null && (
              <span className={`${styles.pill} ${styles.pillSlate}`}>
                {formatTrophyDuration(entry.durationMins)}
              </span>
            )}
          </div>

          <Link href={`/events?eventId=${entry.eventId}`} className={styles.upcomingTitleLink}>
            {entry.eventName}
          </Link>

          <p className={styles.upcomingTrack}>
            <MapPin size={13} aria-hidden="true" />
            <span>{trackLabel}</span>
          </p>
        </div>

        <div className={styles.upcomingSummaryPills}>
          <span className={styles.timeChip}>
            <Clock size={13} aria-hidden="true" />
            <FormattedDate date={entry.startTime} format={UPCOMING_DATE_FORMAT} />
          </span>

          {!canEdit && (
            <Tooltip
              id={readonlyClassTooltipId}
              content={entry.carClassHoverTitle ?? ''}
              disabled={!entry.carClassHoverTitle}
              position="bottom"
            >
              <span
                className={`${styles.classPill} ${entry.carClassHoverTitle ? styles.classPillAliased : ''}`}
                tabIndex={entry.carClassHoverTitle ? 0 : undefined}
                aria-describedby={entry.carClassHoverTitle ? readonlyClassTooltipId : undefined}
              >
                {entry.carClassName}
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {entry.overlaps.length > 0 && (
        <OverlapWarningBanner
          overlappingRaces={entry.overlaps}
          variant="registered"
          className={styles.overlapBanner}
        />
      )}

      {entry.readinessWarnings.length > 0 && (
        <div className={styles.warningsStack} aria-label="Pre-race readiness warnings">
          {entry.readinessWarnings.map((warning) => (
            <div
              key={warning.code}
              role="status"
              data-warning-code={warning.code}
              className={`${styles.readinessBanner} ${
                warning.severity === 'error' ? styles.readinessError : styles.readinessWarning
              }`}
            >
              {renderReadinessIcon(warning.code)}
              <div className={styles.readinessText}>
                <span className={styles.readinessLabel}>{warning.label}:</span>
                <span>{warning.message}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={styles.upcomingTeamRow}>
        <div className={styles.teamCrewGroup}>
          {entry.team ? (
            <>
              <span className={styles.teamBadge}>
                <Users size={13} aria-hidden="true" />
                {entry.team.name}
              </span>
              {entry.team.crew.length > 0 && (
                <ul className={styles.crewList} aria-label="Assigned crew">
                  {entry.team.crew.map((member) => (
                    <li key={member.id} className={styles.crewChip}>
                      {member.image ? (
                        <Image
                          src={member.image}
                          alt={member.name}
                          width={18}
                          height={18}
                          className={styles.crewAvatar}
                        />
                      ) : (
                        <span className={styles.crewAvatarFallback} aria-hidden="true">
                          {getDriverInitials(member.name)}
                        </span>
                      )}
                      <span>{member.name}</span>
                      {member.isTargetDriver && isOwnProfile && (
                        <span className={styles.youTag}>You</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <span className={`${styles.teamBadge} ${styles.teamBadgeUnassigned}`}>
              Team Unassigned
            </span>
          )}
        </div>

        {(entry.iracePlanUrl || entry.discordThreadHref) && (
          <div className={styles.externalLinksGroup}>
            {entry.iracePlanUrl && (
              <a
                href={entry.iracePlanUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`${styles.externalLinkBtn} ${styles.externalLinkCyan}`}
              >
                iRacePlan
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
            {entry.discordThreadHref && (
              <a
                href={entry.discordThreadHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`${styles.externalLinkBtn} ${styles.externalLinkIndigo}`}
              >
                <MessageSquare size={12} aria-hidden="true" />
                Team Thread
              </a>
            )}
          </div>
        )}
      </div>

      {canEdit && (
        <div className={styles.controlsRow} data-testid="upcoming-self-service-controls">
          <div className={styles.editableInputs}>
            <Tooltip
              id={lockedSlotTooltipId}
              content="Teams Assigned, contact an admin to change"
              position="bottom"
              disabled={!entry.teamsAssigned}
            >
              <div
                className={`${styles.controlChip} ${
                  entry.teamsAssigned ? styles.controlChipLocked : ''
                }`}
                tabIndex={entry.teamsAssigned ? 0 : undefined}
                aria-describedby={entry.teamsAssigned ? lockedSlotTooltipId : undefined}
                data-control="race-time"
              >
                <span className={styles.controlChipLabel}>Slot</span>
                {entry.teamsAssigned && (
                  <Lock size={12} className={styles.lockIcon} aria-hidden="true" />
                )}
                <EditableRaceTime
                  registrationId={entry.registrationId}
                  currentRaceId={entry.raceId}
                  currentRaceStartTime={entry.startTime}
                  availableRaces={entry.availableRaces}
                  readOnly={entry.teamsAssigned}
                />
              </div>
            </Tooltip>

            <Tooltip
              id={lockedClassTooltipId}
              content={lockedClassTooltip}
              position="bottom"
              multiline={Boolean(entry.carClassHoverTitle)}
              disabled={!entry.teamsAssigned}
            >
              <div
                className={`${styles.controlChip} ${
                  entry.teamsAssigned ? styles.controlChipLocked : ''
                }`}
                tabIndex={entry.teamsAssigned ? 0 : undefined}
                aria-describedby={entry.teamsAssigned ? lockedClassTooltipId : undefined}
                data-control="car-class"
              >
                <span className={styles.controlChipLabel}>Class</span>
                {entry.teamsAssigned && (
                  <Lock size={12} className={styles.lockIcon} aria-hidden="true" />
                )}
                <EditableCarClass
                  registrationId={entry.registrationId}
                  currentCarClassId={entry.carClassId}
                  currentCarClassShortName={entry.carClassName}
                  currentCarClassHoverTitle={
                    entry.teamsAssigned ? null : (entry.carClassHoverTitle ?? null)
                  }
                  carClasses={entry.availableCarClasses}
                  readOnly={entry.teamsAssigned}
                  showLabel={false}
                  variant="table"
                />
              </div>
            </Tooltip>
          </div>

          <div className={styles.selfServiceActions}>
            <AddToCalendarButton
              raceId={entry.raceId}
              startTime={entry.startTime}
              endTime={entry.endTime}
              eventId={entry.eventId}
              eventName={entry.eventName}
              track={entry.trackName}
              trackConfig={entry.trackConfig}
              discordTeamsThreadId={entry.discordTeamsThreadId}
              discordGuildId={discordGuildId}
              appBaseUrl={appBaseUrl}
              durationMins={entry.durationMins}
              tempValue={entry.tempValue}
              tempUnits={entry.tempUnits}
              relHumidity={entry.relHumidity}
              carClasses={entry.availableCarClasses}
            />
            <DropRegistrationButton
              registrationId={entry.registrationId}
              isAssignedToTeam={Boolean(entry.team)}
            />
          </div>
        </div>
      )}
    </article>
  )
}
