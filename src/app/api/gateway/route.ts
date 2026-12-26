// ============================================================================
// /api/gateway — Unified Multi-Runtime & OpenClaw Gateway Session Pipeline
//
// Aggregates live agent & subagent sessions across:
//   a) OpenClaw Gateway (when ~/.openclaw/openclaw.json exists & responds)
//   b) Local & Webhook runtime adapters (Claude Code, Copilot CLI, Codex, Webhook)
//   c) Ingested OpenTelemetry W3C / OTLP spans (OtlpSpanRingBuffer)
//
// Enriches all sessions with granular execution taxonomy (`classifyGatewaySessionIntent`)
// and links parent/child/root/depth hierarchies consistently.
// ============================================================================

import { NextResponse } from 'next/server';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ensureAutoworkTicker } from '@/lib/autowork';
import type { GatewaySessionInfo } from '@/lib/gateway-client';
import { readOpenClawConfig } from '@/lib/gateway-connection';
import {
  classifyGatewaySessionIntent,
  type ExecutionIntentInput,
} from '@/lib/execution-taxonomy';
import {
  getGlobalOtlpRingBuffer,
  otlpSummaryToAgentView,
  type NormalizedOtlpSessionSummary,
} from '@/lib/otel-exporter';
import {
  discoverAllRuntimes,
  type RuntimeSessionRecord,
} from '@/lib/runtime-adapters';
import { isActiveBehavior } from '@/lib/state-mapper';
import type { AgentBehavior } from '@/lib/types';
import { resolveModelPricing } from '@/lib/usage-economics';

/** Read bot name from IDENTITY.md **Name:** field */
function readBotName(): string | null {
  try {
    const workspace = process.env.OPENCLAW_WORKSPACE
      ?? join(process.env.USERPROFILE ?? process.env.HOME ?? '', 'clawd');
    const content = readFileSync(join(workspace, 'IDENTITY.md'), 'utf-8');
    const match = content.match(/\*\*Name:\*\*\s*(.+)/);
    return match?.[1]?.trim() ?? null;
  } catch {
    return null;
  }
}

function canonicalSessionLookupKey(key: string): string {
  if (key.includes('subagent')) return key;
  const parts = key.split(':');
  if (parts[0] === 'agent' && parts[1]) {
    return parts.slice(0, 2).join(':');
  }
  return key;
}

function inferParentSessionKey(key: string): string | null {
  const parts = key.split(':');
  const idx = parts.lastIndexOf('subagent');
  if (idx <= 1) return null;
  return parts.slice(0, idx).join(':');
}

function otlpSummaryToGatewaySession(
  summary: NormalizedOtlpSessionSummary,
): GatewaySessionInfo {
  const { gatewaySession } = otlpSummaryToAgentView(summary);
  const hasChildren = (summary.childSessionIds?.length ?? 0) > 0;
  const agentStatus =
    summary.status === 'error'
      ? 'error'
      : summary.currentToolName && summary.status === 'in_progress'
        ? 'tool'
        : summary.status === 'in_progress' && !hasChildren
          ? 'assistant'
          : null;
  const chatStatus =
    summary.status === 'error'
      ? 'error'
      : summary.status === 'in_progress'
        ? hasChildren
          ? null
          : 'delta'
        : 'final';

  return {
    ...gatewaySession,
    chatStatus,
    agentStatus,
    agentEventData: summary.currentToolName
      ? {
          name: summary.currentToolName,
          phase: summary.status === 'in_progress' ? 'running' : summary.status,
        }
      : null,
    currentToolPhase:
      summary.currentToolName && summary.status === 'in_progress'
        ? 'running'
        : null,
    parentSessionKey: summary.parentSessionId,
  };
}

/**
 * Link parent/child/root/depth across OpenClaw, multi-runtime adapters, and OTLP
 * sessions so `parentSessionId`, `parentSessionKey`, `rootSessionId`,
 * `childSessionIds`, and `depth` are always complete and cycle-safe.
 */
