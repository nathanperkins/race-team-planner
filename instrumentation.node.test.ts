import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockLogger = {
  trace: vi.fn(),
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}

const mockSdkStart = vi.fn()
const mockSdkShutdown = vi.fn().mockResolvedValue(undefined)
const mockNodeSdkCtor = vi.fn()
const mockOtlpGrpcTraceExporterCtor = vi.fn()
const mockOtlpProtoTraceExporterCtor = vi.fn()
const mockOtlpMetricExporterCtor = vi.fn()
const mockSimpleSpanProcessorCtor = vi.fn()
const mockBatchSpanProcessorCtor = vi.fn()
const mockBatchSpanProcessorForceFlush = vi.fn().mockResolvedValue(undefined)
const mockPeriodicMetricReaderCtor = vi.fn()
const mockDiagSetLogger = vi.fn()
const mockRegisterTelemetryFlusher = vi.fn()
const mockGoogleAuthCtor = vi.fn()
const mockGetAccessToken = vi.fn()
const mockCreateSsl = vi.fn()
const mockCreateFromMetadataGenerator = vi.fn()
const mockCombineChannelCredentials = vi.fn()
const mockResourceFromAttributes = vi.fn()
const mockDefaultResourceMerge = vi.fn()
const mockDefaultResource = vi.fn()

type MetadataCallback = (err: Error | null, metadata?: MockMetadata) => void
type MetadataGenerator = (params: unknown, cb: MetadataCallback) => void

class MockMetadata {
  readonly entries = new Map<string, string>()
  set(key: string, value: string) {
    this.entries.set(key, value)
  }
  get(key: string) {
    const val = this.entries.get(key)
    return val !== undefined ? [val] : []
  }
}

vi.mock('@opentelemetry/api', () => ({
  diag: { setLogger: (...args: unknown[]) => mockDiagSetLogger(...args) },
  DiagLogLevel: { WARN: 50 },
}))

vi.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: class {
    constructor(config: unknown) {
      mockNodeSdkCtor(config)
    }
    start = mockSdkStart
    shutdown = mockSdkShutdown
  },
}))

vi.mock('@opentelemetry/exporter-trace-otlp-grpc', () => ({
  OTLPTraceExporter: class {
    readonly kind = 'otlp-grpc-trace-exporter'
    constructor(opts: unknown) {
      mockOtlpGrpcTraceExporterCtor(opts)
    }
  },
}))

vi.mock('@opentelemetry/exporter-trace-otlp-proto', () => ({
  OTLPTraceExporter: class {
    readonly kind = 'otlp-proto-trace-exporter'
    constructor(opts: unknown) {
      mockOtlpProtoTraceExporterCtor(opts)
    }
  },
}))

vi.mock('@opentelemetry/exporter-metrics-otlp-proto', () => ({
  OTLPMetricExporter: class {
    readonly kind = 'otlp-metric-exporter'
    constructor(opts: unknown) {
      mockOtlpMetricExporterCtor(opts)
    }
  },
}))

vi.mock('@opentelemetry/resource-detector-gcp', () => ({
  gcpDetector: { kind: 'gcp-detector' },
}))

vi.mock('@opentelemetry/resources', () => ({
  defaultResource: () => mockDefaultResource(),
  resourceFromAttributes: (attrs: Record<string, unknown>) => mockResourceFromAttributes(attrs),
}))

vi.mock('@opentelemetry/sdk-metrics', () => ({
  PeriodicExportingMetricReader: class {
    readonly kind = 'periodic-metric-reader'
    constructor(opts: unknown) {
      mockPeriodicMetricReaderCtor(opts)
    }
  },
}))

vi.mock('@opentelemetry/sdk-trace', () => ({
  SimpleSpanProcessor: class {
    readonly kind = 'simple-span-processor'
    constructor(opts: unknown) {
      mockSimpleSpanProcessorCtor(opts)
    }
  },
  BatchSpanProcessor: class {
    readonly kind = 'batch-span-processor'
    constructor(opts: unknown) {
      mockBatchSpanProcessorCtor(opts)
    }
    forceFlush = mockBatchSpanProcessorForceFlush
  },
}))

