// @vitest-environment node
import crypto from 'crypto'
import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { buildPrismaPgConfig, getTrustedDatabaseCAs } from './prisma'

const EXPECTED_SUPABASE_ROOT_CA_SHA256 =
  '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA'

describe('buildPrismaPgConfig', () => {
  it('bundles the verified Supabase Root 2021 CA certificate', () => {
    const pem = readFileSync(path.resolve(process.cwd(), 'certs/supabase-prod-ca-2021.crt'), 'utf8')
    const cert = new crypto.X509Certificate(pem)
    expect(cert.fingerprint256).toBe(EXPECTED_SUPABASE_ROOT_CA_SHA256)
    expect(cert.ca).toBe(true)

    const cas = getTrustedDatabaseCAs({ NODE_ENV: 'test' })
    expect(cas).toContain(pem)
  })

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

  it('enforces strict TLS verification with trusted CAs for remote hosts when sslmode is omitted', () => {
    const config = buildPrismaPgConfig(
      'postgresql://postgres.proj:pw@aws-0-us-west-2.pooler.supabase.com:6543/postgres?pgbouncer=true'
    )

    expect(config.connectionTimeoutMillis).toBe(10_000)
    expect(config.ssl).toEqual(
      expect.objectContaining({
        rejectUnauthorized: true,
        ca: expect.arrayContaining([expect.stringContaining('BEGIN CERTIFICATE')]),
      })
    )
  })

  it('strips sslmode=verify-full and sslmode=require so node-postgres retains the trusted CA bundle', () => {
    for (const mode of ['verify-full', 'require']) {
      const config = buildPrismaPgConfig(
        `postgresql://postgres:pw@db.proj.supabase.co:5432/postgres?sslmode=${mode}`
      )

      expect(config.connectionString).toBe(
        'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres'
      )
      expect(config.ssl).toEqual(
        expect.objectContaining({
          rejectUnauthorized: true,
          ca: expect.arrayContaining([expect.stringContaining('BEGIN CERTIFICATE')]),
        })
      )
    }
  })

  it('defers to pg-connection-string when sslmode=disable, sslmode=no-verify, or sslrootcert is explicitly set', () => {
    for (const query of [
      'sslmode=disable',
      'sslmode=no-verify',
      'sslmode=verify-full&sslrootcert=/tmp/ca.crt',
    ]) {
      const url = `postgresql://postgres:pw@db.proj.supabase.co:5432/postgres?${query}`
      const config = buildPrismaPgConfig(url)
      expect(config.connectionString).toBe(url)
      expect(config.ssl).toBeUndefined()
    }
  })

  it('appends inline DATABASE_CA_CERT when provided', () => {
    const cas = getTrustedDatabaseCAs({
      NODE_ENV: 'test',
      DATABASE_CA_CERT: '-----BEGIN CERTIFICATE-----\\nTEST\\n-----END CERTIFICATE-----',
    })
    expect(cas).toContain('-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----')
  })

  it('handles undefined DATABASE_URL safely during build time', () => {
    const config = buildPrismaPgConfig(undefined)

    expect(config.connectionString).toBeUndefined()
    expect(config.connectionTimeoutMillis).toBe(10_000)
    expect(config.ssl).toBeUndefined()
  })
})
