import { NextResponse } from 'next/server';
import {
  buildOtlpExportBundle,
  getGlobalOtlpRingBuffer,
  otlpSummaryToAgentView,
  type ExportTraceServiceRequest,
} from '@/lib/otel-exporter';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Origin, traceparent, tracestate',
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

/**
 * POST /api/telemetry/otlp
 * Ingests standard OTLP/JSON `ExportTraceServiceRequest` (`{ resourceSpans: [...] }`)
 * payloads into a bounded in-memory ring buffer and returns normalized agent/subagent sessions.
 */
export async function POST(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Invalid JSON payload' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { ok: false, error: 'Expected JSON object payload' },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    const candidate = body as Partial<ExportTraceServiceRequest> & {
      traces?: ExportTraceServiceRequest;
    };
    const resourceSpans = Array.isArray(candidate.resourceSpans)
      ? candidate.resourceSpans
      : Array.isArray(candidate.traces?.resourceSpans)
        ? candidate.traces.resourceSpans
        : null;

    if (!resourceSpans) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Missing required OTLP resourceSpans array in ExportTraceServiceRequest',
        },
        { status: 400, headers: CORS_HEADERS },
      );
    }

    const ringBuffer = getGlobalOtlpRingBuffer();
    const result = ringBuffer.ingest({ resourceSpans });

    const partialSuccess =
      result.rejectedSpans > 0
        ? {
            rejectedSpans: String(result.rejectedSpans),
            errorMessage: `${result.rejectedSpans} malformed span entry/entries skipped`,
          }
        : {};

    return NextResponse.json(
      {
        ok: true,
        partialSuccess,
        ingestedSpans: result.acceptedSpans,
        rejectedSpans: result.rejectedSpans,
        evictedSpans: result.evictedSpans,
        activeSessions: result.sessions.length,
        buffer: result.stats,
        sessions: result.sessions,
      },
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (error) {
    console.error('[OTLP Ingest] Unexpected error:', error);
    return NextResponse.json(
      { ok: false, error: 'Failed to ingest OTLP trace payload' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
}

/**
 * GET /api/telemetry/otlp
 * - Default: returns normalized ingested OTLP agent/subagent session summaries & buffer stats.
 * - `?format=otlp` (or `?mode=export`): returns a formatted OTLP/JSON Trace + Metrics bundle
 *   compatible with Grafana Tempo, Jaeger, Honeycomb, Arize Phoenix, and Langfuse.
 * - `?download=1`: attaches `Content-Disposition` for 1-click file download.
 * - `?traceId=<32-hex>`: filters results to a single W3C traceId.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const format = url.searchParams.get('format') || url.searchParams.get('mode');
    const traceId = url.searchParams.get('traceId') || undefined;
    const download = url.searchParams.get('download') === '1' || url.searchParams.get('download') === 'true';

    const ringBuffer = getGlobalOtlpRingBuffer();
    const sessions = ringBuffer.getSessions({ traceId });
    const stats = ringBuffer.getStats();

    if (format === 'otlp' || format === 'export') {
      const views = sessions.map((session) => otlpSummaryToAgentView(session));
      const agents = views.map((v) => v.agent);
      const agentStates = Object.fromEntries(views.map((v) => [v.agent.id, v.state]));
      const rawBufferedSpans = ringBuffer.getResourceSpans({ traceId });

      const bundle = buildOtlpExportBundle({
        agents,
        agentStates,
        additionalResourceSpans: agents.length === 0 ? rawBufferedSpans : [],
        serviceName: 'openclaw-agent-monitor',
      });

      const exportPayload = rawBufferedSpans.length > 0
        ? {
            ...bundle,
            resourceSpans: rawBufferedSpans,
          }
        : bundle;

      const headers: Record<string, string> = {
        ...CORS_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (download) {
        headers['Content-Disposition'] = `attachment; filename="agent-monitor-otlp-traces-${Date.now()}.json"`;
      }

      return new NextResponse(JSON.stringify(exportPayload, null, 2), {
        status: 200,
        headers,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        timestamp: Date.now(),
        endpoint: '/api/telemetry/otlp',
        protocol: 'OTLP/HTTP JSON (v1)',
        count: sessions.length,
        buffer: stats,
        sessions,
      },
      { status: 200, headers: CORS_HEADERS },
    );
  } catch (error) {
    console.error('[OTLP Query] Unexpected error:', error);
    return NextResponse.json(
      { ok: false, error: 'Failed to retrieve OTLP telemetry state' },
      { status: 500, headers: CORS_HEADERS },
    );
  }
}

/**
 * DELETE /api/telemetry/otlp
 * Resets the bounded in-memory OTLP ring buffer.
 */
export async function DELETE() {
  const ringBuffer = getGlobalOtlpRingBuffer();
  ringBuffer.clear();
  return NextResponse.json(
    {
      ok: true,
      cleared: true,
      buffer: ringBuffer.getStats(),
    },
    { status: 200, headers: CORS_HEADERS },
  );
}