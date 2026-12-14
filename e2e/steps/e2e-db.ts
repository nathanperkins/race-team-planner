import { config as loadDotenv } from 'dotenv'
import { Client } from 'pg'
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
