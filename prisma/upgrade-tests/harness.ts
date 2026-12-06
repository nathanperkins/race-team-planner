import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { PrismaClient } from '@/lib/generated/prisma/client'
import { createLogger } from '@/lib/logger'
import type { MigrationUpgradeSpec } from './types'

const logger = createLogger('migration-upgrade-harness')

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const SAFE_DB_IDENTIFIER_RE = /^[a-z0-9_]+$/

/**
 * Validates that a PostgreSQL connection URL targets a local test instance so
 * the upgrade harness can never accidentally create or drop databases on a
 * remote, staging, or production server.
 */
export function parseLocalTestDatabaseUrl(rawUrl: string | undefined): URL {
  if (!rawUrl) {
    throw new Error(
      'DATABASE_URL_TEST is not set. Start the local test database with `npm run db:test`.'
    )
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('DATABASE_URL_TEST is not a valid URL.')
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error(
      `DATABASE_URL_TEST must use postgres/postgresql protocol, got ${parsed.protocol}`
    )
  }

  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to run migration upgrade harness against non-local host "${parsed.hostname}". ` +
        'DATABASE_URL_TEST must point to localhost, 127.0.0.1, or ::1.'
    )
  }

  return parsed
}

function buildDatabaseUrl(baseUrl: URL, databaseName: string): string {
  const cloned = new URL(baseUrl.toString())
  cloned.pathname = `/${databaseName}`
  return cloned.toString()
}

function buildTempDatabaseName(specName: string): string {
  const sanitized = specName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20)
  const suffix = `${process.pid}_${randomBytes(4).toString('hex')}`
  const dbName = `upgrade_test_${sanitized || 'spec'}_${suffix}`.slice(0, 63)

  if (!SAFE_DB_IDENTIFIER_RE.test(dbName)) {
    throw new Error(`Generated unsafe temporary database name: ${dbName}`)
  }
  return dbName
}

function resolvePrismaBin(repoRoot: string): string {
  const binName = process.platform === 'win32' ? 'prisma.cmd' : 'prisma'
  const localBin = path.join(repoRoot, 'node_modules', '.bin', binName)
  if (!existsSync(localBin)) {
    throw new Error(`Prisma CLI binary not found at ${localBin}. Run \`npm install\` first.`)
  }
  return localBin
}

