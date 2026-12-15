import { auth } from '@/lib/auth'
import { getClubName } from '@/lib/config'
import prisma from '@/lib/prisma'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import styles from './roster.module.css'
import UserRoleBadge from '@/components/UserRoleBadge'
import { getLicenseColor } from '@/lib/utils'
import { countCompletedEvents } from '@/lib/hall-of-fame-utils'
import { CalendarDays, Hash } from 'lucide-react'
import CompletedEventsButton from '@/components/CompletedEventsButton'

import RosterSortControls from './RosterSortControls'

interface Props {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}

export default async function RosterPage({ searchParams }: Props) {
  const session = await auth()
  if (!session) redirect('/login')

  const clubName = getClubName()
  const params = await searchParams
  const sort = typeof params.sort === 'string' ? params.sort : 'name'
  const view = typeof params.view === 'string' ? params.view : 'grid'

  // Fetch users with explicit non-PII fields, registration end times, and verified results
  const usersData = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      image: true,
      role: true,
      iracingCustomerId: true,
      racerStats: {
        select: {
          categoryId: true,
          groupName: true,
          safetyRating: true,
          irating: true,
        },
      },
      registrations: {
        select: {
          raceId: true,
          resultOutcome: true,
          race: {
            select: {
              endTime: true,
              eventId: true,
            },
          },
        },
      },
      raceResultDrivers: {
        where: {
          raceResult: {
            countsForParticipation: true,
          },
        },
        select: {
          raceResult: {
            select: {
              id: true,
              subsessionId: true,
              raceId: true,
              eventId: true,
            },
          },
        },
      },
    },
  })

  // Process counts and sort (strictly counting qualifying SRG team finishes, excluding DNS/non-qualifying/backups)
  const now = new Date()
  const users = usersData.map((user) => {
    const completedRegistrations = user.registrations.filter((r) => r.race.endTime <= now)
    const upcomingCount = user.registrations.length - completedRegistrations.length
    const completedCount = countCompletedEvents(
      completedRegistrations,
      user.raceResultDrivers ?? []
    )

    return {
      ...user,
      upcoming: upcomingCount,
      completed: completedCount,
      total: upcomingCount + completedCount,
    }
  })

  users.sort((a, b) => {
    const nameA = a.name || ''
    const nameB = b.name || ''
    switch (sort) {
      case 'total':
        return b.total - a.total || nameA.localeCompare(nameB)
      case 'upcoming':
        return b.upcoming - a.upcoming || nameA.localeCompare(nameB)
      case 'completed':
        return b.completed - a.completed || nameA.localeCompare(nameB)
      default: // name
        return nameA.localeCompare(nameB)
    }
  })

  return (
    <div className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}>Team Roster</h1>
        <RosterSortControls />
      </header>

      <div className={view === 'list' ? styles.list : styles.grid}>
        {users.map((user) => {
          const stats =
            user.racerStats?.find((s) => s.categoryId === 5) ||
            user.racerStats?.find((s) => s.categoryId === 6) ||
            user.racerStats?.find((s) => s.categoryId === 1) ||
            user.racerStats?.[0]
          const licenseColor = stats ? getLicenseColor(stats.groupName) : null
          const licenseLabel = stats?.groupName.replace('Class ', '').substring(0, 1)
          const lightBg = licenseColor ? licenseColor + '26' : '#ffffff26'

          return (
            <div
              key={user.id}
              className={styles.card}
              style={licenseColor ? { borderColor: licenseColor, borderWidth: '1px' } : undefined}
            >
              <div className={styles.header}>
                <Image
                  src={
                    user.image ||
                    `https://api.dicebear.com/9.x/avataaars/svg?seed=${encodeURIComponent(user.name ?? '')}`
                  }
                  alt={user.name || 'User'}
                  className={styles.avatar}
                  width={40}
                  height={40}
                />
                <h2 className={styles.name}>{user.name || 'Unknown Driver'}</h2>
              </div>
              <div className={styles.roleContainer}>
                <UserRoleBadge role={user.role} />
                {stats && (
                  <span
                    className={styles.statsBadge}
                    style={{
                      borderColor: licenseColor || undefined,
                      backgroundColor: lightBg,
                      color: licenseColor || undefined,
                    }}
                  >
                    {licenseLabel} {stats.safetyRating.toFixed(2)} {stats.irating}
                  </span>
                )}
                {user.iracingCustomerId && (
                  <span className={styles.customerIdBadge} title="iRacing Customer ID">
                    <Hash size={12} /> {user.iracingCustomerId}
                  </span>
                )}
              </div>

              {view === 'grid' && (
                <div className={styles.stats}>
                  <Link
                    href={`/users/${user.id}/registrations?filter=upcoming`}
                    className={`${styles.statItem} ${styles.upcomingPill}`}
                  >
                    <span className={styles.statValue}>{user.upcoming}</span>
                    <span className={styles.statLabel}>
                      <CalendarDays size={14} />
                      Upcoming
                    </span>
                  </Link>
                  <CompletedEventsButton
                    userId={user.id}
                    completedCount={user.completed}
                    className={styles.completedPill}
                    clubName={clubName}
                  />
                </div>
              )}

              {view === 'list' && (
                <div className={styles.stats}>
                  {stats && (
                    <span
                      className={styles.statsBadge}
                      style={{
                        borderColor: licenseColor || undefined,
                        backgroundColor: lightBg,
                        color: licenseColor || undefined,
                      }}
                    >
                      {licenseLabel} {stats.safetyRating.toFixed(2)} {stats.irating}
                    </span>
                  )}
                  {user.iracingCustomerId && (
                    <span className={styles.customerIdBadge} title="iRacing Customer ID">
                      <Hash size={12} /> {user.iracingCustomerId}
                    </span>
                  )}
                  <Link
                    href={`/users/${user.id}/registrations?filter=upcoming`}
                    className={`${styles.statItem} ${styles.upcomingPill}`}
                  >
                    <span className={styles.statValue}>{user.upcoming}</span>
                    <span className={styles.statLabel}>
                      <CalendarDays size={14} />
                      Upcoming
                    </span>
                  </Link>
                  <CompletedEventsButton
                    userId={user.id}
                    completedCount={user.completed}
                    className={styles.completedPill}
                    clubName={clubName}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
