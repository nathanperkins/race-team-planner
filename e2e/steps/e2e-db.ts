import { config as loadDotenv } from 'dotenv'
import { Client } from 'pg'
import { SEED_IDS } from '@/prisma/seed/ids'
import { CURRENT_EXPECTATIONS_VERSION } from '../../lib/config'

export const E2E_USER_IDS = {
  unonboarded: 'e2e_unonboarded',
  noSignups: 'e2e_no_signups',
} as const

const ALL_E2E_USER_IDS: readonly string[] = Object.values(E2E_USER_IDS)

const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'host.docker.internal',
  'db',
  'db-test',
])

const DB_CONNECTION_TIMEOUT_MS = 10_000

let dotenvLoaded = false

function ensureEnvLoaded(): void {
  if (dotenvLoaded) return
  // Match Next.js env precedence without overriding CI environment variables.
  loadDotenv({ path: '.env.local', quiet: true })
  loadDotenv({ path: '.env', quiet: true })
  dotenvLoaded = true
}

function getValidatedLocalDatabaseUrl(): string {
  ensureEnvLoaded()

  const connectionString = process.env.DATABASE_URL?.trim()
  if (!connectionString) {
    throw new Error('DATABASE_URL must be set to prepare E2E database fixtures')
  }

  let hostname: string
  try {
    const parsed = new URL(connectionString)
    hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  } catch {
    throw new Error('DATABASE_URL is not a valid URL; refusing to run E2E database mutations')
  }

  if (!LOCAL_DB_HOSTS.has(hostname)) {
    throw new Error(
      `Refusing to run E2E database mutations against non-local database host "${hostname}"`
    )
  }

  return connectionString
}

async function withE2eDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const connectionString = getValidatedLocalDatabaseUrl()
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: DB_CONNECTION_TIMEOUT_MS,
  })
  await client.connect()

  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}

async function withE2eTransaction<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  return withE2eDb(async (client) => {
    await client.query('BEGIN')
    try {
      const result = await fn(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch {
        // Preserve the original error if ROLLBACK also fails.
      }
      throw error
    }
  })
}

interface PendingDbRestore {
  restored: boolean
  run: (client: Client) => Promise<void>
}

interface TimestampWindowSnapshotRow {
  id: string
  startTime: string
  endTime: string
}

const pendingDbRestores: PendingDbRestore[] = []

function registerPendingRestore(run: (client: Client) => Promise<void>): () => Promise<void> {
  const entry: PendingDbRestore = { restored: false, run }
  pendingDbRestores.push(entry)

  return async () => {
    if (entry.restored) return
    await withE2eTransaction(async (client) => {
      await entry.run(client)
    })
    entry.restored = true
    const idx = pendingDbRestores.indexOf(entry)
    if (idx !== -1) {
      pendingDbRestores.splice(idx, 1)
    }
  }
}

interface E2eUserFixture {
  id: string
  email: string
  name: string
  iracingName: string | null
  iracingCustomerId: number | null
  expectationsVersion: number
  onboardedAnnounced: boolean
}

async function upsertE2eUser(client: Client, fixture: E2eUserFixture): Promise<void> {
  await client.query(
    `
      INSERT INTO "User" (
        "id",
        "email",
        "name",
        "iracingName",
        "iracingCustomerId",
        "role",
        "expectationsVersion",
        "onboardedAnnounced",
        "createdAt",
        "updatedAt"
      )
      VALUES ($1, $2, $3, $4, $5, 'USER'::"UserRole", $6, $7, NOW(), NOW())
      ON CONFLICT ("id") DO UPDATE SET
        "email" = EXCLUDED."email",
        "name" = EXCLUDED."name",
        "iracingName" = EXCLUDED."iracingName",
        "iracingCustomerId" = EXCLUDED."iracingCustomerId",
        "role" = EXCLUDED."role",
        "expectationsVersion" = EXCLUDED."expectationsVersion",
        "onboardedAnnounced" = EXCLUDED."onboardedAnnounced",
        "updatedAt" = NOW()
    `,
    [
      fixture.id,
      fixture.email,
      fixture.name,
      fixture.iracingName,
      fixture.iracingCustomerId,
      fixture.expectationsVersion,
      fixture.onboardedAnnounced,
    ]
  )
}

