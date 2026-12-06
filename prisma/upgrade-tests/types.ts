import type pg from 'pg'
import type { PrismaClient } from '@/lib/generated/prisma/client'

/**
 * Context passed to `MigrationUpgradeSpec.verifyAfterUpgrade` after all
 * post-`fromMigration` migrations have been deployed to the temporary database.
 */
export interface UpgradeVerificationContext {
  /** Raw `pg.Client` connected to the upgraded temporary database. */
  client: pg.Client
  /** Typed `PrismaClient` (current schema) connected to the upgraded temporary database. */
  prisma: PrismaClient
}

/**
 * Declarative specification for a single-version Prisma migration upgrade test.
 *
 * Each spec validates upgrading a realistic populated database from the final
 * migration of a previous release (`fromMigration`) through all newer migrations
 * up to the current `prisma/schema.prisma`.
 */
export interface MigrationUpgradeSpec {
  /** Human-readable upgrade label, e.g. `'v1.7.4 -> v1.8.0'`. */
  name: string
  /**
   * Exact directory name inside `prisma/migrations/` corresponding to the
   * previous release's final migration (e.g. `'20261203080000_add_event_race_week_num'`).
   * The harness applies all migrations `<= fromMigration` before seeding.
   */
  fromMigration: string
  /**
   * Inserts realistic pre-upgrade production-shaped data at `fromMigration` using
   * raw SQL via `pg.Client` (since the generated `PrismaClient` targets the
   * post-upgrade schema).
   */
  seedBeforeUpgrade: (client: pg.Client) => Promise<void>
  /**
   * Asserts backfilled data integrity, defaults, constraints, zero data loss,
   * and post-upgrade typed `PrismaClient` CRUD after `prisma migrate deploy` runs.
   */
  verifyAfterUpgrade: (context: UpgradeVerificationContext) => Promise<void>
}
