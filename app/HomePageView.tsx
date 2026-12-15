'use client'

import { useId, useMemo } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CalendarCheck,
  Clock,
  ExternalLink,
  Flag,
  MapPin,
  MessageSquare,
  Pin,
  Trophy,
  Users,
  X,
} from 'lucide-react'
import FormattedDate from '@/components/FormattedDate'
import Tooltip from '@/components/Tooltip'
import { getDriverInitials } from '@/lib/hall-of-fame-utils'
import type {
  HomeNextUpItem,
  HomeOpenSignupItem,
  HomePinnedEventItem,
  HomeRecentHonorItem,
  HomeRulesetBadge,
  HomeScheduleItem,
  HomeViewerHofStanding,
} from '@/lib/home-page-utils'
import { formatTrophyDuration, type TrophyTier } from '@/lib/trophy-utils'
import { useDismissedPinnedEvents } from '@/lib/use-dismissed-pinned-events'
import styles from './home.module.css'

const HERO_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

const COMPACT_DATE_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
}

export interface HomePageViewProps {
  userId: string
  userName: string | null
  clubName?: string | null
  pinnedEvents?: HomePinnedEventItem[]
  nextUp: HomeNextUpItem | null
  scheduleItems: HomeScheduleItem[]
  openSignups: HomeOpenSignupItem[]
  recentHonors: HomeRecentHonorItem[]
  hofStanding: HomeViewerHofStanding | null
}

function getRulesetToneClass(tone: HomeRulesetBadge['tone']): string {
  switch (tone) {
    case 'accent':
      return styles.rulesetAccent
    case 'warning':
      return styles.rulesetWarning
    case 'info':
      return styles.rulesetInfo
    default:
      return styles.rulesetDefault
  }
}

function getTierClass(tier: TrophyTier): string {
  switch (tier) {
    case 'GOLD':
      return styles.tierGold
    case 'SILVER':
      return styles.tierSilver
    case 'BRONZE':
      return styles.tierBronze
  }
}

const SCHEDULE_CARD_TOOLTIP =
  'Your next upcoming race registrations, team assignments, and any overlapping race warnings.'

const OPEN_SIGNUPS_CARD_TOOLTIP =
  'Soonest upcoming community events accepting driver signups, with current driver counts.'

function CardInfoTooltip({
  label,
  content,
  alignEnd = false,
}: {
  label: string
  content: string
  alignEnd?: boolean
}) {
  const tooltipId = useId()
  const wrapperClass = alignEnd
    ? `${styles.cardInfoTooltip} ${styles.cardInfoTooltipEnd}`
    : styles.cardInfoTooltip

  return (
    <Tooltip id={tooltipId} content={content} multiline className={wrapperClass}>
      <span
        role="img"
        tabIndex={0}
        className={styles.cardInfoTrigger}
        aria-label={`About ${label}`}
        aria-describedby={tooltipId}
      >
        ?
      </span>
    </Tooltip>
  )
}