/**
 * Ensures a deterministic unonboarded E2E user exists so MockLoginForm exposes
 * them on `/login` and onboarding redirects can be verified reliably.
 */
export async function ensureUnonboardedE2eUser(): Promise<string> {
  return withE2eDb(async (client) => {
    await upsertE2eUser(client, {
      id: E2E_USER_IDS.unonboarded,
      email: 'e2e-unonboarded@example.com',
      name: 'E2E Unonboarded Member',
      iracingName: null,
      iracingCustomerId: null,
      expectationsVersion: 0,
      onboardedAnnounced: false,
    })

    return E2E_USER_IDS.unonboarded
  })
}

/**
 * Ensures a deterministic onboarded E2E user with zero registrations exists so
 * empty-schedule states can be verified reliably without mutating seeded members.
 */
export async function ensureNoSignupsE2eUser(): Promise<string> {
  return withE2eDb(async (client) => {
    await upsertE2eUser(client, {
      id: E2E_USER_IDS.noSignups,
      email: 'e2e-no-signups@example.com',
      name: 'E2E No Signups Member',
      iracingName: 'E2E No Signups',
      iracingCustomerId: 999902,
      expectationsVersion: CURRENT_EXPECTATIONS_VERSION,
      onboardedAnnounced: true,
    })

    await client.query(`DELETE FROM "Registration" WHERE "userId" = $1`, [E2E_USER_IDS.noSignups])

    return E2E_USER_IDS.noSignups
  })
}

/**
 * Temporarily shifts upcoming/live `Event` and `Race` windows into the distant past
 * inside a transaction and registers an exact, idempotent restore drained by
 * `restoreE2eDatabaseState()` (or the returned restore function).
 */
export async function temporarilyHideUpcomingEvents(): Promise<() => Promise<void>> {
  const snapshot = await withE2eTransaction(async (client) => {
    const eventsResult = await client.query<TimestampWindowSnapshotRow>(
      `
        SELECT
          "id",
          "startTime"::text AS "startTime",
          "endTime"::text AS "endTime"
        FROM "Event"
        WHERE "endTime" > NOW() - INTERVAL '48 hours'
           OR "startTime" > NOW() - INTERVAL '48 hours'
      `
    )
    const racesResult = await client.query<TimestampWindowSnapshotRow>(
      `
        SELECT
          "id",
          "startTime"::text AS "startTime",
          "endTime"::text AS "endTime"
        FROM "Race"
        WHERE "endTime" > NOW() - INTERVAL '48 hours'
           OR "startTime" > NOW() - INTERVAL '48 hours'
      `
    )

    const eventIds = eventsResult.rows.map((row) => row.id)
    const raceIds = racesResult.rows.map((row) => row.id)

    if (eventIds.length > 0) {
      await client.query(
        `
          UPDATE "Event"
          SET "startTime" = "startTime" - INTERVAL '100 years',
              "endTime" = "endTime" - INTERVAL '100 years'
          WHERE "id" = ANY($1::text[])
        `,
        [eventIds]
      )
    }

    if (raceIds.length > 0) {
      await client.query(
        `
          UPDATE "Race"
          SET "startTime" = "startTime" - INTERVAL '100 years',
              "endTime" = "endTime" - INTERVAL '100 years'
          WHERE "id" = ANY($1::text[])
        `,
        [raceIds]
      )
    }

    return {
      events: eventsResult.rows,
      races: racesResult.rows,
    }
  })

  if (snapshot.events.length === 0 && snapshot.races.length === 0) {
    return async () => {}
  }

  return registerPendingRestore(async (client) => {
    if (snapshot.events.length > 0) {
      await client.query(
        `
          UPDATE "Event" AS e
          SET "startTime" = v."startTime",
              "endTime" = v."endTime"
          FROM UNNEST($1::text[], $2::timestamp[], $3::timestamp[]) AS v(id, "startTime", "endTime")
          WHERE e."id" = v.id
        `,
        [
          snapshot.events.map((row) => row.id),
          snapshot.events.map((row) => row.startTime),
          snapshot.events.map((row) => row.endTime),
        ]
      )
    }

    if (snapshot.races.length > 0) {
      await client.query(
        `
          UPDATE "Race" AS r
          SET "startTime" = v."startTime",
              "endTime" = v."endTime"
          FROM UNNEST($1::text[], $2::timestamp[], $3::timestamp[]) AS v(id, "startTime", "endTime")
          WHERE r."id" = v.id
        `,
        [
          snapshot.races.map((row) => row.id),
          snapshot.races.map((row) => row.startTime),
          snapshot.races.map((row) => row.endTime),
        ]
      )
    }
  })
}

