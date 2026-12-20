import { diag, DiagLogLevel, type DiagLogger } from '@opentelemetry/api'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter as OTLPGrpcTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc'
import { OTLPTraceExporter as OTLPProtoTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto'
import { gcpDetector } from '@opentelemetry/resource-detector-gcp'
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources'
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace'
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http'
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici'
import { PrismaInstrumentation } from '@prisma/instrumentation'
import * as grpc from '@grpc/grpc-js'
import { GoogleAuth } from 'google-auth-library'
import { createLogger } from '@/lib/logger'
import { appTitle } from '@/lib/config'
import { registerTelemetryFlusher } from '@/lib/telemetry'
import packageJson from './package.json'

const GCP_OTLP_ENDPOINT = 'https://telemetry.googleapis.com:443'

const logger = createLogger('otel')

// Route OTel SDK internal diagnostics through pino so they appear in
// Cloud Logging / local console with the same format as app logs.
// Without this, export failures are silently swallowed by the no-op DiagAPI.
const otelDiagLogger: DiagLogger = {
  verbose: (msg, ...args) => logger.trace({ args: args.length ? args : undefined }, msg),
  debug: (msg, ...args) => logger.debug({ args: args.length ? args : undefined }, msg),
  info: (msg, ...args) => logger.info({ args: args.length ? args : undefined }, msg),
  warn: (msg, ...args) => logger.warn({ args: args.length ? args : undefined }, msg),
  error: (msg, ...args) => logger.error({ args: args.length ? args : undefined }, msg),
}
diag.setLogger(otelDiagLogger, DiagLogLevel.WARN)

function createGcpOtlpTraceExporter(): OTLPGrpcTraceExporter {
  const auth = new GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/cloud-platform'],
  })

  // Fetch an ADC access token on every RPC via a gRPC metadata generator
  // (GoogleAuth caches and automatically refreshes tokens before their 1-hour expiry).
  const callCredentials = grpc.credentials.createFromMetadataGenerator((_params, callback) => {
    auth
      .getAccessToken()
      .then((token) => {
        if (!token) {
          callback(new Error('Failed to obtain Google Cloud ADC access token'))
          return
        }
        const metadata = new grpc.Metadata()
        metadata.set('authorization', `Bearer ${token}`)
        callback(null, metadata)
      })
      .catch((err: unknown) => {
        callback(err instanceof Error ? err : new Error(String(err)))
      })
  })

  const credentials = grpc.credentials.combineChannelCredentials(
    grpc.credentials.createSsl(),
    callCredentials
  )

  return new OTLPGrpcTraceExporter({
    url: GCP_OTLP_ENDPOINT,
    credentials,
  })
}

// K_SERVICE is set automatically by the Cloud Run runtime.
const isCloudRun = !!process.env.K_SERVICE