vi.mock('@opentelemetry/instrumentation-http', () => ({
  HttpInstrumentation: class {},
}))

vi.mock('@opentelemetry/instrumentation-undici', () => ({
  UndiciInstrumentation: class {},
}))

vi.mock('@prisma/instrumentation', () => ({
  PrismaInstrumentation: class {},
}))

vi.mock('@grpc/grpc-js', () => ({
  Metadata: MockMetadata,
  credentials: {
    createSsl: () => mockCreateSsl(),
    createFromMetadataGenerator: (fn: MetadataGenerator) => mockCreateFromMetadataGenerator(fn),
    combineChannelCredentials: (channelCreds: unknown, callCreds: unknown) =>
      mockCombineChannelCredentials(channelCreds, callCreds),
  },
}))

vi.mock('google-auth-library', () => ({
  GoogleAuth: class {
    constructor(opts: unknown) {
      mockGoogleAuthCtor(opts)
    }
    getAccessToken = mockGetAccessToken
  },
}))

vi.mock('@/lib/logger', () => ({
  createLogger: () => mockLogger,
}))

vi.mock('@/lib/config', () => ({
  appTitle: 'SRG Team Planner (test)',
}))

vi.mock('@/lib/telemetry', () => ({
  registerTelemetryFlusher: (flusher: unknown) => mockRegisterTelemetryFlusher(flusher),
}))

import packageJson from './package.json'