/**
 * Temporarily marks verified team `RaceResult` rows (`countsForParticipation = true`)
 * as ineligible inside a transaction and registers an exact, idempotent restore
 * drained by `restoreE2eDatabaseState()` (or the returned restore function).
 */
export async function temporarilyHideVerifiedTeamTrophies(): Promise<() => Promise<void>> {
  const raceResultIds = await withE2eTransaction(async (client) => {
    const result = await client.query<{ id: string }>(
      `
        SELECT "id"
        FROM "RaceResult"
        WHERE "countsForParticipation" = true
      `
    )

    const ids = result.rows.map((row) => row.id)
    if (ids.length > 0) {
      await client.query(
        `
          UPDATE "RaceResult"
          SET "countsForParticipation" = false
          WHERE "id" = ANY($1::text[])
        `,
        [ids]
      )
    }

    return ids
  })

  if (raceResultIds.length === 0) {
    return async () => {}
  }

  return registerPendingRestore(async (client) => {
    await client.query(
      `
        UPDATE "RaceResult"
        SET "countsForParticipation" = true
        WHERE "id" = ANY($1::text[])
      `,
      [raceResultIds]
    )
  })
}

interface RaceTeamIRacePlanSnapshotRow {
  id: string
  iracePlanUrl: string | null
}

/**
 * Snapshots `RaceTeam.iracePlanUrl` for all race teams belonging to an event
 * and registers an exact, idempotent transactional restore drained by
 * `restoreE2eDatabaseState()` (or the returned restore function).
 */
export async function snapshotEventRaceTeamIRacePlanUrls(
  eventId: string
): Promise<() => Promise<void>> {
  const rows = await withE2eTransaction(async (client) => {
    const result = await client.query<RaceTeamIRacePlanSnapshotRow>(
      `
        SELECT rt."id", rt."iracePlanUrl"
        FROM "RaceTeam" rt
        INNER JOIN "Race" r ON r."id" = rt."raceId"
        WHERE r."eventId" = $1
      `,
      [eventId]
    )
    return result.rows
  })

  if (rows.length === 0) {
    return async () => {}
  }

  return registerPendingRestore(async (client) => {
    await client.query(
      `
        UPDATE "RaceTeam" AS rt
        SET "iracePlanUrl" = v."iracePlanUrl"
        FROM UNNEST($1::text[], $2::text[]) AS v(id, "iracePlanUrl")
        WHERE rt."id" = v.id
      `,
      [rows.map((row) => row.id), rows.map((row) => row.iracePlanUrl)]
    )
  })
}

interface EventPinSnapshotRow {
  id: string
  pinnedAt: string | null
  pinNote: string | null
}

/**
 * Snapshots `Event.pinnedAt` and `Event.pinNote` across all events inside a transaction
 * and registers an exact, idempotent transactional restore drained by
 * `restoreE2eDatabaseState()` (or the returned restore function).
 */