if (!isCloudRun && !process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
  logger.info('OpenTelemetry disabled (set OTEL_EXPORTER_OTLP_ENDPOINT to enable)')
} else {
  const serviceName = appTitle

  // On Cloud Run with request-based billing (cpu_idle = true), Cloud Run
  // throttles container CPU immediately between HTTP requests:
  //
  // - Traces export over gRPC to GCP's native OTLP endpoint (telemetry.googleapis.com)
  //   using BatchSpanProcessor everywhere so high-volume requests like the
  //   4-hour iRacing sync (500+ Prisma spans) pack into 1–2 RPCs instead of
  //   exhausting Cloud Trace's free per-minute write-request quota.
  //   Keep exportTimeoutMillis under Cloud Run's 10 s SIGTERM→SIGKILL window.
  // - Metrics on Cloud Run are omitted because PeriodicExportingMetricReader's
  //   60 s background timer stalls while throttled (causing timeouts and
  //   out-of-order TimeSeries errors) and Cloud Run already reports CPU, memory,
  //   request count, and latency natively to Cloud Monitoring.
  // - Locally (docker-compose OTel stack), keep PeriodicExportingMetricReader
  //   with OTLP proto exporters.
  const traceExporter = isCloudRun ? createGcpOtlpTraceExporter() : new OTLPProtoTraceExporter({})

  const spanProcessor = new BatchSpanProcessor({
    exporter: traceExporter,
    exportTimeoutMillis: 8_000,
    // Tighten batch delay on Cloud Run (cpu_idle = true) so multi-second
    // requests flush proactively before CPU throttling kicks in.
    ...(isCloudRun ? { scheduledDelayMillis: 1_500 } : {}),
  })

  const metricReaders = isCloudRun
    ? []
    : [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter({}),
          exportIntervalMillis: 60_000,
        }),
      ]

  // gcpDetector populates cloud.account.id but not gcp.project_id, which the
  // native GCP Telemetry OTLP endpoint requires to route spans to the project.
  const gcpProjectId = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT
  const serviceVersion = process.env.K_REVISION || packageJson.version
  const resource = defaultResource().merge(
    resourceFromAttributes({
      'service.version': serviceVersion,
      ...(isCloudRun && gcpProjectId ? { 'gcp.project_id': gcpProjectId } : {}),
    })
  )

  const sdk = new NodeSDK({
    serviceName,
    resource,
    // On Cloud Run, detect the GCP monitored resource (cloud_run_revision) so
    // Cloud Trace Explorer can surface the service name, revision, and region
    // in its Service filter rather than falling back to a generic resource type.
    resourceDetectors: isCloudRun ? [gcpDetector] : [],
    spanProcessors: [spanProcessor],
    metricReaders,
    // Logging goes through pino stdout -> Cloud Logging; avoid OTel v3's default
    // OTLPLogExporter targeting localhost:4318.
    logRecordProcessors: [],
    // Selective instrumentations only — avoids loading unused packages (AWS,
    // Cassandra, gRPC, Kafka, MongoDB, etc.) that increase cold start time.
    instrumentations: [
      new HttpInstrumentation({
        // Disable incoming HTTP request spans entirely. ignoreIncomingRequestHook
        // is not suitable here: returning true calls suppressTracing() which
        // propagates through the async context and prevents Next.js framework
        // spans from being recorded; returning false creates an HTTP span with
        // a performance-timer vs wall-clock mismatch (startTime > endTime) that
        // Cloud Trace drops. Disabling incoming instrumentation avoids both
        // problems — Next.js framework spans become the trace roots naturally,
        // and outgoing HTTP spans are unaffected.
        // See: https://github.com/open-telemetry/opentelemetry-js-contrib/issues/1209
        disableIncomingRequestInstrumentation: true,
      }),
      new UndiciInstrumentation(),
      new PrismaInstrumentation(),
    ],
  })
  sdk.start()
  registerTelemetryFlusher(() => spanProcessor.forceFlush())

  if (isCloudRun) {
    logger.info(
      `OpenTelemetry SDK started (service: ${serviceName}, exporter: Google Cloud Telemetry OTLP (telemetry.googleapis.com))`
    )
  } else {
    logger.info(
      `OpenTelemetry SDK started (service: ${serviceName}, endpoint: ${process.env.OTEL_EXPORTER_OTLP_ENDPOINT})`
    )
  }

  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, flushing telemetry...`)
    // Race against a hard deadline so we always exit before Cloud Run sends
    // SIGKILL (default grace period is 10 s).
    let flushed = false
    await Promise.race([
      sdk.shutdown().then(() => {
        flushed = true
      }),
      new Promise<void>((resolve) => setTimeout(resolve, 9_000)),
    ])
    if (!flushed) logger.error('Telemetry flush timed out; some spans may be lost.')
    logger.info('Telemetry flushed, exiting.')
    process.exit(0)
  }

  const handleSignal = (signal: string) => {
    void shutdown(signal).catch((err: unknown) => {
      logger.error({ err }, 'Telemetry shutdown failed')
      process.exit(1)
    })
  }

  process.on('SIGTERM', () => handleSignal('SIGTERM'))
  process.on('SIGINT', () => handleSignal('SIGINT'))
}
