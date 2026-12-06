/**
 * Real PostgreSQL migration upgrade-path integration tests (#369).
 *
 * For each registered release upgrade spec, spins up a fresh temporary database
 * inside the local PostgreSQL test server, migrates it to the previous release's
 * final migration, seeds realistic production-shaped data, executes real
 * `prisma migrate deploy` through all newer migrations, checks idempotency and
 * zero schema drift against `prisma/schema.prisma`, and verifies backfilled data
 * integrity and post-upgrade PrismaClient CRUD.
 *
 * Run with: npm run db:test && npm run test:integration
 */
import { describe, it } from 'vitest'
import { runMigrationUpgradeTest } from './upgrade-tests/harness'
import type { MigrationUpgradeSpec } from './upgrade-tests/types'
import { v174ToV180UpgradeSpec } from './upgrade-tests/v1-7-4-to-v1-8-0'

const UPGRADE_SPECS: MigrationUpgradeSpec[] = [v174ToV180UpgradeSpec]

describe.each(UPGRADE_SPECS)('Prisma migration upgrade path: $name', (spec) => {
  it(`upgrades cleanly from ${spec.fromMigration} with zero schema drift and intact data`, async () => {
    await runMigrationUpgradeTest(spec)
  }, 60_000)
})
