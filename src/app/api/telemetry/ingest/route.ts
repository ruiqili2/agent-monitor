// ============================================================================
// /api/telemetry/ingest — Remote Subagent Farm Telemetry Ingest Endpoint
// Supports POST (single or batch heartbeats/tool spans/token counters),
// GET (normalized live sessions + store stats), and DELETE (session/workflow/all).
// ============================================================================

import { NextResponse } from 'next/server';
import {
  getWebhookTelemetryStore,
  type TelemetryIngestEvent,
} from '@/lib/runtime-adapters';

const MAX_BATCH_SIZE = 100;

function checkOptionalAuth(request: Request): NextResponse | null {
  const expectedToken = process.env.TELEMETRY_INGEST_TOKEN?.trim();
  if (!expectedToken) return null;

  const authHeader = request.headers.get('authorization') ?? '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : null;
  const customHeader = request.headers.get('x-telemetry-token')?.trim() ?? null;

  if (bearerToken === expectedToken || customHeader === expectedToken) {
    return null;
  }

  return NextResponse.json(
    { ok: false, error: 'Unauthorized telemetry token' },
    { status: 401 },
  );
}

export async function POST(request: Request) {
  const authError = checkOptionalAuth(request);
  if (authError) return authError;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON payload' },
      { status: 400 },
    );
  }

  let events: TelemetryIngestEvent[];
  if (Array.isArray(payload)) {
    events = payload as TelemetryIngestEvent[];
  } else if (
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as Record<string, unknown>).events)
  ) {
    events = (payload as { events: TelemetryIngestEvent[] }).events;
  } else if (payload && typeof payload === 'object') {
    events = [payload as TelemetryIngestEvent];
  } else {
    return NextResponse.json(
      { ok: false, error: 'Expected telemetry event object or events array' },
      { status: 400 },
    );
  }

  if (events.length === 0) {
    return NextResponse.json(
      { ok: false, error: 'Telemetry events array must not be empty' },
      { status: 400 },
    );
  }

  if (events.length > MAX_BATCH_SIZE) {
    return NextResponse.json(
      {
        ok: false,
        error: `Batch exceeds maximum of ${MAX_BATCH_SIZE} events per request`,
      },
      { status: 400 },
    );
  }

  for (let i = 0; i < events.length; i += 1) {
    const evt = events[i];
    if (!evt || typeof evt !== 'object') {
      return NextResponse.json(
        { ok: false, error: `Invalid event object at index ${i}` },
        { status: 400 },
      );
    }
    const idCandidate = evt.sessionId ?? evt.agentId ?? evt.id;
    if (typeof idCandidate !== 'string' || idCandidate.trim().length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: `Event at index ${i} requires non-empty sessionId, agentId, or id`,
        },
        { status: 400 },
      );
    }
  }

  try {
    const now = Date.now();
    const store = getWebhookTelemetryStore();
    const updatedSessions = store.ingestBatch(events, now);
    const stats = store.getStats(now);

    return NextResponse.json({
      ok: true,
      timestamp: now,
      ingested: events.length,
      sessions: updatedSessions,
      stats,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Telemetry ingest failed',
      },
      { status: 400 },
    );
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const framework = url.searchParams.get('framework')?.trim() || null;
  const workflowId = url.searchParams.get('workflowId')?.trim() || null;
  const activeOnlyParam = url.searchParams.get('activeOnly');
  const activeOnly = activeOnlyParam === '1' || activeOnlyParam === 'true';
  const includeEventsParam = url.searchParams.get('includeEvents');
  const includeEvents = includeEventsParam === '1' || includeEventsParam === 'true';
  const limit = Math.min(
    200,
    Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50),
  );

  const now = Date.now();
  const store = getWebhookTelemetryStore();
  const sessions = store.getSessions({
    framework,
    workflowId,
    activeOnly,
    now,
  });
  const stats = store.getStats(now);

  return NextResponse.json({
    ok: true,
    timestamp: now,
    count: sessions.length,
    sessions,
    stats,
    ...(includeEvents ? { recentEvents: store.getRecentEvents(limit) } : {}),
  });
}

export async function DELETE(request: Request) {
  const authError = checkOptionalAuth(request);
  if (authError) return authError;

  const url = new URL(request.url);
  let sessionId = url.searchParams.get('sessionId')?.trim() || null;
  let workflowId = url.searchParams.get('workflowId')?.trim() || null;

  if (!sessionId && !workflowId) {
    try {
      const text = await request.text();
      if (text.trim().length > 0) {
        const body = JSON.parse(text) as Record<string, unknown>;
        if (typeof body.sessionId === 'string' && body.sessionId.trim()) {
          sessionId = body.sessionId.trim();
        } else if (typeof body.workflowId === 'string' && body.workflowId.trim()) {
          workflowId = body.workflowId.trim();
        }
      }
    } catch {
      return NextResponse.json(
        { ok: false, error: 'Invalid JSON body for DELETE' },
        { status: 400 },
      );
    }
  }

  const store = getWebhookTelemetryStore();
  let removed = 0;

  if (sessionId) {
    removed = store.removeSession(sessionId) ? 1 : 0;
  } else if (workflowId) {
    removed = store.removeWorkflow(workflowId);
  } else {
    removed = store.clear();
  }

  const stats = store.getStats();
  return NextResponse.json({
    ok: true,
    removed,
    remaining: stats.totalSessions,
    stats,
  });
}