function linkUnifiedSessionHierarchy(
  sessions: GatewaySessionInfo[],
): GatewaySessionInfo[] {
  const byId = new Map<string, GatewaySessionInfo>();
  const byKey = new Map<string, GatewaySessionInfo>();

  for (const sess of sessions) {
    sess.childSessionIds = [];
    byId.set(sess.id, sess);
    byKey.set(sess.key, sess);
    const canonical = canonicalSessionLookupKey(sess.key);
    if (!byKey.has(canonical)) {
      byKey.set(canonical, sess);
    }
  }

  for (const sess of sessions) {
    const inferredKey = inferParentSessionKey(sess.key);
    const parentRef = sess.parentSessionId ?? sess.parentSessionKey ?? inferredKey;

    if (!parentRef) {
      sess.parentSessionId = null;
      sess.parentSessionKey = null;
      continue;
    }

    const parent =
      byId.get(parentRef) ??
      byKey.get(parentRef) ??
      byKey.get(canonicalSessionLookupKey(parentRef)) ??
      null;

    if (parent && parent.id !== sess.id) {
      sess.parentSessionId = parent.id;
      sess.parentSessionKey = parent.key;
      sess.isSubagent = true;
      if (!parent.childSessionIds!.includes(sess.id)) {
        parent.childSessionIds = [...(parent.childSessionIds ?? []), sess.id];
      }
    } else {
      // Orphan subagent whose parent session is outside the current scan window
      sess.isSubagent = true;
      sess.parentSessionId = sess.parentSessionId ?? null;
      sess.parentSessionKey =
        sess.parentSessionKey ?? (inferredKey || (parentRef.includes(':') ? parentRef : null));
    }
  }

  for (const sess of sessions) {
    let cursor: GatewaySessionInfo = sess;
    let hops = 0;
    const visited = new Set<string>([sess.id]);

    while (cursor.parentSessionId && hops < 8) {
      const parent = byId.get(cursor.parentSessionId) ?? byKey.get(cursor.parentSessionId);
      if (!parent) {
        hops += 1;
        break;
      }
      if (visited.has(parent.id)) break;
      visited.add(parent.id);
      cursor = parent;
      hops += 1;
    }

    const keySubagentDepth = sess.key.split(':').filter((part) => part === 'subagent').length;
    if (sess.isSubagent) {
      sess.depth = Math.max(1, hops, keySubagentDepth, sess.depth ?? 0);
      sess.rootSessionId =
        hops > 0 && cursor.id !== sess.id
          ? cursor.id
          : sess.rootSessionId && sess.rootSessionId !== sess.id
            ? sess.rootSessionId
            : sess.parentSessionId ?? sess.id;
    } else {
      sess.depth = 0;
      sess.rootSessionId = sess.id;
    }
  }

  return sessions;
}

function computeNormalizedContextFillRatio(sess: GatewaySessionInfo): number | null {
  if (sess.totalTokens <= 0 && sess.contextTokens <= 0) return null;
  const pricing = resolveModelPricing(sess.model, sess.modelProvider ?? undefined);

  // OpenClaw reports configured context window capacity (>= 32k) in `contextTokens`,
  // whereas local/OTLP adapters report used context tokens in `contextTokens`.
  const isWindowCapacity =
    sess.contextTokens >= 32_000 && sess.contextTokens > sess.totalTokens;
  const maxWindowTokens = isWindowCapacity
    ? sess.contextTokens
    : Math.max(pricing.defaultMaxContextTokens, sess.contextTokens);
  const usedContextTokens = isWindowCapacity
    ? sess.totalTokens
    : sess.contextTokens > 0
      ? sess.contextTokens
      : Math.min(maxWindowTokens, sess.totalTokens);

  if (maxWindowTokens <= 0 || usedContextTokens <= 0) return null;
  return Math.min(1, usedContextTokens / maxWindowTokens);
}

function buildIntentOverrides(
  sess: GatewaySessionInfo,
  allSessions: readonly GatewaySessionInfo[],
): Partial<ExecutionIntentInput> {
  const overrides: Partial<ExecutionIntentInput> = {
    contextFillRatio: computeNormalizedContextFillRatio(sess),
  };

  const childIds = sess.childSessionIds ?? [];
  if (childIds.length > 0 && !sess.currentToolName && sess.behavior === 'meeting') {
    const childSet = new Set(childIds);
    const hasActiveChild = allSessions.some((s) => childSet.has(s.id) && s.isActive);
    if (hasActiveChild) {
      overrides.chatStatus = null;
      overrides.agentStatus = null;
      return overrides;
    }
  }

  if (!sess.agentStatus && !sess.chatStatus && !sess.currentToolName) {
    switch (sess.behavior) {
      case 'panicking':
        overrides.agentStatus = 'error';
        break;
      case 'thinking':
        overrides.agentStatus = 'thinking';
        break;
      case 'reporting':
        overrides.chatStatus = 'final';
        break;
      case 'receiving_task':
        overrides.agentStatus = 'lifecycle';
        overrides.toolPhase = 'spawn';
        break;
      case 'reviving':
        overrides.agentStatus = 'retrying';
        break;
      case 'overloaded':
        overrides.contextFillRatio = Math.max(overrides.contextFillRatio ?? 0, 0.95);
        break;
      default:
        break;
    }
  }

  return overrides;
}