export default function HomePageView({
  userId,
  userName,
  clubName,
  pinnedEvents = [],
  nextUp,
  scheduleItems,
  openSignups,
  recentHonors,
  hofStanding,
}: HomePageViewProps) {
  const { isDismissed, dismiss } = useDismissedPinnedEvents()
  const visiblePinnedEvents = useMemo(
    () => pinnedEvents.filter((event) => !isDismissed(event.eventId)),
    [pinnedEvents, isDismissed]
  )
  const nextCommunityEvent = openSignups[0] ?? null
  const driverHubHref = `/drivers/${encodeURIComponent(userId)}`
  const scheduledRegistrationsHref = `${driverHubHref}?tab=scheduled`
  const completedRegistrationsHref = `${driverHubHref}?tab=completed`
  const displayName = userName?.trim() || null
  const normalizedClubName = clubName?.trim() || null
  const honorsHeading = normalizedClubName
    ? `Latest ${normalizedClubName} Honors`
    : 'Latest Team Honors'
  const honorsTooltip = normalizedClubName
    ? `Most recent ${normalizedClubName} podium finishes and Dentistry Awards from synced race results.`
    : 'Most recent club podium finishes and Dentistry Awards from synced race results.'

  return (
    <div className={styles.container}>
      <div className={styles.inner}>
        <header className={styles.header}>
          <div className={styles.titleGroup}>
            <div className={styles.titleRow}>
              <Flag size={26} className={styles.titleIcon} aria-hidden="true" />
              <h1 className={styles.title}>Pit Wall</h1>
            </div>
            <p className={styles.subtitle}>
              {displayName ? `Welcome back, ${displayName}. ` : ''}
              Your upcoming races, open community signups, and{' '}
              {normalizedClubName ? `latest ${normalizedClubName} honors` : 'latest team honors'}.
            </p>
          </div>

          <div className={styles.headerActions}>
            <Link href="/events" className={styles.headerActionPrimary}>
              <Calendar size={15} aria-hidden="true" />
              Browse Events
            </Link>
            <Link href={driverHubHref} className={styles.headerActionSecondary}>
              <CalendarCheck size={15} aria-hidden="true" />
              Driver Hub
            </Link>
          </div>
        </header>

        {visiblePinnedEvents.length > 0 && (
          <section className={styles.pinnedSection} aria-label="Pinned Events">
            <ul
              className={visiblePinnedEvents.length === 1 ? styles.pinnedSingle : styles.pinnedGrid}
            >
              {visiblePinnedEvents.map((event) => (
                <li
                  key={event.eventId}
                  className={`${styles.pinnedCard} ${
                    visiblePinnedEvents.length === 1 ? styles.pinnedCardBanner : ''
                  }`}
                >
                  <div className={styles.pinnedCardTopBar}>
                    <div className={styles.pinnedBadgeGroup}>
                      <span className={styles.pinnedBadge}>
                        <Pin size={12} aria-hidden="true" />
                        Pinned
                      </span>{' '}
                      <span
                        className={`${styles.countdownPill} ${styles.pinnedCountdownPill} ${
                          event.isLive
                            ? styles.countdownPillLive
                            : event.countdownLabel === 'Starting soon'
                              ? styles.countdownPillSoon
                              : ''
                        }`}
                      >
                        {event.isLive && <span className={styles.liveDot} aria-hidden="true" />}
                        {event.countdownLabel}
                      </span>
                      {event.ruleset && (
                        <>
                          {' '}
                          <span
                            className={`${styles.rulesetPill} ${getRulesetToneClass(event.ruleset.tone)}`}
                            title={event.ruleset.summary}
                          >
                            {event.ruleset.shortLabel}
                          </span>
                        </>
                      )}
                      {event.isSignedUp && (
                        <>
                          {' '}
                          <span className={`${styles.statusPill} ${styles.statusSignedUp}`}>
                            Signed up
                          </span>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      className={styles.pinnedDismissBtn}
                      onClick={() => dismiss(event.eventId)}
                      aria-label={`Dismiss ${event.eventName}`}
                      title="Dismiss pinned event"
                    >
                      <X size={14} aria-hidden="true" />
                      <span className={styles.pinnedDismissText}>Dismiss</span>
                    </button>
                  </div>

                  <div className={styles.pinnedCardContent}>
                    <div className={styles.pinnedCardBody}>
                      <Link href={event.eventHref} className={styles.pinnedEventTitle}>
                        {event.eventName}
                      </Link>
                      <div className={styles.pinnedMetaRow}>
                        <span className={styles.pinnedMetaItem}>
                          <MapPin size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                          <span>
                            {event.track}
                            {event.trackConfig ? ` — ${event.trackConfig}` : ''}
                          </span>
                        </span>
                        <span className={styles.pinnedMetaItem}>
                          <Clock size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                          <FormattedDate date={event.startTime} format={COMPACT_DATE_FORMAT} />
                        </span>
                        <span className={styles.pinnedMetaItem}>
                          <Users size={13} className={styles.pinnedMetaIcon} aria-hidden="true" />
                          <span>{event.driverCountLabel}</span>
                        </span>
                      </div>
                      {event.pinNote && <p className={styles.pinnedNote}>{event.pinNote}</p>}
                    </div>

                    <div className={styles.pinnedCardFooter}>
                      <Link href={event.eventHref} className={styles.pinnedDetailsLink}>
                        Event Details
                        <ArrowRight size={13} aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={styles.heroSection} aria-label="Next Up">
          {nextUp ? (
            <>
              <div className={styles.heroTopBar}>
                <div className={styles.heroEyebrowGroup}>
                  <span className={styles.heroEyebrow}>Next Up</span>{' '}
                  <span
                    className={`${styles.countdownPill} ${
                      nextUp.isLive
                        ? styles.countdownPillLive
                        : nextUp.countdownLabel === 'Starting soon'
                          ? styles.countdownPillSoon
                          : ''
                    }`}
                  >
                    {nextUp.isLive && <span className={styles.liveDot} aria-hidden="true" />}
                    {nextUp.countdownLabel}
                  </span>
                  {nextUp.ruleset && (
                    <>
                      {' '}
                      <span
                        className={`${styles.rulesetPill} ${getRulesetToneClass(nextUp.ruleset.tone)}`}
                        title={nextUp.ruleset.summary}
                      >
                        {nextUp.ruleset.shortLabel}
                      </span>
                    </>
                  )}
                </div>
                <div className={styles.heroClassGroup}>
                  <span className={styles.heroClassLabel}>Class</span>{' '}
                  <Tooltip
                    content={nextUp.carClassHoverTitle ?? ''}
                    disabled={!nextUp.carClassHoverTitle}
                  >
                    <span
                      className={styles.classChip}
                      tabIndex={nextUp.carClassHoverTitle ? 0 : undefined}
                    >
                      {nextUp.carClassName}
                    </span>
                  </Tooltip>
                </div>
              </div>

              <div className={styles.heroGrid}>
                <div className={styles.heroMain}>
                  <div>
                    <h2 className={styles.heroTitle}>{nextUp.eventName}</h2>
                    <div className={styles.heroMetaRow}>
                      <span className={styles.heroMetaItem}>
                        <MapPin size={15} className={styles.metaIcon} aria-hidden="true" />
                        <span>
                          {nextUp.track}
                          {nextUp.trackConfig ? ` — ${nextUp.trackConfig}` : ''}
                        </span>
                      </span>
                      <span className={styles.heroMetaItem}>
                        <Clock size={15} className={styles.metaIcon} aria-hidden="true" />
                        <FormattedDate date={nextUp.startTime} format={HERO_DATE_FORMAT} />
                        {nextUp.durationMins ? (
                          <span> · {formatTrophyDuration(nextUp.durationMins)}</span>
                        ) : null}
                      </span>
                    </div>
                  </div>

                  <div className={styles.heroActions}>
                    <Link href={nextUp.eventHref} className={styles.heroPrimaryBtn}>
                      Event Details
                      <ArrowRight size={15} aria-hidden="true" />
                    </Link>

                    {nextUp.iracePlanUrl && (
                      <a
                        href={nextUp.iracePlanUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.heroSecondaryBtn}
                      >
                        iRacePlan
                        <ExternalLink size={14} aria-hidden="true" />
                      </a>
                    )}

                    {nextUp.discordThreadHref && (
                      <a
                        href={nextUp.discordThreadHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.heroSecondaryBtn}
                      >
                        <MessageSquare size={14} aria-hidden="true" />
                        Team Thread
                      </a>
                    )}

                    <Link href={driverHubHref} className={styles.heroGhostLink}>
                      Manage Schedule
                    </Link>
                  </div>
                </div>

                <div className={styles.pitBoxPanel}>
                  {nextUp.team ? (
                    <>
                      <div>
                        <div className={styles.pitBoxHeader}>
                          <span className={styles.pitBoxLabel}>Team Assignment</span>{' '}
                          <span className={`${styles.statusPill} ${styles.statusAssigned}`}>
                            Assigned team
                          </span>
                        </div>
                        <div className={styles.pitBoxTeamName}>{nextUp.team.name}</div>
                      </div>

                      <div className={styles.crewSection}>
                        <div className={styles.crewHeading}>
                          Crew · {nextUp.team.crew.length}{' '}
                          {nextUp.team.crew.length === 1 ? 'driver' : 'drivers'}
                        </div>
                        {nextUp.team.crew.length > 0 ? (
                          <ul className={styles.crewList}>
                            {nextUp.team.crew.map((member) => (
                              <li
                                key={member.id}
                                className={`${styles.crewChip} ${
                                  member.isViewer ? styles.crewChipViewer : ''
                                }`}
                              >
                                {member.image ? (
                                  <Image
                                    src={member.image}
                                    alt={member.name}
                                    width={20}
                                    height={20}
                                    className={styles.crewAvatar}
                                  />
                                ) : (
                                  <span className={styles.crewAvatarFallback} aria-hidden="true">
                                    {getDriverInitials(member.name)}
                                  </span>
                                )}
                                <span className={styles.crewName}>{member.name}</span>
                                {member.isViewer && <span className={styles.youTag}>You</span>}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className={styles.pitBoxHelper}>Crew roster syncing soon.</p>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <div className={styles.pitBoxHeader}>
                          <span className={styles.pitBoxLabel}>Team Assignment</span>
                          <span className={`${styles.statusPill} ${styles.statusOpen}`}>Open</span>
                        </div>
                        <div className={styles.pitBoxTeamName}>Awaiting Team Placement</div>
                      </div>
                      <p className={styles.pitBoxHelper}>
                        Registered in {nextUp.carClassName}. Your assigned team and crew drivers
                        will appear here once teams are finalized.
                      </p>
                    </>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className={styles.heroGrid}>
              <div className={styles.heroMain}>
                <div>
                  <span className={styles.heroEyebrow}>Next Up</span>
                  <h2 className={styles.heroTitle}>No upcoming races on your schedule</h2>
                  <p className={styles.emptyHeroDescription}>
                    Explore upcoming endurance and team races to reserve your timeslot and car
                    class.
                  </p>
                </div>

                <div className={styles.heroActions}>
                  <Link href="/events" className={styles.heroPrimaryBtn}>
                    Browse Upcoming Events
                    <ArrowRight size={15} aria-hidden="true" />
                  </Link>
                </div>
              </div>

              {nextCommunityEvent && (
                <Link href={nextCommunityEvent.eventHref} className={styles.previewCard}>
                  <div>
                    <div className={styles.pitBoxHeader}>
                      <span className={styles.pitBoxLabel}>Next Community Event</span>
                      {nextCommunityEvent.ruleset && (
                        <span
                          className={`${styles.rulesetPill} ${getRulesetToneClass(nextCommunityEvent.ruleset.tone)}`}
                          title={nextCommunityEvent.ruleset.summary}
                        >
                          {nextCommunityEvent.ruleset.shortLabel}
                        </span>
                      )}
                    </div>
                    <div className={styles.previewEventName}>{nextCommunityEvent.eventName}</div>
                  </div>

                  <div className={styles.previewMeta}>
                    <span className={styles.heroMetaItem}>
                      <MapPin size={14} className={styles.metaIcon} aria-hidden="true" />
                      <span>{nextCommunityEvent.track}</span>
                    </span>
                    <span className={styles.heroMetaItem}>
                      <Clock size={14} className={styles.metaIcon} aria-hidden="true" />
                      <FormattedDate
                        date={nextCommunityEvent.nextRaceStartTime}
                        format={COMPACT_DATE_FORMAT}
                      />
                    </span>
                  </div>

                  <div className={styles.previewFooter}>
                    <span>{nextCommunityEvent.driverCountLabel} registered</span>
                    <span className={styles.heroMetaItem}>
                      View event
                      <ArrowRight size={14} aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              )}
            </div>
          )}
        </section>

        <div className={styles.glanceGrid}>
          <section className={styles.card} aria-label="Your Schedule">
            <div className={styles.cardHeader}>
              <div className={styles.cardTitleGroup}>
                <CalendarCheck size={18} className={styles.cardIconBlue} aria-hidden="true" />
                <h2 className={styles.cardTitle}>Your Schedule</h2>
                <CardInfoTooltip label="Your Schedule" content={SCHEDULE_CARD_TOOLTIP} />
              </div>
              <Link href={scheduledRegistrationsHref} className={styles.cardLink}>
                View all
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            {scheduleItems.length > 0 ? (
              <ul className={styles.itemList}>
                {scheduleItems.map((item) => (
                  <li key={item.registrationId} className={styles.listRow}>
                    <Link href={item.eventHref} className={styles.itemTitleLink}>
                      {item.eventName}
                    </Link>{' '}
                    <div className={styles.itemMeta}>
                      <Tooltip
                        content={item.carClassHoverTitle ?? ''}
                        disabled={!item.carClassHoverTitle}
                      >
                        <span
                          className={styles.classChip}
                          tabIndex={item.carClassHoverTitle ? 0 : undefined}
                        >
                          {item.carClassName}
                        </span>
                      </Tooltip>{' '}
                      <FormattedDate date={item.startTime} format={COMPACT_DATE_FORMAT} />
                    </div>{' '}
                    <div className={styles.badgeRow}>
                      <span
                        className={`${styles.statusPill} ${
                          item.isAssigned ? styles.statusAssigned : styles.statusOpen
                        }`}
                      >
                        {item.statusLabel}
                      </span>
                      {item.teamName && (
                        <>
                          {' '}
                          <span className={styles.teamTag}>{item.teamName}</span>
                        </>
                      )}
                      {item.hasOverlap && (
                        <>
                          {' '}
                          <span
                            className={`${styles.statusPill} ${styles.statusOverlap}`}
                            title={item.overlapSummary ?? 'Overlaps another registered race'}
                          >
                            <AlertTriangle size={12} aria-hidden="true" />
                            Overlap
                          </span>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.emptyCardBody}>
                <p>No upcoming signups yet. Register on any event to track your schedule here.</p>
                <div className={styles.emptyCardActions}>
                  <Link href="/events" className={styles.cardLink}>
                    Explore open events
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                  <Link href={completedRegistrationsHref} className={styles.cardLink}>
                    View past registrations
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}
          </section>

          <section className={styles.card} aria-label="Open Signups">
            <div className={styles.cardHeader}>
              <div className={styles.cardTitleGroup}>
                <Users size={18} className={styles.cardIconGreen} aria-hidden="true" />
                <h2 className={styles.cardTitle}>Open Signups</h2>
                <CardInfoTooltip label="Open Signups" content={OPEN_SIGNUPS_CARD_TOOLTIP} />
              </div>{' '}
              <Link href="/events" className={styles.cardLink}>
                All events
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            {openSignups.length > 0 ? (
              <ul className={styles.itemList}>
                {openSignups.map((item) => (
                  <li key={item.eventId} className={styles.listRow}>
                    <Link href={item.eventHref} className={styles.itemTitleLink}>
                      {item.eventName}
                    </Link>{' '}
                    <div className={styles.itemMeta}>
                      <FormattedDate date={item.nextRaceStartTime} format={COMPACT_DATE_FORMAT} />{' '}
                      <span>·</span> <span>{item.driverCountLabel}</span>
                    </div>
                    {(item.isSignedUp || item.ruleset) && (
                      <div className={styles.badgeRow}>
                        {item.isSignedUp && (
                          <span className={`${styles.statusPill} ${styles.statusSignedUp}`}>
                            Signed up
                          </span>
                        )}
                        {item.ruleset && (
                          <>
                            {' '}
                            <span
                              className={`${styles.rulesetPill} ${getRulesetToneClass(item.ruleset.tone)}`}
                              title={item.ruleset.summary}
                            >
                              {item.ruleset.shortLabel}
                            </span>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.emptyCardBody}>
                <p>
                  No upcoming community events are posted yet — check back soon or browse past
                  races.
                </p>
                <div className={styles.emptyCardActions}>
                  <Link href="/events" className={styles.cardLink}>
                    Browse Events
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}
          </section>

          <section className={styles.card} aria-label={honorsHeading}>
            <div className={styles.cardHeader}>
              <div className={styles.cardTitleGroup}>
                <Trophy size={18} className={styles.cardIconAmber} aria-hidden="true" />
                <h2 className={styles.cardTitle}>{honorsHeading}</h2>
                <CardInfoTooltip label={honorsHeading} content={honorsTooltip} alignEnd />
              </div>{' '}
              <Link href="/trophy-room" className={styles.cardLink}>
                Trophy Room
                <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>{' '}
            {recentHonors.length > 0 ? (
              <ul className={styles.itemList}>
                {recentHonors.map((honor) => (
                  <li key={honor.raceResultId}>
                    <Link href={honor.trophyHref} className={styles.honorLink}>
                      <div className={styles.honorTopRow}>
                        <span className={`${styles.finishTile} ${getTierClass(honor.primaryTier)}`}>
                          {' '}
                          {honor.finishStat}{' '}
                        </span>{' '}
                        <div className={styles.honorTitleBlock}>
                          <div className={styles.honorEventName}>{honor.eventName}</div>{' '}
                          <div className={styles.honorSubline}>
                            {honor.teamName ? `${honor.teamName} · ` : ''}
                            <Tooltip
                              content={honor.carClassHoverTitle ?? ''}
                              disabled={!honor.carClassHoverTitle}
                            >
                              <span tabIndex={honor.carClassHoverTitle ? 0 : undefined}>
                                {honor.carClassName}
                              </span>
                            </Tooltip>
                          </div>
                        </div>
                      </div>{' '}
                      <div className={styles.badgeRow}>
                        {honor.awardBadges.map((badge) => (
                          <span
                            key={`${honor.raceResultId}:${badge.kind}`}
                            className={`${styles.awardBadge} ${getTierClass(badge.tier)}`}
                          >
                            {' '}
                            {badge.label}{' '}
                          </span>
                        ))}
                        {honor.viewerDrove && (
                          <>
                            {' '}
                            <span className={styles.viewerDroveTag}>You raced</span>
                          </>
                        )}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className={styles.emptyCardBody}>
                <p>
                  No verified team trophies yet — race with your team to earn podiums and Dentistry
                  awards.
                </p>
                <div className={styles.emptyCardActions}>
                  <Link href="/trophy-room" className={styles.cardLink}>
                    Visit the Trophy Room
                    <ArrowRight size={13} aria-hidden="true" />
                  </Link>
                </div>
              </div>
            )}{' '}
            <div className={styles.hofFooter}>
              <div className={styles.hofHeaderRow}>
                <span className={styles.hofLabel}>Hall of Fame · Rolling 1y</span>{' '}
                <Link href="/hall-of-fame" className={styles.cardLink}>
                  Standings
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
              <span className={`${styles.hofValue} ${hofStanding ? '' : styles.hofValueUnranked}`}>
                {hofStanding
                  ? `${hofStanding.rankLabel} · ${hofStanding.raceCount} ${
                      hofStanding.raceCount === 1 ? 'race' : 'races'
                    }`
                  : '0 team races · Join a team race to rank'}
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
