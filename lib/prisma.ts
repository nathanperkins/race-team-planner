import { readFileSync } from 'fs'
import path from 'path'
import tls from 'tls'
import type { PoolConfig } from 'pg'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@/lib/generated/prisma/client'
import { createLogger } from '@/lib/logger'

const logger = createLogger('prisma')

const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'host.docker.internal',
  'db',
  'db-test',
])

const BUNDLED_SUPABASE_CA_PATH = path.resolve(process.cwd(), 'certs/supabase-prod-ca-2021.crt')

let cachedBundledSupabaseCa: string | null | undefined

function loadBundledSupabaseCa(): string | null {
  if (cachedBundledSupabaseCa !== undefined) {
    return cachedBundledSupabaseCa
  }
  try {
    cachedBundledSupabaseCa = readFileSync(BUNDLED_SUPABASE_CA_PATH, 'utf8')
  } catch (err) {
    logger.warn(
      { err, path: BUNDLED_SUPABASE_CA_PATH },
      'Bundled Supabase CA certificate not found; falling back to default root CAs'
    )
    cachedBundledSupabaseCa = null
  }
  return cachedBundledSupabaseCa
}

/**
 * Returns the trusted root CA list for remote PostgreSQL TLS verification:
 * Node.js default root CAs + bundled Supabase Root 2021 CA + optional env overrides.
 */
export function getTrustedDatabaseCAs(env: NodeJS.ProcessEnv = process.env): string[] {
  const cas: string[] = [...tls.rootCertificates]

  const bundledCa = loadBundledSupabaseCa()
  if (bundledCa) {
    cas.push(bundledCa)
  }

  const inlineCa = env.DATABASE_CA_CERT?.trim()
  if (inlineCa) {
    cas.push(inlineCa.replace(/\\n/g, '\n'))
  }

  const rootCertPath = env.PGSSLROOTCERT?.trim()
  if (rootCertPath && rootCertPath !== 'system') {
    try {
      cas.push(readFileSync(rootCertPath, 'utf8'))
    } catch (err) {
      logger.warn({ err, path: rootCertPath }, 'Failed to read PGSSLROOTCERT file')
    }
  }

  return cas
}

/**
 * Builds the pg PoolConfig for PrismaPg.
 *
 * Unlike Prisma 6's Rust engine (which defaulted to sslmode=prefer), node-postgres
 * defaults to ssl=false when sslmode is omitted from DATABASE_URL. For remote hosts
 * (e.g. Supabase Supavisor), enforce strict TLS certificate + hostname verification
 * (`rejectUnauthorized: true`) using Node's root CAs plus the bundled Supabase Root 2021 CA.
 *
 * Note: node-postgres overwrites `config.ssl` with `{}` whenever `sslmode` is present
 * in `connectionString`, so for verified modes without an explicit `sslrootcert` we strip
 * `sslmode` from the URL and supply `config.ssl` explicitly with our trusted CA bundle.
 */
export function buildPrismaPgConfig(
  connectionString: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): PoolConfig {
  const config: PoolConfig = {
    connectionString,
    connectionTimeoutMillis: 10_000,
  }

  if (!connectionString) {
    return config
  }

  try {
    const parsed = new URL(connectionString)
    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()

    if (LOCAL_DB_HOSTS.has(hostname)) {
      return config
    }

    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase()
    const hasExplicitSslRootCert = parsed.searchParams.has('sslrootcert')

    if (sslMode === 'disable' || sslMode === 'no-verify' || hasExplicitSslRootCert) {
      return config
    }

    if (parsed.searchParams.has('sslmode')) {
      parsed.searchParams.delete('sslmode')
      config.connectionString = parsed.toString()
    }

    config.ssl = {
      rejectUnauthorized: true,
      ca: getTrustedDatabaseCAs(env),
    }
  } catch {
    // Let pg handle/report malformed connection strings when connecting.
  }

  return config
}

const prismaClientSingleton = () => {
  const adapter = new PrismaPg(buildPrismaPgConfig(process.env.DATABASE_URL), {
    onPoolError: (err) => {
      logger.error({ err }, 'PostgreSQL connection pool error')
    },
    onConnectionError: (err) => {
      logger.error({ err }, 'PostgreSQL connection error')
    },
  })

  return new PrismaClient({ adapter })
}

type PrismaClientSingleton = ReturnType<typeof prismaClientSingleton>

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClientSingleton | undefined
}

const prisma = globalForPrisma.prisma ?? prismaClientSingleton()
globalForPrisma.prisma = prisma

export default prisma
