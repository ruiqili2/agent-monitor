// ============================================================================
// /api/runtimes — Multi-Runtime Availability, Counts & Normalized Sessions API
// ============================================================================

import { NextResponse } from 'next/server';
import {
  DEFAULT_MAX_AGE_MS,
  discoverAllRuntimes,
  isValidRuntimeSourceId,
  setRuntimeSourceEnabled,
  setRuntimeSourcesConfig,
  type RuntimeSourceId,
} from '@/lib/runtime-adapters';

const MIN_MAX_AGE_MS = 60 * 1000; // 1 minute
const MAX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export async function GET(request: Request) {
  const url = new URL(request.url);
  const includeParam = url.searchParams.get('includeSessions');
  const includeSessions = includeParam === '1' || includeParam === 'true';

  const sourcesParam = url.searchParams.get('sources');
  let onlySources: RuntimeSourceId[] | undefined;
  if (sourcesParam !== null && sourcesParam.trim().length > 0) {
    const parsed = sourcesParam
      .split(',')
      .map((s) => s.trim())
      .filter(isValidRuntimeSourceId);
    onlySources = parsed;
  }

  let maxAgeMs = DEFAULT_MAX_AGE_MS;
  const maxAgeParam = url.searchParams.get('maxAgeMs');
  if (maxAgeParam) {
    const numeric = Number(maxAgeParam);
    if (Number.isFinite(numeric) && numeric > 0) {
      maxAgeMs = Math.min(MAX_MAX_AGE_MS, Math.max(MIN_MAX_AGE_MS, Math.round(numeric)));
    }
  }

  const discovery = await discoverAllRuntimes({
    includeSessions,
    onlySources,
    maxAgeMs,
  });

  return NextResponse.json(discovery);
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Invalid JSON body' },
      { status: 400 },
    );
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json(
      { ok: false, error: 'Expected JSON object' },
      { status: 400 },
    );
  }

  if (body.source !== undefined) {
    if (!isValidRuntimeSourceId(body.source) || typeof body.enabled !== 'boolean') {
      return NextResponse.json(
        { ok: false, error: 'Provide a valid source id and boolean enabled flag' },
        { status: 400 },
      );
    }
    setRuntimeSourceEnabled(body.source, body.enabled);
  } else if (body.enabledSources && typeof body.enabledSources === 'object') {
    const patch: Partial<Record<RuntimeSourceId, boolean>> = {};
    for (const [k, v] of Object.entries(body.enabledSources as Record<string, unknown>)) {
      if (!isValidRuntimeSourceId(k) || typeof v !== 'boolean') {
        return NextResponse.json(
          { ok: false, error: `Invalid runtime source toggle for "${k}"` },
          { status: 400 },
        );
      }
      patch[k] = v;
    }
    setRuntimeSourcesConfig(patch);
  } else {
    return NextResponse.json(
      { ok: false, error: 'Provide { source, enabled } or { enabledSources }' },
      { status: 400 },
    );
  }

  const includeSessions = body.includeSessions === true;
  const discovery = await discoverAllRuntimes({ includeSessions });
  return NextResponse.json(discovery);
}
