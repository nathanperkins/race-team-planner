import { describe, expect, it } from 'vitest'
import { buildPrismaPgConfig } from './prisma'

describe('buildPrismaPgConfig', () => {
  it('sets connectionTimeoutMillis and leaves ssl unset for localhost URLs', () => {
    const config = buildPrismaPgConfig('postgresql://postgres:password@localhost:5432/postgres')

    expect(config.connectionTimeoutMillis).toBe(10_000)
    expect(config.ssl).toBeUndefined()
  })

  it('leaves ssl unset for local Docker Postgres hosts', () => {
    for (const host of ['127.0.0.1', 'host.docker.internal', 'db', 'db-test']) {
      const config = buildPrismaPgConfig(`postgresql://postgres:password@${host}:5432/postgres`)
      expect(config.ssl).toBeUndefined()
    }
  })

  it('enables TLS by default for remote hosts like Supabase when sslmode is omitted', () => {
    const config = buildPrismaPgConfig(
      'postgresql://postgres.proj:pw@aws-0-us-west-2.pooler.supabase.com:6543/postgres?pgbouncer=true'
    )

    expect(config.connectionTimeoutMillis).toBe(10_000)
    expect(config.ssl).toEqual({ rejectUnauthorized: false })
  })

  it('defers to pg-connection-string when sslmode is explicitly specified in the URL', () => {
    const config = buildPrismaPgConfig(
      'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres?sslmode=verify-full'
    )

    expect(config.ssl).toBeUndefined()
  })

  it('handles undefined DATABASE_URL safely during build time', () => {
    const config = buildPrismaPgConfig(undefined)

    expect(config.connectionString).toBeUndefined()
    expect(config.connectionTimeoutMillis).toBe(10_000)
    expect(config.ssl).toBeUndefined()
  })
})
