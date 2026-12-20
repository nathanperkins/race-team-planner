import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TraceFlags } from '@opentelemetry/api'
import type * as OtelApiModule from '@opentelemetry/api'

const mockGetActiveSpan = vi.fn()

vi.mock('@opentelemetry/api', async (importOriginal) => {
  const actual = await importOriginal<typeof OtelApiModule>()
  return {
    ...actual,
    trace: {
      ...actual.trace,
      getActiveSpan: () => mockGetActiveSpan(),
    },
  }
})

import { buildGcpLogMixin, LOG_REDACT_PATHS, mapPinoLevelToGcpSeverity } from './logger'
import pino from 'pino'
import packageJson from '../package.json'

describe('lib/logger GCP Cloud Logging helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', '')
    vi.stubEnv('GCLOUD_PROJECT', '')
    vi.stubEnv('K_SERVICE', '')
    vi.stubEnv('K_REVISION', '')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('mapPinoLevelToGcpSeverity', () => {
    it('maps all Pino levels to valid Cloud Logging LogSeverity enum values', () => {
      expect(mapPinoLevelToGcpSeverity('trace')).toBe('DEBUG')
      expect(mapPinoLevelToGcpSeverity('debug')).toBe('DEBUG')
      expect(mapPinoLevelToGcpSeverity('info')).toBe('INFO')
      expect(mapPinoLevelToGcpSeverity('warn')).toBe('WARNING')
      expect(mapPinoLevelToGcpSeverity('error')).toBe('ERROR')
      expect(mapPinoLevelToGcpSeverity('fatal')).toBe('CRITICAL')
      expect(mapPinoLevelToGcpSeverity('unknown')).toBe('INFO')
    })
  })

  describe('buildGcpLogMixin', () => {
    it('adds Cloud Logging trace correlation fields when GOOGLE_CLOUD_PROJECT and active span exist', () => {
      vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'my-gcp-project')
      mockGetActiveSpan.mockReturnValue({
        spanContext: () => ({
          traceId: '1234567890abcdef1234567890abcdef',
          spanId: 'abcdef1234567890',
          traceFlags: TraceFlags.SAMPLED,
        }),
      })

      const mixin = buildGcpLogMixin({}, 30)

      expect(mixin).toEqual({
        'logging.googleapis.com/trace':
          'projects/my-gcp-project/traces/1234567890abcdef1234567890abcdef',
        'logging.googleapis.com/spanId': 'abcdef1234567890',
        'logging.googleapis.com/trace_sampled': true,
      })
    })

    it('sets trace_sampled to false when active span is unsampled', () => {
      vi.stubEnv('GCLOUD_PROJECT', 'fallback-project')
      mockGetActiveSpan.mockReturnValue({
        spanContext: () => ({
          traceId: '1234567890abcdef1234567890abcdef',
          spanId: 'abcdef1234567890',
          traceFlags: TraceFlags.NONE,
        }),
      })

      const mixin = buildGcpLogMixin({}, 30)

      expect(mixin['logging.googleapis.com/trace']).toBe(
        'projects/fallback-project/traces/1234567890abcdef1234567890abcdef'
      )
      expect(mixin['logging.googleapis.com/trace_sampled']).toBe(false)
    })

    it('omits trace fields when project ID is unset, no span is active, or traceId is all zeros', () => {
      mockGetActiveSpan.mockReturnValue({
        spanContext: () => ({
          traceId: '1234567890abcdef1234567890abcdef',
          spanId: 'abcdef1234567890',
          traceFlags: TraceFlags.SAMPLED,
        }),
      })
      expect(buildGcpLogMixin({}, 30)).toEqual({})

      vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'my-gcp-project')
      mockGetActiveSpan.mockReturnValue(undefined)
      expect(buildGcpLogMixin({}, 30)).toEqual({})

      mockGetActiveSpan.mockReturnValue({
        spanContext: () => ({
          traceId: '00000000000000000000000000000000',
          spanId: '0000000000000000',
          traceFlags: TraceFlags.NONE,
        }),
      })
      expect(buildGcpLogMixin({}, 30)).toEqual({})
    })

    it('adds Cloud Error Reporting stack_trace and serviceContext for error/fatal logs with Error stacks', () => {
      vi.stubEnv('K_SERVICE', 'iracing-team-planner')
      vi.stubEnv('K_REVISION', 'iracing-team-planner-00042')
      mockGetActiveSpan.mockReturnValue(undefined)

      const err = new Error('boom')
      const mixin = buildGcpLogMixin({ err }, 50)

      expect(mixin).toEqual({
        stack_trace: err.stack,
        serviceContext: {
          service: 'iracing-team-planner',
          version: 'iracing-team-planner-00042',
        },
      })
    })

    it('falls back to package version and default service name when K_SERVICE/K_REVISION are unset', () => {
      mockGetActiveSpan.mockReturnValue(undefined)

      const err = { stack: 'Error: custom\n    at fn (file.ts:1:1)' }
      const mixin = buildGcpLogMixin({ err }, 60)

      expect(mixin).toEqual({
        stack_trace: err.stack,
        serviceContext: {
          service: 'race-team-planner',
          version: packageJson.version,
        },
      })
    })

    it('does not add Error Reporting fields for warn/info logs or errors without stacks', () => {
      mockGetActiveSpan.mockReturnValue(undefined)

      expect(buildGcpLogMixin({ err: new Error('warned') }, 40)).toEqual({})
      expect(buildGcpLogMixin({ err: 'plain string error' }, 50)).toEqual({})
      expect(buildGcpLogMixin({}, 50)).toEqual({})
    })

    it('populates Cloud Error Reporting stack_trace and serviceContext for ConsecutiveSyncFailureError', async () => {
      const { ConsecutiveSyncFailureError, UserFacingError } = await import('./errors')
      vi.stubEnv('K_SERVICE', 'iracing-team-planner')
      vi.stubEnv('K_REVISION', 'iracing-team-planner-00099')
      mockGetActiveSpan.mockReturnValue(undefined)

      const err = new ConsecutiveSyncFailureError(3, 'iRacing API 503')
      expect(err).not.toBeInstanceOf(UserFacingError)

      const mixin = buildGcpLogMixin({ err }, 50)
      expect(mixin.stack_trace).toContain(
        'ConsecutiveSyncFailureError: iRacing cron sync failed 3 consecutive times: iRacing API 503'
      )
      expect(mixin.serviceContext).toEqual({
        service: 'iracing-team-planner',
        version: 'iracing-team-planner-00099',
      })
    })
  })

  describe('LOG_REDACT_PATHS', () => {
    it('redacts sensitive credentials and auth headers from serialized Pino logs', () => {
      const chunks: string[] = []
      const testLogger = pino(
        {
          redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
        },
        {
          write: (chunk: string) => {
            chunks.push(chunk)
          },
        }
      )

      testLogger.info(
        {
          password: 'super-secret-password',
          req: { headers: { authorization: 'Bearer secret-token', cookie: 'session=abc' } },
          nested: { client_secret: 'client-secret-value' },
          safeField: 'visible',
        },
        'test log'
      )

      const parsed = JSON.parse(chunks[0])
      expect(parsed.password).toBe('[REDACTED]')
      expect(parsed.req.headers.authorization).toBe('[REDACTED]')
      expect(parsed.req.headers.cookie).toBe('[REDACTED]')
      expect(parsed.nested.client_secret).toBe('[REDACTED]')
      expect(parsed.safeField).toBe('visible')
    })
  })
})
