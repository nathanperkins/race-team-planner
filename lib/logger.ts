import pino from 'pino'
import { trace, TraceFlags } from '@opentelemetry/api'
import packageJson from '../package.json'

// Use pretty output in local server development only (not production, browser, or tests)
const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true'
const isBrowser = typeof window !== 'undefined'
const usePretty = !isProduction && !isTest && !isBrowser

const INVALID_TRACE_ID = '00000000000000000000000000000000'

export const LOG_REDACT_PATHS = [
  'password',
  'token',
  'secret',
  'authorization',
  'cookie',
  'access_token',
  'refresh_token',
  'id_token',
  'client_secret',
  '*.password',
  '*.token',
  '*.secret',
  '*.authorization',
  '*.cookie',
  '*.access_token',
  '*.refresh_token',
  '*.id_token',
  '*.client_secret',
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
]

const GCP_SEVERITY_BY_PINO_LEVEL: Record<string, string> = {
  trace: 'DEBUG',
  debug: 'DEBUG',
  info: 'INFO',
  warn: 'WARNING',
  error: 'ERROR',
  fatal: 'CRITICAL',
}

/**
 * Maps Pino level labels to Google Cloud Logging LogSeverity enum values.
 * Cloud Logging rejects "WARN", "TRACE", and "FATAL" (falling back to DEFAULT).
 */
export function mapPinoLevelToGcpSeverity(label: string): string {
  return GCP_SEVERITY_BY_PINO_LEVEL[label.toLowerCase()] ?? 'INFO'
}

function extractStackTrace(err: unknown): string | undefined {
  if (err instanceof Error && typeof err.stack === 'string' && err.stack.length > 0) {
    return err.stack
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    'stack' in err &&
    typeof (err as { stack?: unknown }).stack === 'string' &&
    (err as { stack: string }).stack.length > 0
  ) {
    return (err as { stack: string }).stack
  }
  return undefined
}

/**
 * Builds Google Cloud Logging trace-correlation and Error Reporting fields
 * dynamically for each production server log record.
 */
export function buildGcpLogMixin(mergeObject: object, level: number): Record<string, unknown> {
  const fields: Record<string, unknown> = {}

  const projectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT
  if (projectId) {
    const activeSpan = trace.getActiveSpan()
    const spanContext = activeSpan?.spanContext()
    if (spanContext && spanContext.traceId && spanContext.traceId !== INVALID_TRACE_ID) {
      fields['logging.googleapis.com/trace'] = `projects/${projectId}/traces/${spanContext.traceId}`
      fields['logging.googleapis.com/spanId'] = spanContext.spanId
      fields['logging.googleapis.com/trace_sampled'] =
        (spanContext.traceFlags & TraceFlags.SAMPLED) === TraceFlags.SAMPLED
    }
  }

  // Pino error = 50, fatal = 60. Populate stack_trace + serviceContext so
  // Google Cloud Error Reporting automatically groups structured error logs.
  if (level >= 50) {
    const stackTrace = extractStackTrace((mergeObject as Record<string, unknown>).err)
    if (stackTrace) {
      fields.stack_trace = stackTrace
      fields.serviceContext = {
        service: process.env.K_SERVICE || 'race-team-planner',
        version: process.env.K_REVISION || packageJson.version,
      }
    }
  }

  return fields
}

// Browser-compatible formatter for development
const browserLog = (level: string, module: string | undefined, msg: string, ...args: unknown[]) => {
  const timestamp =
    new Date().toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }) +
    '.' +
    String(Date.now() % 1000).padStart(3, '0')
  const moduleStr = module ? `[${module}]` : ''
  const levelColors: Record<string, string> = {
    debug: 'color: gray',
    info: 'color: blue',
    warn: 'color: orange',
    error: 'color: red',
  }
  // eslint-disable-next-line no-console -- Browser logging fallback
  console.log(
    `%c[${timestamp}] ${level.toUpperCase()}: ${moduleStr} ${msg}`,
    levelColors[level] || '',
    ...args
  )
}

// Create the base logger
export const logger = pino({
  level: process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: LOG_REDACT_PATHS,
    censor: '[REDACTED]',
  },
  // GCP Cloud Logging compatibility - server production only
  ...(isProduction &&
    !isBrowser && {
      messageKey: 'message',
      mixin: (mergeObject, level) => buildGcpLogMixin(mergeObject, level),
      formatters: {
        level: (label) => {
          return { severity: mapPinoLevelToGcpSeverity(label) }
        },
      },
    }),
  // Browser-compatible formatter for client components
  ...(isBrowser &&
    !isProduction && {
      browser: {
        write: (obj: object) => {
          const logObj = obj as Record<string, unknown>
          const level =
            logObj.level === 10
              ? 'debug'
              : logObj.level === 20
                ? 'debug'
                : logObj.level === 30
                  ? 'info'
                  : logObj.level === 40
                    ? 'warn'
                    : logObj.level === 50
                      ? 'error'
                      : 'info'
          browserLog(level, logObj.module as string | undefined, logObj.msg as string)
        },
      },
    }),
  // Node.js pretty formatter
  ...(usePretty && {
    transport: {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'HH:MM:ss.l',
        ignore: 'pid,hostname,module',
        messageFormat: '[{module}] {msg}',
      },
    },
  }),
})

// Utility to create child loggers with context
export function createLogger(context: string | Record<string, unknown>) {
  if (typeof context === 'string') {
    return logger.child({ module: context })
  }
  return logger.child(context)
}

export default logger