function enrichSessionsWithTaxonomy(
  sessions: GatewaySessionInfo[],
): GatewaySessionInfo[] {
  // Enrich deepest subagents first so coordinator `activeSubagentCount` reflects
  // up-to-date child `isActive` states on the second pass.
  const orderedByDepthDesc = [...sessions].sort(
    (a, b) => (b.depth ?? 0) - (a.depth ?? 0),
  );

  for (const sess of orderedByDepthDesc) {
    const priorBehavior = sess.behavior as AgentBehavior;
    const wasExplicitlyActive = Boolean(sess.isActive);
    const overrides = buildIntentOverrides(sess, sessions);
    const intent = classifyGatewaySessionIntent(sess, sessions, overrides);

    if (intent.kind === 'idle' && intent.confidence === 'inferred' && wasExplicitlyActive) {
      // Preserve explicit active behavior (e.g. an in-progress span with no tool name)
      sess.behavior = priorBehavior || 'working';
      sess.statusSummary = sess.statusSummary || intent.headline;
      sess.isActive = isActiveBehavior(sess.behavior as AgentBehavior);
    } else {
      sess.behavior = intent.legacyBehavior;
      sess.statusSummary = intent.headline;
      sess.isActive = isActiveBehavior(intent.legacyBehavior);
    }
  }

  return sessions;
}

export async function GET() {
  const now = Date.now();
  const openClawConfig = readOpenClawConfig();

  if (openClawConfig) {
    try {
      ensureAutoworkTicker();
    } catch {
      // Non-fatal if autowork ticker cannot initialize
    }
  }

  let runtimeSessions: GatewaySessionInfo[] = [];
  let openclawOnline = false;
  let anyRuntimeOnline = false;

  try {
    const discovery = await discoverAllRuntimes({
      includeSessions: true,
      now,
    });
    runtimeSessions = [...(discovery.sessions ?? [])];

    const openclawSource = discovery.sources.find((s) => s.id === 'openclaw');
    openclawOnline = Boolean(
      openclawSource &&
        openclawSource.enabled &&
        openclawSource.available &&
        !openclawSource.error,
    );
    anyRuntimeOnline =
      openclawOnline || discovery.sources.some((s) => s.status === 'online');

    const botName = openclawOnline ? readBotName() : null;
    if (botName) {
      for (const sess of runtimeSessions) {
        const runtimeRecord = sess as Partial<RuntimeSessionRecord>;
        if (
          runtimeRecord.runtimeSource === 'openclaw' &&
          !sess.isSubagent &&
          sess.name === 'Main'
        ) {
          sess.name = botName;
        }
      }
    }
  } catch {
    runtimeSessions = [];
    openclawOnline = false;
    anyRuntimeOnline = false;
  }

  // Collect ingested OpenTelemetry W3C / OTLP spans from the global ring buffer
  let otlpSessions: GatewaySessionInfo[] = [];
  try {
    const otlpSummaries = getGlobalOtlpRingBuffer().getSessions({ now });
    otlpSessions = otlpSummaries.map(otlpSummaryToGatewaySession);
  } catch {
    otlpSessions = [];
  }

  // Merge and deduplicate across OpenClaw + Runtime Adapters + OTLP Ring Buffer
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const mergedSessions: GatewaySessionInfo[] = [];

  for (const candidate of [...runtimeSessions, ...otlpSessions]) {
    const clone: GatewaySessionInfo = {
      ...candidate,
      childSessionIds: [...(candidate.childSessionIds ?? [])],
    };
    if (seenIds.has(clone.id) || seenKeys.has(clone.key)) {
      continue;
    }
    seenIds.add(clone.id);
    seenKeys.add(clone.key);
    mergedSessions.push(clone);
  }

  if (!anyRuntimeOnline && mergedSessions.length === 0) {
    return NextResponse.json({
      ok: false,
      sessions: [],
      count: 0,
      timestamp: now,
    });
  }

  const linkedSessions = linkUnifiedSessionHierarchy(mergedSessions);
  const enrichedSessions = enrichSessionsWithTaxonomy(linkedSessions);

  enrichedSessions.sort((a, b) => {
    if (a.isActive !== b.isActive) return Number(b.isActive) - Number(a.isActive);
    return (b.lastActivity ?? 0) - (a.lastActivity ?? 0);
  });

  return NextResponse.json({
    ok: true,
    timestamp: now,
    count: enrichedSessions.length,
    sessions: enrichedSessions,
  });
}
