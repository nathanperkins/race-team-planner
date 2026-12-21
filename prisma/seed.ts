import 'dotenv/config'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@/lib/generated/prisma/client'
import { createLogger } from '@/lib/logger'
import { TEAM_SPECS, USER_SPECS, seedClub } from './seed/club'
import { seedCompletedEvents } from './seed/completed-events'
import { seedRaceResults } from './seed/race-results'
import { seedUpcomingEvents } from './seed/upcoming-events'

export { SEED_IDS } from './seed/ids'

const logger = createLogger('seed')

/**
 * Seeds deterministic, idempotent development data showcasing Milestone 1.8 & 1.9 features:
 * - Required onboarding teams (#349), empty official SRG team vs manual placeholder team (#406)
 * - Upcoming events sorting & overlap warnings (#19, #224) including missing duration,
 *   overlapping races, and an exact back-to-back boundary touch
 * - Manual merge candidate event with in-window (±3 days) and out-of-window synced targets (#410)
 * - Canonical RaceTeam slots & iRacePlan strategy URLs (#118, #16), including a pre-allocated
 *   empty team slot
 * - All 4 active Registration.resultOutcome states + Pending Sync (#406, #407, #445) plus backup timeslot collapse
 * - Non-qualifying RaceResults (SOLO_ENTRY and INSUFFICIENT_SRG_DRIVERS) excluded from HoF/Trophy/Roster
 * - Multi-class / multi-tier Trophy Room (#414) across GT3/GTP/LMP2, 2025 S2–2026 S4,
 *   all Podium-only, Dentistry-only, and same-tier doubles plus mixed-tier double combinations
 *   both WITH and WITHOUT the signed-in dev user, plus Hall of Fame ties (#384)
 */
export async function seedDatabase(prisma: PrismaClient): Promise<void> {
  const club = await seedClub(prisma)
  await seedUpcomingEvents(prisma, club)
  const completed = await seedCompletedEvents(prisma, club)
  const raceResultCount = await seedRaceResults(prisma, club, completed)

  logger.info(
    {
      users: USER_SPECS.length,
      teams: TEAM_SPECS.length,
      raceResults: raceResultCount,
    },
    'Milestone 1.9 mock dev seed complete'
  )
}

async function runSeedCli(): Promise<void> {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL })
  const prisma = new PrismaClient({ adapter })

  try {
    await seedDatabase(prisma)
  } finally {
    await prisma.$disconnect()
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectExecution) {
  runSeedCli().catch((err) => {
    logger.error({ err }, 'Failed to seed database')
    process.exit(1)
  })
}
