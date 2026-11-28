import { PrismaAdapter } from '@auth/prisma-adapter'
import type { PrismaClient } from '@/lib/generated/prisma/client'

type AdapterAccountInput = Parameters<
  NonNullable<ReturnType<typeof PrismaAdapter>['linkAccount']>
>[0]

export const STRIPPED_ACCOUNT_FIELDS = new Set([
  'access_token',
  'refresh_token',
  'id_token',
  'expires_at',
  'token_type',
  'scope',
  'session_state',
])

export function stripOAuthTokens(account: AdapterAccountInput): AdapterAccountInput {
  return Object.fromEntries(
    Object.entries(account).filter(([key]) => !STRIPPED_ACCOUNT_FIELDS.has(key))
  ) as AdapterAccountInput
}

/**
 * Wraps Auth.js's PrismaAdapter to ensure unused OAuth token/metadata fields
 * are never persisted to the Account table (#237 / #217).
 */
export function createAuthAdapter(client: PrismaClient) {
  const baseAdapter = PrismaAdapter(client)
  return {
    ...baseAdapter,
    linkAccount: (data: AdapterAccountInput) => baseAdapter.linkAccount!(stripOAuthTokens(data)),
  }
}