export async function snapshotEventPinStates(options?: {
  clearExisting?: boolean
}): Promise<() => Promise<void>> {
  const rows = await withE2eTransaction(async (client) => {
    const result = await client.query<EventPinSnapshotRow>(
      `
        SELECT
          "id",
          "pinnedAt"::text AS "pinnedAt",
          "pinNote"
        FROM "Event"
      `
    )
    if (options?.clearExisting) {
      await client.query(
        `UPDATE "Event" SET "pinnedAt" = NULL, "pinNote" = NULL WHERE "pinnedAt" IS NOT NULL OR "pinNote" IS NOT NULL`
      )
    }
    return result.rows
  })

  if (rows.length === 0) {
    return async () => {}
  }

  return registerPendingRestore(async (client) => {
    await client.query(
      `
        UPDATE "Event" AS e
        SET "pinnedAt" = v."pinnedAt",
            "pinNote" = v."pinNote"
        FROM UNNEST($1::text[], $2::timestamp[], $3::text[]) AS v(id, "pinnedAt", "pinNote")
        WHERE e."id" = v.id
      `,
      [rows.map((row) => row.id), rows.map((row) => row.pinnedAt), rows.map((row) => row.pinNote)]
    )
  })
}

/**
 * Sets `Event.pinnedAt` and `Event.pinNote` for a single event in the local E2E database.
 */
export async function setEventPinState(
  eventId: string,
  state: { pinnedAt: Date | null; pinNote: string | null }
): Promise<void> {
  await withE2eTransaction(async (client) => {
    const result = await client.query(
      `
        UPDATE "Event"
        SET "pinnedAt" = $2,
            "pinNote" = $3
        WHERE "id" = $1
      `,
      [eventId, state.pinnedAt, state.pinNote]
    )
    if (result.rowCount !== 1) {
      throw new Error(
        `Expected to update pin state for 1 event "${eventId}", updated ${result.rowCount}`
      )
    }
  })
}

/**
 * Reads `Event.pinnedAt` and `Event.pinNote` for a single event from the local E2E database.
 */
export async function getEventPinState(
  eventId: string
): Promise<{ pinnedAt: Date | null; pinNote: string | null } | null> {
  return withE2eDb(async (client) => {
    const result = await client.query<{ pinnedAt: Date | null; pinNote: string | null }>(
      `
        SELECT "pinnedAt", "pinNote"
        FROM "Event"
        WHERE "id" = $1
      `,
      [eventId]
    )
    const row = result.rows[0]
    if (!row) return null
    return {
      pinnedAt: row.pinnedAt ? new Date(row.pinnedAt) : null,
      pinNote: row.pinNote ?? null,
    }
  })
}

/**
 * Temporarily configures Alice's seeded upcoming races to exercise all three Driver Hub
 * pre-race readiness & eligibility warnings without mutating seed data permanently:
 * 1. Removes Alice from `team_red`'s synced roster (`_TeamToTeamMember`) -> MISSING_TEAM_MEMBERSHIP on Sebring
 * 2. Sets `seed_event_atlanta_6hr.licenseGroup = 5` (Class A) and Alice's `RacerStats` to Class B (`licenseGroup = 4`)
 *    with `safetyRating = 1.25` -> NOT_QUALIFIED_LICENSE on Atlanta and LOW_SAFETY_RATING on Watkins Glen Sprint (Class B)
 * Registers an exact, idempotent transactional restore drained by `restoreE2eDatabaseState()`.
 */
export async function temporarilyConfigureDriverHubReadinessWarnings(): Promise<
  () => Promise<void>
