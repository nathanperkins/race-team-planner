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

/**
 * Builds the pg PoolConfig for PrismaPg.
 *
 * Unlike Prisma 6's Rust engine (which defaulted to sslmode=prefer), node-postgres
 * defaults to ssl=false when sslmode is omitted from DATABASE_URL. For remote hosts
 * (e.g. Supabase Supavisor), enforce TLS by default unless sslmode is explicitly set
 * in the connection string.
 */
export function buildPrismaPgConfig(connectionString: string | undefined): PoolConfig {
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
    const hasExplicitSslMode = parsed.searchParams.has('sslmode')

    if (!LOCAL_DB_HOSTS.has(hostname) && !hasExplicitSslMode) {
      // Matches libpq sslmode=require: encrypts traffic in transit and works
      // with Supabase Supavisor's pooler certificate without custom CA bundling.
      config.ssl = { rejectUnauthorized: false }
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
