import { writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { logger } from '../lib/logger'
import { IRACING_FETCH_TIMEOUT_MS, isRecord, validateIRacingDataLink } from '../lib/iracing/client'
import { iracingLinkWrapperSchema, iracingOAuthTokenResponseSchema } from '../lib/iracing/schemas'

/**
 * iRacing Masking Logic
 */
function maskCredential(plain: string, salt: string): string {
  const normalizedSalt = salt.trim().toLowerCase()
  const combined = plain + normalizedSalt
  const hash = crypto.createHash('sha256').update(combined).digest()
  return hash.toString('base64')
}

/**
 * Self-contained OAuth flow
 */
async function getAccessToken(): Promise<string | null> {
  const clientId = process.env.IRACING_CLIENT_ID
  const clientSecret = process.env.IRACING_CLIENT_SECRET
  const username = process.env.IRACING_USERNAME
  const password = process.env.IRACING_PASSWORD

  if (!clientId || !clientSecret || !username || !password) {
    logger.error('Missing iRacing credentials in .env')
    return null
  }

  try {
    const maskedSecret = maskCredential(clientSecret, clientId)
    const maskedPassword = maskCredential(password, username)

    const params = new URLSearchParams()
    params.append('grant_type', 'password_limited')
    params.append('username', username)
    params.append('password', maskedPassword)
    params.append('client_id', clientId)
    params.append('client_secret', maskedSecret)
    params.append('scope', 'iracing.auth')

    const response = await fetch('https://oauth.iracing.com/oauth2/token', {
      method: 'POST',
      body: params,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      redirect: 'error',
      signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
    })

    if (!response.ok) {
      logger.error('Auth failed: %d %s', response.status, response.statusText)
      return null
    }
    const data: unknown = await response.json()
    const parsed = iracingOAuthTokenResponseSchema.safeParse(data)
    if (!parsed.success) {
      logger.error(
        { issuePaths: parsed.error.issues.map((issue) => issue.path.join('.')) },
        'iRacing OAuth response failed schema validation'
      )
      return null
    }
    return parsed.data.access_token
  } catch (error) {
    logger.error({ errorName: error instanceof Error ? error.name : 'UnknownError' }, 'Auth error')
    return null
  }
}

/**
 * Self-contained Fetch with Link following
 */
async function fetchFromIRacing(endpoint: string, token: string): Promise<unknown> {
  if (!endpoint.startsWith('/data/')) {
    throw new Error('Invalid iRacing API endpoint: must start with /data/')
  }
  const resolvedEndpoint = new URL(endpoint, 'https://members-ng.iracing.com')
  if (
    resolvedEndpoint.origin !== 'https://members-ng.iracing.com' ||
    !resolvedEndpoint.pathname.startsWith('/data/')
  ) {
    throw new Error('Invalid iRacing API endpoint: must start with /data/')
  }

  const response = await fetch(resolvedEndpoint.toString(), {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
  })

  if (!response.ok) {
    throw new Error(`iRacing API Request Failed: ${response.status} ${response.statusText}`)
  }

  const data: unknown = await response.json()
  // iRacing often returns a wrapper with a 'link' property where the JSON actually resides
  if (isRecord(data) && 'link' in data && data.link !== undefined && data.link !== null) {
    const parsed = iracingLinkWrapperSchema.safeParse(data)
    if (!parsed.success) {
      throw new Error('Invalid iRacing data link URL')
    }
    const validatedLink = validateIRacingDataLink(parsed.data.link)
    logger.info(
      { target: `${validatedLink.origin}${validatedLink.pathname}` },
      'Following iRacing data link'
    )
    const dataResponse = await fetch(validatedLink.toString(), {
      redirect: 'error',
      signal: AbortSignal.timeout(IRACING_FETCH_TIMEOUT_MS),
    })
    if (!dataResponse.ok) {
      throw new Error(
        `iRacing Link Request Failed: ${dataResponse.status} ${dataResponse.statusText}`
      )
    }
    const linkData: unknown = await dataResponse.json()
    return linkData
  }
  return data
}

const ENDPOINTS = [
  { name: 'seasons', path: '/data/series/seasons' },
  { name: 'car_classes', path: '/data/carclass/get' },
  { name: 'cars', path: '/data/car/get' },
  { name: 'tracks', path: '/data/track/get' },
  { name: 'series', path: '/data/series/get' },
  { name: 'member_info', path: '/data/member/info' },
  { name: 'licenses', path: '/data/lookup/licenses' },
]

async function main() {
  if (existsSync('.env')) {
    process.loadEnvFile()
  }

  logger.info('Authenticating with iRacing...')
  const token = await getAccessToken()

  if (!token) {
    process.exit(1)
  }

  const outputDir = path.join(process.cwd(), 'raw_data')
  await mkdir(outputDir, { recursive: true })

  for (const endpoint of ENDPOINTS) {
    logger.info(`Fetching ${endpoint.name} [${endpoint.path}]...`)
    try {
      const data = await fetchFromIRacing(endpoint.path, token)
      const fileName = `${endpoint.name}.json`
      const filePath = path.join(outputDir, fileName)
      await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8')
      logger.info(`✅ Saved to raw_data/${fileName}`)
    } catch (error) {
      logger.error({ err: error, endpoint: endpoint.name }, '❌ Failed to fetch endpoint')
    }
  }
}

main().catch((err) => {
  logger.error({ err }, 'Fatal error')
  process.exit(1)
})
