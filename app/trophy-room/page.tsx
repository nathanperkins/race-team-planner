import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { DEFAULT_TIMEZONE, TIMEZONE_COOKIE_NAME, parseTimeZoneCookie } from '@/lib/timezone-utils'
import { expandTrophyCards } from '@/lib/trophy-utils'
import TrophyCard from './TrophyCard'
import { DentistryAwardEmblem, PodiumTrophyEmblem } from './TrophyEmblems'
import styles from './trophy-room.module.css'

export const metadata: Metadata = {
  title: 'Trophy Room',
  description:
    'Celebrating our team podium finishes and clean-driving Dentistry Awards together, newest first.',
}

export default async function TrophyRoomPage() {
  const session = await auth()
  if (!session?.user?.id) {
    redirect('/login')
  }

  const cookieStore = await cookies()
  const viewerTimeZone =
    parseTimeZoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value) ?? DEFAULT_TIMEZONE

  const results = await prisma.raceResult.findMany({
    where: {
      isDisqualified: false,
      isFinished: true,
      OR: [{ finishPositionInClass: { in: [1, 2, 3] } }, { raceDurationMins: { gt: 0 } }],
    },
    select: {
      id: true,
      subsessionId: true,
      eventName: true,
      trackName: true,
      trackConfig: true,
      carClassName: true,
      startTime: true,
      raceDurationMins: true,
      finishPositionInClass: true,
      carsInClass: true,
      strengthOfField: true,
      incidents: true,
      isFinished: true,
      isDisqualified: true,
      drivers: {
        select: {
          custId: true,
          displayName: true,
          user: {
            select: {
              name: true,
            },
          },
        },
      },
    },
    orderBy: [{ startTime: 'desc' }, { subsessionId: 'desc' }, { id: 'asc' }],
  })

  const cards = expandTrophyCards(results)

  return (
    <div className={styles.container}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h1 className={styles.title}>Trophy Room</h1>
          <p className={styles.subtitle}>
            Celebrating our community&apos;s podium finishes and clean-driving Dentistry Awards
            together — newest first.
          </p>
        </header>

        {cards.length > 0 ? (
          <section className={styles.grid} aria-label="Team podium trophies and dentistry awards">
            {cards.map((card) => (
              <TrophyCard key={card.cardId} card={card} timeZone={viewerTimeZone} />
            ))}
          </section>
        ) : (
          <section className={styles.emptyState} aria-label="Empty trophy room">
            <div className={styles.emptyEmblems} aria-hidden="true">
              <PodiumTrophyEmblem
                tier="GOLD"
                idSuffix="empty-podium"
                className={styles.emptyEmblem}
              />
              <DentistryAwardEmblem
                tier="GOLD"
                idSuffix="empty-dentistry"
                className={styles.emptyEmblem}
              />
            </div>
            <h2 className={styles.emptyTitle}>No trophies on the shelf yet</h2>
            <p className={styles.emptyDescription}>
              Podium finishes and clean-driving Dentistry Awards from completed team races will
              appear here automatically once official results sync.
            </p>
            <div className={styles.emptyCriteria}>
              <span className={styles.criteriaPill}>Podium: 1st–3rd in class</span>
              <span className={styles.criteriaPill}>
                Dentistry: Gold &lt; 2x/hr · Silver &lt; 4x/hr · Bronze &lt; 6x/hr
              </span>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