describe('instrumentation.node', () => {
  const originalSigtermListeners = process.listeners('SIGTERM')
  const originalSigintListeners = process.listeners('SIGINT')

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv('K_SERVICE', '')
    vi.stubEnv('K_REVISION', '')
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', '')
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', '')
    vi.stubEnv('GCLOUD_PROJECT', '')

    mockCreateSsl.mockReturnValue({ kind: 'ssl-credentials' })
    mockCreateFromMetadataGenerator.mockImplementation((fn: MetadataGenerator) => ({
      kind: 'call-credentials',
      generator: fn,
    }))
    mockCombineChannelCredentials.mockReturnValue({ kind: 'combined-credentials' })
    mockResourceFromAttributes.mockImplementation((attrs: Record<string, unknown>) => ({
      kind: 'custom-resource',
      attributes: attrs,
    }))
    mockDefaultResourceMerge.mockImplementation((other: Record<string, unknown>) => ({
      kind: 'merged-resource',
      mergedWith: other,
    }))
    mockDefaultResource.mockReturnValue({
      kind: 'default-resource',
      merge: mockDefaultResourceMerge,
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    for (const listener of process.listeners('SIGTERM')) {
      if (!originalSigtermListeners.includes(listener)) {
        process.removeListener('SIGTERM', listener)
      }
    }
    for (const listener of process.listeners('SIGINT')) {
      if (!originalSigintListeners.includes(listener)) {
        process.removeListener('SIGINT', listener)
      }
    }
  })

  it('disables OpenTelemetry when neither K_SERVICE nor OTEL_EXPORTER_OTLP_ENDPOINT is set', async () => {
    await import('./instrumentation.node')

    expect(mockNodeSdkCtor).not.toHaveBeenCalled()
    expect(mockSdkStart).not.toHaveBeenCalled()
    expect(mockGoogleAuthCtor).not.toHaveBeenCalled()
    expect(mockLogger.info).toHaveBeenCalledWith(
      'OpenTelemetry disabled (set OTEL_EXPORTER_OTLP_ENDPOINT to enable)'
    )
  })

  it('uses GCP native OTLP gRPC exporter with BatchSpanProcessor and disables periodic metrics on Cloud Run', async () => {
    vi.stubEnv('K_SERVICE', 'iracing-team-planner')
    vi.stubEnv('K_REVISION', 'iracing-team-planner-00042')
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'race-team-planner-prod')

    await import('./instrumentation.node')

    expect(mockGoogleAuthCtor).toHaveBeenCalledWith({
      scopes: ['https://www.googleapis.com/auth/cloud-platform'],
    })
    expect(mockCreateSsl).toHaveBeenCalledTimes(1)
    expect(mockCreateFromMetadataGenerator).toHaveBeenCalledTimes(1)
    expect(mockCombineChannelCredentials).toHaveBeenCalledWith(
      { kind: 'ssl-credentials' },
      expect.objectContaining({ kind: 'call-credentials' })
    )
    expect(mockOtlpGrpcTraceExporterCtor).toHaveBeenCalledWith({
      url: 'https://telemetry.googleapis.com:443',
      credentials: { kind: 'combined-credentials' },
    })

    expect(mockBatchSpanProcessorCtor).toHaveBeenCalledWith({
      exporter: expect.objectContaining({ kind: 'otlp-grpc-trace-exporter' }),
      exportTimeoutMillis: 8_000,
      scheduledDelayMillis: 1_500,
    })
    expect(mockSimpleSpanProcessorCtor).not.toHaveBeenCalled()
    expect(mockPeriodicMetricReaderCtor).not.toHaveBeenCalled()
    expect(mockOtlpProtoTraceExporterCtor).not.toHaveBeenCalled()
    expect(mockOtlpMetricExporterCtor).not.toHaveBeenCalled()

    expect(mockResourceFromAttributes).toHaveBeenCalledWith({
      'service.version': 'iracing-team-planner-00042',
      'gcp.project_id': 'race-team-planner-prod',
    })
    expect(mockDefaultResourceMerge).toHaveBeenCalledWith({
      kind: 'custom-resource',
      attributes: {
        'service.version': 'iracing-team-planner-00042',
        'gcp.project_id': 'race-team-planner-prod',
      },
    })

    expect(mockNodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'SRG Team Planner (test)',
        resource: {
          kind: 'merged-resource',
          mergedWith: {
            kind: 'custom-resource',
            attributes: {
              'service.version': 'iracing-team-planner-00042',
              'gcp.project_id': 'race-team-planner-prod',
            },
          },
        },
        resourceDetectors: [{ kind: 'gcp-detector' }],
        spanProcessors: [expect.objectContaining({ kind: 'batch-span-processor' })],
        metricReaders: [],
        logRecordProcessors: [],
      })
    )
    expect(mockSdkStart).toHaveBeenCalledTimes(1)
    expect(mockRegisterTelemetryFlusher).toHaveBeenCalledTimes(1)
    const flusher = mockRegisterTelemetryFlusher.mock.calls[0][0] as () => Promise<void>
    await flusher()
    expect(mockBatchSpanProcessorForceFlush).toHaveBeenCalledTimes(1)
    expect(mockLogger.info).toHaveBeenCalledWith(
      'OpenTelemetry SDK started (service: SRG Team Planner (test), exporter: Google Cloud Telemetry OTLP (telemetry.googleapis.com))'
    )
  })

  it('refreshes ADC access tokens per RPC in the gRPC metadata generator and propagates errors', async () => {
    vi.stubEnv('K_SERVICE', 'iracing-team-planner')

    await import('./instrumentation.node')

    // Token must NOT be eagerly fetched at module startup
    expect(mockGetAccessToken).not.toHaveBeenCalled()

    const generator = mockCreateFromMetadataGenerator.mock.calls[0][0] as MetadataGenerator

    const invokeGenerator = () =>
      new Promise<{ err: Error | null; metadata?: MockMetadata }>((resolve) => {
        generator({}, (err, metadata) => resolve({ err, metadata }))
      })

    // First RPC receives token-1
    mockGetAccessToken.mockResolvedValueOnce('token-1')
    const first = await invokeGenerator()
    expect(first.err).toBeNull()
    expect(first.metadata?.get('authorization')).toEqual(['Bearer token-1'])

    // Second RPC invokes getAccessToken again and receives refreshed token-2
    mockGetAccessToken.mockResolvedValueOnce('token-2')
    const second = await invokeGenerator()
    expect(second.err).toBeNull()
    expect(second.metadata?.get('authorization')).toEqual(['Bearer token-2'])
    expect(mockGetAccessToken).toHaveBeenCalledTimes(2)

    // Null/empty token returns an Error
    mockGetAccessToken.mockResolvedValueOnce(null)
    const missingToken = await invokeGenerator()
    expect(missingToken.err).toBeInstanceOf(Error)
    expect(missingToken.err?.message).toMatch(/access token/i)
    expect(missingToken.metadata).toBeUndefined()

    // Rejected Error is forwarded as-is
    const authFailure = new Error('metadata server unreachable')
    mockGetAccessToken.mockRejectedValueOnce(authFailure)
    const rejectedError = await invokeGenerator()
    expect(rejectedError.err).toBe(authFailure)
    expect(rejectedError.metadata).toBeUndefined()

    // Non-Error rejection is wrapped in an Error
    mockGetAccessToken.mockRejectedValueOnce('unexpected failure')
    const rejectedString = await invokeGenerator()
    expect(rejectedString.err).toBeInstanceOf(Error)
    expect(rejectedString.err?.message).toBe('unexpected failure')
  })

  it('falls back to GCLOUD_PROJECT for gcp.project_id and omits gcp.project_id when neither project env var is set', async () => {
    vi.stubEnv('K_SERVICE', 'iracing-team-planner')
    vi.stubEnv('GCLOUD_PROJECT', 'fallback-project')

    await import('./instrumentation.node')

    expect(mockResourceFromAttributes).toHaveBeenCalledWith({
      'service.version': packageJson.version,
      'gcp.project_id': 'fallback-project',
    })

    // Re-run with neither project env var set
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubEnv('K_SERVICE', 'iracing-team-planner')
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', '')
    vi.stubEnv('GCLOUD_PROJECT', '')

    await import('./instrumentation.node')

    expect(mockResourceFromAttributes).toHaveBeenCalledWith({
      'service.version': packageJson.version,
    })
    expect(mockNodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceDetectors: [{ kind: 'gcp-detector' }],
      })
    )
  })

  it('uses BatchSpanProcessor and PeriodicExportingMetricReader locally when OTEL_EXPORTER_OTLP_ENDPOINT is set', async () => {
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://localhost:4318')

    await import('./instrumentation.node')

    expect(mockOtlpProtoTraceExporterCtor).toHaveBeenCalledWith({})
    expect(mockOtlpMetricExporterCtor).toHaveBeenCalledWith({})
    expect(mockBatchSpanProcessorCtor).toHaveBeenCalledWith({
      exporter: expect.objectContaining({ kind: 'otlp-proto-trace-exporter' }),
      exportTimeoutMillis: 8_000,
    })
    expect(mockPeriodicMetricReaderCtor).toHaveBeenCalledWith({
      exporter: expect.objectContaining({ kind: 'otlp-metric-exporter' }),
      exportIntervalMillis: 60_000,
    })
    expect(mockSimpleSpanProcessorCtor).not.toHaveBeenCalled()
    expect(mockOtlpGrpcTraceExporterCtor).not.toHaveBeenCalled()
    expect(mockGoogleAuthCtor).not.toHaveBeenCalled()

    expect(mockResourceFromAttributes).toHaveBeenCalledWith({
      'service.version': packageJson.version,
    })
    expect(mockNodeSdkCtor).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'SRG Team Planner (test)',
        resourceDetectors: [],
        spanProcessors: [expect.objectContaining({ kind: 'batch-span-processor' })],
        metricReaders: [expect.objectContaining({ kind: 'periodic-metric-reader' })],
        logRecordProcessors: [],
      })
    )
    expect(mockSdkStart).toHaveBeenCalledTimes(1)
    expect(mockLogger.info).toHaveBeenCalledWith(
      'OpenTelemetry SDK started (service: SRG Team Planner (test), endpoint: http://localhost:4318)'
    )
  })
})
