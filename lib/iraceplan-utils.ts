export const MAX_IRACEPLAN_URL_LENGTH = 512

export const IRACEPLAN_URL_HINT =
  'Must be an https://iraceplan.com/... or https://*.iraceplan.com/... URL.'

const CONTROL_OR_WHITESPACE_PATTERN = /[\s\u0000-\u001f\u007f]/
const SUBDOMAIN_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export type IRacePlanUrlValidationResult =
  { valid: true; url: string | null } | { valid: false; error: string }

function isAllowedIRacePlanHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  if (normalized === 'iraceplan.com') return true
  if (!normalized.endsWith('.iraceplan.com')) return false

  const subdomainPrefix = normalized.slice(0, -'.iraceplan.com'.length)
  if (!subdomainPrefix) return false

  return subdomainPrefix.split('.').every((label) => SUBDOMAIN_LABEL_PATTERN.test(label))
}

/**
 * Strictly validates and normalizes an iRacePlan strategy URL.
 *
 * Rules:
 * - Empty/whitespace/null clears the URL (`{ valid: true, url: null }`).
 * - Must use `https:` only (rejects `http:`, `javascript:`, `data:`, etc.).
 * - Hostname must be `iraceplan.com` or a valid `*.iraceplan.com` subdomain.
 * - Rejects embedded credentials (`user:pass@`), non-default ports, whitespace/control chars,
 *   and URLs longer than 512 characters.
 */
export function validateIRacePlanUrl(raw: string | null | undefined): IRacePlanUrlValidationResult {
  if (raw === null || raw === undefined) {
    return { valid: true, url: null }
  }

  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { valid: true, url: null }
  }

  if (trimmed.length > MAX_IRACEPLAN_URL_LENGTH) {
    return {
      valid: false,
      error: `iRacePlan URL must be ${MAX_IRACEPLAN_URL_LENGTH} characters or fewer.`,
    }
  }

  if (CONTROL_OR_WHITESPACE_PATTERN.test(trimmed)) {
    return {
      valid: false,
      error: 'iRacePlan URL cannot contain spaces or control characters.',
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      valid: false,
      error: `Enter a valid iRacePlan URL. ${IRACEPLAN_URL_HINT}`,
    }
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      error: `iRacePlan URL must start with https://. ${IRACEPLAN_URL_HINT}`,
    }
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: 'iRacePlan URL cannot include embedded credentials.',
    }
  }

  if (parsed.port !== '') {
    return {
      valid: false,
      error: 'iRacePlan URL cannot specify a custom port.',
    }
  }

  if (!isAllowedIRacePlanHostname(parsed.hostname)) {
    return {
      valid: false,
      error: `Only iraceplan.com links are allowed. ${IRACEPLAN_URL_HINT}`,
    }
  }

  return { valid: true, url: parsed.toString() }
}

/**
 * Defense-in-depth runtime guard before rendering an iRacePlan link in HTML or Discord.
 */
export function isSafeIRacePlanUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false
  const result = validateIRacePlanUrl(value)
  return result.valid && result.url !== null
}

/**
 * Escapes characters that can terminate a Discord Markdown link (`[label](url)`).
 */
export function toSafeDiscordMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/</g, '%3C').replace(/>/g, '%3E')
}
