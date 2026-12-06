# Prisma Migration Upgrade-Path Tests

This directory holds declarative single-version upgrade specs that verify real `prisma migrate deploy` upgrades against populated pre-upgrade PostgreSQL databases.

## How It Works

For each registered `MigrationUpgradeSpec`, [`harness.ts`](./harness.ts):

1. Validates that `DATABASE_URL_TEST` points to a local PostgreSQL instance (`localhost`, `127.0.0.1`, or `::1`).
2. Creates an isolated temporary database (`upgrade_test_*`) and deploys only migrations `<= spec.fromMigration` via `prisma migrate deploy --config <tempConfig>`.
3. Runs `spec.seedBeforeUpgrade(client)` with raw SQL (`pg.Client`) to populate realistic pre-upgrade production data and edge cases.
4. Runs real `prisma migrate deploy` using the repository's full `prisma/migrations/` directory, runs a second `prisma migrate deploy` to confirm idempotency, and runs `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` to guarantee zero schema drift.
5. Runs `spec.verifyAfterUpgrade({ client, prisma })` to verify backfilled data, defaults, constraints, zero data loss, and post-upgrade typed `PrismaClient` CRUD.
6. Unconditionally drops the temporary database (`DROP DATABASE IF EXISTS ... WITH (FORCE)`) and deletes temporary files in `finally`.

## Adding the Next Release Upgrade Spec (e.g. `v1.8.0 -> v1.9.0`)

1. **Find the previous release's final migration:** Inspect `prisma/migrations/` at the previous release tag (e.g. `git show v1.8.0:prisma/migrations` or `ls prisma/migrations/`).
2. **Create a new spec file** under `prisma/upgrade-tests/` (e.g. `v1-8-0-to-v1-9-0.ts`) implementing `MigrationUpgradeSpec` from `./types`:
   - `name`: `'v1.8.0 -> v1.9.0'`
   - `fromMigration`: exact migration folder name from step 1
   - `seedBeforeUpgrade(client)`: raw SQL inserts covering realistic data and edge cases touched by the new release's migrations
   - `verifyAfterUpgrade({ client, prisma })`: assertions on backfills, defaults, constraints, zero data loss, and new Prisma Client CRUD
3. **Register the spec** in [`prisma/migration-upgrade.integration.test.ts`](../migration-upgrade.integration.test.ts) by adding it to `UPGRADE_SPECS`.

## Running Locally

```bash
npm run db:test && npm run test:integration
```