> {
  interface RacerStatsSnapshotRow {
    id: string
    licenseGroup: number
    groupName: string
    safetyRating: number
  }

  const snapshot = await withE2eTransaction(async (client) => {
    const memberLinkResult = await client.query<{ A: string; B: string }>(
      `
        SELECT j."A", j."B"
        FROM "_TeamToTeamMember" j
        INNER JOIN "TeamMember" tm ON tm."id" = j."B"
        WHERE j."A" = $1 AND tm."custId" = $2
      `,
      [SEED_IDS.teams.red, SEED_IDS.iracingCustIds.alice]
    )
    const removedLink = memberLinkResult.rows[0] ?? null
    if (removedLink) {
      await client.query(`DELETE FROM "_TeamToTeamMember" WHERE "A" = $1 AND "B" = $2`, [
        removedLink.A,
        removedLink.B,
      ])
    }

    const eventResult = await client.query<{ id: string; licenseGroup: number | null }>(
      `
        SELECT "id", "licenseGroup"
        FROM "Event"
        WHERE "id" = $1
      `,
      [SEED_IDS.events.atlantaUpcoming]
    )
    const atlantaEvent = eventResult.rows[0] ?? null
    if (atlantaEvent) {
      await client.query(`UPDATE "Event" SET "licenseGroup" = 5 WHERE "id" = $1`, [
        SEED_IDS.events.atlantaUpcoming,
      ])
    }

    const statsResult = await client.query<RacerStatsSnapshotRow>(
      `
        SELECT "id", "licenseGroup", "groupName", "safetyRating"
        FROM "RacerStats"
        WHERE "userId" = $1
      `,
      [SEED_IDS.users.alice]
    )
    const aliceStats = statsResult.rows
    if (aliceStats.length > 0) {
      await client.query(
        `
          UPDATE "RacerStats"
          SET "licenseGroup" = 4,
              "groupName" = 'Class B',
              "safetyRating" = 1.25
          WHERE "userId" = $1
        `,
        [SEED_IDS.users.alice]
      )
    }

    return {
      removedLink,
      atlantaEvent,
      aliceStats,
    }
  })

  return registerPendingRestore(async (client) => {
    if (snapshot.aliceStats.length > 0) {
      await client.query(
        `
          UPDATE "RacerStats" AS rs
          SET "licenseGroup" = v."licenseGroup",
              "groupName" = v."groupName",
              "safetyRating" = v."safetyRating"
          FROM UNNEST($1::text[], $2::int[], $3::text[], $4::double precision[])
            AS v(id, "licenseGroup", "groupName", "safetyRating")
          WHERE rs."id" = v.id
        `,
        [
          snapshot.aliceStats.map((row) => row.id),
          snapshot.aliceStats.map((row) => row.licenseGroup),
          snapshot.aliceStats.map((row) => row.groupName),
          snapshot.aliceStats.map((row) => row.safetyRating),
        ]
      )
    }

    if (snapshot.atlantaEvent) {
      await client.query(`UPDATE "Event" SET "licenseGroup" = $2 WHERE "id" = $1`, [
        snapshot.atlantaEvent.id,
        snapshot.atlantaEvent.licenseGroup,
      ])
    }

    if (snapshot.removedLink) {
      await client.query(
        `INSERT INTO "_TeamToTeamMember" ("A", "B") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [snapshot.removedLink.A, snapshot.removedLink.B]
      )
    }
  })
}

/**
 * Temporarily shifts specific upcoming events (and their child races) to target day offsets from now
 * so the ±14-day Upcoming & Recent boundary can be verified against both in-window and beyond-14-day
 * upcoming registrations, with exact transactional snapshot & restore.
 */
export async function temporarilyShiftUpcomingEventsIntoWindow(
  shifts: ReadonlyArray<{ eventId: string; daysFromNow: number }>
): Promise<() => Promise<void>> {
  const eventIds = shifts.map((s) => s.eventId)
  if (eventIds.length === 0) return async () => {}

  const snapshot = await withE2eTransaction(async (client) => {
    const eventsResult = await client.query<TimestampWindowSnapshotRow>(
      `
        SELECT
          "id",
          "startTime"::text AS "startTime",
          "endTime"::text AS "endTime"
        FROM "Event"
        WHERE "id" = ANY($1::text[])
      `,
      [eventIds]
    )
    const racesResult = await client.query<TimestampWindowSnapshotRow & { eventId: string }>(
      `
        SELECT
          "id",
          "eventId",
          "startTime"::text AS "startTime",
          "endTime"::text AS "endTime"
        FROM "Race"
        WHERE "eventId" = ANY($1::text[])
      `,
      [eventIds]
    )

    const nowMs = Date.now()
    for (const shift of shifts) {
      const eventRow = eventsResult.rows.find((row) => row.id === shift.eventId)
      if (!eventRow) continue
      const normalizedStart = eventRow.startTime.includes('T')
        ? eventRow.startTime
        : eventRow.startTime.replace(' ', 'T')
      const currentStartMs = new Date(`${normalizedStart}Z`).getTime()
      const targetStartMs = nowMs + shift.daysFromNow * 24 * 60 * 60 * 1000
      const deltaSeconds = Math.round((targetStartMs - currentStartMs) / 1000)
      if (!Number.isFinite(deltaSeconds)) {
        throw new Error(
          `Invalid event startTime "${eventRow.startTime}" for event "${shift.eventId}"`
        )
      }

      await client.query(
        `
          UPDATE "Event"
          SET "startTime" = "startTime" + ($2 * INTERVAL '1 second'),
              "endTime" = "endTime" + ($2 * INTERVAL '1 second')
          WHERE "id" = $1
        `,
        [shift.eventId, deltaSeconds]
      )
      await client.query(
        `
          UPDATE "Race"
          SET "startTime" = "startTime" + ($2 * INTERVAL '1 second'),
              "endTime" = "endTime" + ($2 * INTERVAL '1 second')
          WHERE "eventId" = $1
        `,
        [shift.eventId, deltaSeconds]
      )
    }

    return {
      events: eventsResult.rows,
      races: racesResult.rows,
    }
  })

  if (snapshot.events.length === 0 && snapshot.races.length === 0) {
    return async () => {}
  }

  return registerPendingRestore(async (client) => {
    if (snapshot.events.length > 0) {
      await client.query(
        `
          UPDATE "Event" AS e
          SET "startTime" = v."startTime",
              "endTime" = v."endTime"
          FROM UNNEST($1::text[], $2::timestamp[], $3::timestamp[]) AS v(id, "startTime", "endTime")
          WHERE e."id" = v.id
        `,
        [
          snapshot.events.map((row) => row.id),
          snapshot.events.map((row) => row.startTime),
          snapshot.events.map((row) => row.endTime),
        ]
      )
    }

    if (snapshot.races.length > 0) {
      await client.query(
        `
          UPDATE "Race" AS r
          SET "startTime" = v."startTime",
              "endTime" = v."endTime"
          FROM UNNEST($1::text[], $2::timestamp[], $3::timestamp[]) AS v(id, "startTime", "endTime")
          WHERE r."id" = v.id
        `,
        [
          snapshot.races.map((row) => row.id),
          snapshot.races.map((row) => row.startTime),
          snapshot.races.map((row) => row.endTime),
        ]
      )
    }
  })
}

/**
 * Restores all pending E2E database snapshots atomically in reverse (LIFO) order.
 * Safe to call repeatedly and leaves snapshots queued if the SQL transaction fails.
 */
export async function restoreE2eDatabaseState(): Promise<void> {
  const activeRestores = pendingDbRestores.filter((entry) => !entry.restored)
  if (activeRestores.length === 0) return

  const lifoRestores = [...activeRestores].reverse()
  await withE2eTransaction(async (client) => {
    for (const entry of lifoRestores) {
      await entry.run(client)
    }
  })

  for (const entry of activeRestores) {
    entry.restored = true
    const idx = pendingDbRestores.indexOf(entry)
    if (idx !== -1) {
      pendingDbRestores.splice(idx, 1)
    }
  }
}

/**
 * Removes synthetic E2E users (and any cascading rows) so they never pollute
 * `/roster` or the Dev Mode login picker after E2E runs.
 */
export async function cleanupE2eUsers(): Promise<void> {
  await withE2eDb(async (client) => {
    await client.query(`DELETE FROM "Registration" WHERE "userId" = ANY($1::text[])`, [
      ALL_E2E_USER_IDS,
    ])
    await client.query(`DELETE FROM "User" WHERE "id" = ANY($1::text[])`, [ALL_E2E_USER_IDS])
  })
}