function runPrismaCommand(args: string[], dbUrl: string, repoRoot: string): string {
  const prismaBin = resolvePrismaBin(repoRoot)
  try {
    return execFileSync(prismaBin, args, {
      cwd: repoRoot,
      env: {
        ...process.env,
        DATABASE_URL: dbUrl,
        DIRECT_URL: dbUrl,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (err) {
    const execErr = err as {
      status?: number | null
      stdout?: string | Buffer
      stderr?: string | Buffer
      message?: string
    }
    const stdout = execErr.stdout ? String(execErr.stdout).trim() : ''
    const stderr = execErr.stderr ? String(execErr.stderr).trim() : ''
    throw new Error(
      `Prisma command failed (exit ${execErr.status ?? 'unknown'}): prisma ${args.join(' ')}\n` +
        (stdout ? `--- stdout ---\n${stdout}\n` : '') +
        (stderr ? `--- stderr ---\n${stderr}\n` : '') +
        (!stdout && !stderr && execErr.message ? execErr.message : '')
    )
  }
}

function listMigrationDirectories(migrationsDir: string): string[] {
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

function preparePreUpgradeConfig(
  repoRoot: string,
  fromMigration: string
): { tempDir: string; tempConfigPath: string; appliedCount: number } {
  const migrationsDir = path.join(repoRoot, 'prisma', 'migrations')
  const allMigrations = listMigrationDirectories(migrationsDir)

  if (!allMigrations.includes(fromMigration)) {
    throw new Error(
      `fromMigration "${fromMigration}" was not found in ${migrationsDir}. ` +
        `Available latest migrations: ${allMigrations.slice(-5).join(', ')}`
    )
  }

  const preUpgradeMigrations = allMigrations.filter((name) => name <= fromMigration)
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'rtp-upgrade-test-'))
  const tempMigrationsDir = path.join(tempDir, 'migrations')
  mkdirSync(tempMigrationsDir, { recursive: true })

  const lockFile = path.join(migrationsDir, 'migration_lock.toml')
  if (existsSync(lockFile)) {
    cpSync(lockFile, path.join(tempMigrationsDir, 'migration_lock.toml'))
  }

  for (const migration of preUpgradeMigrations) {
    cpSync(path.join(migrationsDir, migration), path.join(tempMigrationsDir, migration), {
      recursive: true,
    })
  }

  const schemaPath = path.join(repoRoot, 'prisma', 'schema.prisma')
  const tempConfigPath = path.join(tempDir, 'prisma.config.mjs')
  writeFileSync(
    tempConfigPath,
    [
      'export default {',
      `  schema: ${JSON.stringify(schemaPath)},`,
      '  migrations: {',
      `    path: ${JSON.stringify(tempMigrationsDir)},`,
      '  },',
      '  datasource: {',
      '    url: process.env.DIRECT_URL || process.env.DATABASE_URL,',
      '  },',
      '};',
      '',
    ].join('\n'),
    'utf8'
  )

  return { tempDir, tempConfigPath, appliedCount: preUpgradeMigrations.length }
}

/**
 * Executes a full end-to-end migration upgrade test against an isolated
 * temporary database in the local PostgreSQL test server:
 *
 * 1. Creates a unique temporary database (`upgrade_test_*`) and deploys all
 *    migrations up to and including `spec.fromMigration`.
 * 2. Seeds pre-upgrade production-shaped data via `spec.seedBeforeUpgrade`.
 * 3. Runs real `prisma migrate deploy` using the repository's full migrations,
 *    runs a second `prisma migrate deploy` to verify idempotency, and runs
 *    `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`
 *    to guarantee zero schema drift.
 * 4. Runs `spec.verifyAfterUpgrade` with both raw `pg.Client` and typed `PrismaClient`.
 * 5. Unconditionally drops the temporary database and cleans up temp files.
 */
export async function runMigrationUpgradeTest(spec: MigrationUpgradeSpec): Promise<void> {
  const repoRoot = process.cwd()
  const baseUrl = parseLocalTestDatabaseUrl(process.env.DATABASE_URL_TEST)
  const adminUrl = buildDatabaseUrl(baseUrl, 'postgres')
  const tempDbName = buildTempDatabaseName(spec.name)
  const tempDbUrl = buildDatabaseUrl(baseUrl, tempDbName)

  const adminClient = new pg.Client({ connectionString: adminUrl })
  let seedClient: pg.Client | null = null
  let verifyClient: pg.Client | null = null
  let prisma: PrismaClient | null = null
  let tempDir: string | null = null
  let dbCreated = false

  try {
    await adminClient.connect()
    await adminClient.query(`CREATE DATABASE "${tempDbName}"`)
    dbCreated = true

    // Step 1: Deploy all migrations <= spec.fromMigration onto the fresh temp DB
    const prepared = preparePreUpgradeConfig(repoRoot, spec.fromMigration)
    tempDir = prepared.tempDir
    logger.debug(
      {
        spec: spec.name,
        tempDbName,
        fromMigration: spec.fromMigration,
        count: prepared.appliedCount,
      },
      'Deploying pre-upgrade migrations'
    )
    runPrismaCommand(
      ['migrate', 'deploy', '--config', prepared.tempConfigPath],
      tempDbUrl,
      repoRoot
    )

    // Step 2: Seed realistic pre-upgrade data using raw SQL
    seedClient = new pg.Client({ connectionString: tempDbUrl })
    await seedClient.connect()
    await spec.seedBeforeUpgrade(seedClient)
    await seedClient.end()
    seedClient = null

    // Step 3: Live upgrade via real `prisma migrate deploy` + idempotency + zero-drift check
    runPrismaCommand(['migrate', 'deploy'], tempDbUrl, repoRoot)
    runPrismaCommand(['migrate', 'deploy'], tempDbUrl, repoRoot)
    runPrismaCommand(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      tempDbUrl,
      repoRoot
    )

    // Step 4: Verify upgraded state with both raw SQL and typed PrismaClient
    verifyClient = new pg.Client({ connectionString: tempDbUrl })
    await verifyClient.connect()
    const adapter = new PrismaPg({ connectionString: tempDbUrl })
    prisma = new PrismaClient({ adapter, log: [] })

    await spec.verifyAfterUpgrade({ client: verifyClient, prisma })
  } finally {
    if (prisma) {
      await prisma.$disconnect().catch(() => {})
    }
    if (verifyClient) {
      await verifyClient.end().catch(() => {})
    }
    if (seedClient) {
      await seedClient.end().catch(() => {})
    }
    if (dbCreated) {
      await adminClient
        .query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`)
        .catch((err) => {
          logger.error({ err, tempDbName }, 'Failed to drop temporary upgrade test database')
        })
    }
    await adminClient.end().catch(() => {})
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true })
    }
  }
}
