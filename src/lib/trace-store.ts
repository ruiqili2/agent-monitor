// ============================================================================
// Trace Store — Bounded Ring-Buffer Execution Span & Waterfall Engine
//
// Pure reducer functions + observable TraceRecorder for tracking multi-agent
// tool calls, lifecycle transitions, subagent spawns/handoffs, latency
// percentiles (p50/p95), and stuck-loop / oscillation anomalies.
// ============================================================================

import type { AgentConfig } from './types';
import type { GatewaySessionInfo } from './gateway-client';
import {
  classifyExecutionIntent,
  classifyGatewaySessionIntent,
  GRANULAR_ACTIVITY_META,
  type ExecutionIntentInput,
  type GranularActivityCategory,
  type GranularActivityKind,
} from './execution-taxonomy';

// ---------------------------------------------------------------------------
// Core Span & Anomaly Types
// ---------------------------------------------------------------------------

export type TraceSpanStatus = 'running' | 'ok' | 'error' | 'aborted';

export interface TraceSpan {
  spanId: string;
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  parentAgentId: string | null;
  isSubagent: boolean;
  runId: string | null;
  kind: GranularActivityKind;
  category: GranularActivityCategory;
  headline: string;
  toolName: string | null;
  mcpServer: string | null;
  target: string | null;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  status: TraceSpanStatus;
  tokensDelta: number;
  errorMessage?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export type LoopAnomalyPattern =
  | 'repeated_tool_failure'
  | 'target_oscillation'
  | 'identical_retry_storm';

export interface LoopAnomaly {
  id: string;
  agentId: string;
  agentName: string;
  pattern: LoopAnomalyPattern;
  severity: 'warning' | 'critical';
  toolName: string | null;
  target: string | null;
  occurrences: number;
  spanIds: string[];
  firstSeenAt: number;
  lastSeenAt: number;
  summary: string;
  suggestion: string;
}

export interface AgentTraceSummary {
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  isSubagent: boolean;
  parentAgentId: string | null;
  spanCount: number;
  runningCount: number;
  errorCount: number;
  totalDurationMs: number;
  tokensDelta: number;
}

export interface TraceWaterfallSummary {
  windowStart: number;
  windowEnd: number;
  windowDurationMs: number;
  totalSpans: number;
  runningSpans: number;
  okSpans: number;
  errorSpans: number;
  abortedSpans: number;
  totalTokensDelta: number;
  p50DurationMs: number;
  p95DurationMs: number;
  maxDurationMs: number;
  byAgent: AgentTraceSummary[];
  byCategory: Record<GranularActivityCategory, number>;
  anomalies: LoopAnomaly[];
}

export interface TraceFilterOptions {
  agentId?: string | 'all';
  category?: GranularActivityCategory | 'all';
  status?: TraceSpanStatus | 'all';
  searchQuery?: string;
}

// ---------------------------------------------------------------------------
// Store State & Input Contracts
// ---------------------------------------------------------------------------

interface ActiveAgentCursor {
  activeSpanId: string | null;
  signature: string;
  lastTotalTokens: number;
}

export interface TraceStoreState {
  maxSpans: number;
  nextSeq: number;
  spans: TraceSpan[];
  cursors: Record<string, ActiveAgentCursor>;
}

export interface StartSpanInput {
  spanId?: string;
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  parentAgentId?: string | null;
  isSubagent?: boolean;
  runId?: string | null;
  kind: GranularActivityKind;
  headline?: string;
  toolName?: string | null;
  mcpServer?: string | null;
  target?: string | null;
  startedAt: number;
  endedAt?: number | null;
  status?: TraceSpanStatus;
  tokensDelta?: number;
  errorMessage?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface FinishSpanInput {
  endedAt: number;
  status?: Exclude<TraceSpanStatus, 'running'>;
  tokensDelta?: number;
  errorMessage?: string | null;
  target?: string | null;
  headline?: string;
}

export interface TraceSessionSnapshot extends ExecutionIntentInput {
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  parentAgentId?: string | null;
  runId?: string | null;
  totalTokens?: number;
  timestamp?: number;
}

// ---------------------------------------------------------------------------
// Pure Ring-Buffer Reducer Functions
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_TRACE_SPANS = 240;

export function createTraceStoreState(maxSpans = DEFAULT_MAX_TRACE_SPANS): TraceStoreState {
  return {
    maxSpans: Math.max(10, Math.floor(maxSpans)),
    nextSeq: 1,
    spans: [],
    cursors: {},
  };
}

/**
 * Enforce ring-buffer capacity while preferring to retain currently `running`
 * spans if completed spans can be evicted first.
 */
export function trimSpanRingBuffer(spans: readonly TraceSpan[], maxSpans: number): TraceSpan[] {
  const cap = Math.max(1, Math.floor(maxSpans));
  if (spans.length <= cap) {
    return [...spans];
  }

  let excess = spans.length - cap;
  const result: TraceSpan[] = [];

  for (const span of spans) {
    if (excess > 0 && span.status !== 'running') {
      excess--;
      continue;
    }
    result.push(span);
  }

  // If still over capacity (e.g. all spans are running), drop oldest FIFO
  if (result.length > cap) {
    return result.slice(result.length - cap);
  }
  return result;
}

export function appendTraceSpan(state: TraceStoreState, span: TraceSpan): TraceStoreState {
  const normalizedDuration =
    span.endedAt !== null
      ? Math.max(0, span.endedAt - span.startedAt)
      : Math.max(0, span.durationMs);
  const nextSpan: TraceSpan = {
    ...span,
    durationMs: normalizedDuration,
    tokensDelta: Math.max(0, Math.round(span.tokensDelta)),
  };
  const merged = trimSpanRingBuffer([...state.spans, nextSpan], state.maxSpans);
  return {
    ...state,
    nextSeq: state.nextSeq + 1,
    spans: merged,
  };
}

export function startTraceSpan(
  state: TraceStoreState,
  input: StartSpanInput,
): { state: TraceStoreState; span: TraceSpan } {
  const meta = GRANULAR_ACTIVITY_META[input.kind];
  const spanId = input.spanId ?? `span-${input.agentId}-${state.nextSeq}`;
  const endedAt = input.endedAt ?? null;
  const durationMs = endedAt !== null ? Math.max(0, endedAt - input.startedAt) : 0;
  const status: TraceSpanStatus = input.status ?? (endedAt !== null ? 'ok' : 'running');

  const span: TraceSpan = {
    spanId,
    agentId: input.agentId,
    agentName: input.agentName,
    agentEmoji: input.agentEmoji,
    parentAgentId: input.parentAgentId ?? null,
    isSubagent: Boolean(input.isSubagent ?? input.parentAgentId),
    runId: input.runId ?? null,
    kind: input.kind,
    category: meta.category,
    headline: input.headline ?? meta.label,
    toolName: input.toolName ?? null,
    mcpServer: input.mcpServer ?? null,
    target: input.target ?? null,
    startedAt: input.startedAt,
    endedAt,
    durationMs,
    status,
    tokensDelta: Math.max(0, Math.round(input.tokensDelta ?? 0)),
    errorMessage: input.errorMessage ?? null,
    metadata: input.metadata,
  };

  const nextState = appendTraceSpan(state, span);
  return { state: nextState, span };
}

export function finishTraceSpan(
  state: TraceStoreState,
  spanId: string,
  finish: FinishSpanInput,
): TraceStoreState {
  let changed = false;
  const updatedSpans = state.spans.map((span) => {
    if (span.spanId !== spanId) return span;
    changed = true;
    const endedAt = Math.max(span.startedAt, finish.endedAt);
    return {
      ...span,
      endedAt,
      durationMs: Math.max(0, endedAt - span.startedAt),
      status: finish.status ?? 'ok',
      tokensDelta:
        finish.tokensDelta !== undefined
          ? Math.max(0, Math.round(finish.tokensDelta))
          : span.tokensDelta,
      errorMessage:
        finish.errorMessage !== undefined ? finish.errorMessage : span.errorMessage,
      target: finish.target !== undefined ? finish.target : span.target,
      headline: finish.headline !== undefined ? finish.headline : span.headline,
    };
  });

  if (!changed) return state;
  return {
    ...state,
    spans: updatedSpans,
  };
}

/**
 * Ingest a live session snapshot, closing the previous span on activity/tool
 * transitions and opening a fresh span when the agent performs active work.
 */
export function ingestSessionUpdate(
  state: TraceStoreState,
  snapshot: TraceSessionSnapshot,
  now = snapshot.timestamp ?? 0,
): TraceStoreState {
  const intent = classifyExecutionIntent(snapshot);
  const prevCursor = state.cursors[snapshot.agentId];
  const currentTokens = Math.max(0, snapshot.totalTokens ?? prevCursor?.lastTotalTokens ?? 0);
  const tokensDelta =
    prevCursor && currentTokens >= prevCursor.lastTotalTokens
      ? currentTokens - prevCursor.lastTotalTokens
      : 0;

  const signature = `${intent.kind}|${snapshot.toolName ?? ''}|${intent.target ?? ''}|${snapshot.runId ?? ''}`;

  let workingState = state;
  let activeSpanId = prevCursor?.activeSpanId ?? null;

  const isTerminalError = intent.kind === 'blocked_error';
  const isIdle = intent.kind === 'idle';
  const isCompletedTurn = intent.phase === 'completed' && !snapshot.toolName;

  // If signature changed or agent transitioned to idle/completed/error, close open span
  if (activeSpanId && (prevCursor?.signature !== signature || isIdle || isCompletedTurn || isTerminalError)) {
    const closeStatus: Exclude<TraceSpanStatus, 'running'> = snapshot.aborted || snapshot.chatStatus === 'aborted'
      ? 'aborted'
      : isTerminalError
        ? 'error'
        : 'ok';
    workingState = finishTraceSpan(workingState, activeSpanId, {
      endedAt: now,
      status: closeStatus,
      tokensDelta,
      errorMessage: isTerminalError ? intent.target : undefined,
    });
    activeSpanId = null;
  } else if (activeSpanId && tokensDelta > 0) {
    // Accumulate live token delta onto the still-running span
    workingState = {
      ...workingState,
      spans: workingState.spans.map((s) =>
        s.spanId === activeSpanId
          ? {
              ...s,
              tokensDelta: s.tokensDelta + tokensDelta,
              durationMs: Math.max(0, now - s.startedAt),
            }
          : s,
      ),
    };
  }

  // Open a new span for non-idle activities if none is currently open for this signature
  if (!isIdle && !activeSpanId) {
    if (isTerminalError) {
      // Emit a crisp error/aborted span marker if no prior span absorbed it
      if (prevCursor?.signature !== signature) {
        const { state: afterErr } = startTraceSpan(workingState, {
          agentId: snapshot.agentId,
          agentName: snapshot.agentName,
          agentEmoji: snapshot.agentEmoji,
          parentAgentId: snapshot.parentAgentId ?? null,
          isSubagent: Boolean(snapshot.isSubagent ?? snapshot.parentAgentId),
          runId: snapshot.runId ?? null,
          kind: intent.kind,
          headline: intent.headline,
          toolName: snapshot.toolName ?? null,
          mcpServer: intent.mcpServer,
          target: intent.target,
          startedAt: now,
          endedAt: now,
          status: snapshot.aborted || snapshot.chatStatus === 'aborted' ? 'aborted' : 'error',
          tokensDelta,
          errorMessage: intent.target,
        });
        workingState = afterErr;
      }
    } else if (isCompletedTurn) {
      if (prevCursor?.signature !== signature) {
        const { state: afterReport } = startTraceSpan(workingState, {
          agentId: snapshot.agentId,
          agentName: snapshot.agentName,
          agentEmoji: snapshot.agentEmoji,
          parentAgentId: snapshot.parentAgentId ?? null,
          isSubagent: Boolean(snapshot.isSubagent ?? snapshot.parentAgentId),
          runId: snapshot.runId ?? null,
          kind: 'reporting',
          headline: intent.headline,
          toolName: null,
          mcpServer: null,
          target: intent.target,
          startedAt: now,
          endedAt: now,
          status: 'ok',
          tokensDelta,
        });
        workingState = afterReport;
      }
    } else {
      const { state: afterStart, span } = startTraceSpan(workingState, {
        agentId: snapshot.agentId,
        agentName: snapshot.agentName,
        agentEmoji: snapshot.agentEmoji,
        parentAgentId: snapshot.parentAgentId ?? null,
        isSubagent: Boolean(snapshot.isSubagent ?? snapshot.parentAgentId),
        runId: snapshot.runId ?? null,
        kind: intent.kind,
        headline: intent.headline,
        toolName: snapshot.toolName ?? null,
        mcpServer: intent.mcpServer,
        target: intent.target,
        startedAt: now,
        status: 'running',
        tokensDelta,
      });
      workingState = afterStart;
      activeSpanId = span.spanId;
    }
  }

  return {
    ...workingState,
    cursors: {
      ...workingState.cursors,
      [snapshot.agentId]: {
        activeSpanId,
        signature,
        lastTotalTokens: currentTokens,
      },
    },
  };
}

/**
 * Batch-ingest all sessions from `/api/gateway`, resolving subagent relationships
 * and context fill ratios automatically.
 */
export function ingestGatewaySessions(
  state: TraceStoreState,
  sessions: readonly GatewaySessionInfo[],
  now: number,
): TraceStoreState {
  let next = state;
  for (const sess of sessions) {
    const intent = classifyGatewaySessionIntent(sess, sessions);
    const childIds = sess.childSessionIds ?? [];
    const childSet = new Set(childIds);
    const activeSubagentCount = sessions.filter((s) => childSet.has(s.id) && s.isActive).length;
    const contextFillRatio =
      sess.contextTokens > 0 && sess.totalTokens > 0
        ? Math.min(1, sess.totalTokens / sess.contextTokens)
        : null;

    next = ingestSessionUpdate(
      next,
      {
        agentId: sess.id,
        agentName: sess.displayName ?? sess.name,
        agentEmoji: sess.emoji,
        parentAgentId: sess.parentSessionId ?? null,
        isSubagent: sess.isSubagent,
        runId: sess.lastRunId ?? null,
        toolName: sess.currentToolName ?? null,
        toolPhase: sess.currentToolPhase ?? null,
        agentStatus: sess.agentStatus ?? null,
        chatStatus: sess.chatStatus ?? null,
        agentEventData: sess.agentEventData ?? null,
        subagentCount: childIds.length,
        activeSubagentCount,
        contextFillRatio,
        aborted: sess.aborted,
        statusSummary: sess.statusSummary ?? intent.headline,
        totalTokens: sess.totalTokens,
        timestamp: now,
      },
      now,
    );
  }
  return next;
}

// ---------------------------------------------------------------------------
// Stuck-Loop & Oscillation Anomaly Detector
// ---------------------------------------------------------------------------

export interface LoopDetectionOptions {
  /** Minimum consecutive failures on the same tool to flag (default: 3) */
  failureThreshold?: number;
  /** Minimum alternating spans (A -> B -> A -> B) to flag oscillation (default: 4) */
  oscillationLength?: number;
  /** Minimum consecutive identical (tool, target) calls to flag retry storm (default: 4) */
  identicalStormThreshold?: number;
}

function spanToolKey(span: TraceSpan): string {
  return (span.toolName ?? span.kind).toLowerCase().trim();
}

function spanSignatureKey(span: TraceSpan): string {
  return `${spanToolKey(span)}::${(span.target ?? '').toLowerCase().trim()}`;
}

/**
 * Deterministically inspect spans per agent to surface stuck tool loops:
 * 1. `repeated_tool_failure`: >= 3 consecutive failed/aborted invocations of the same tool
 * 2. `target_oscillation`: alternating A -> B -> A -> B cycle (>= 4 spans) without forward progress
 * 3. `identical_retry_storm`: >= 4 consecutive identical (tool, target) calls
 */
export function detectLoopAnomalies(
  spans: readonly TraceSpan[],
  options?: LoopDetectionOptions,
): LoopAnomaly[] {
  const failureThreshold = Math.max(2, options?.failureThreshold ?? 3);
  const oscillationLength = Math.max(4, options?.oscillationLength ?? 4);
  const stormThreshold = Math.max(3, options?.identicalStormThreshold ?? 4);

  const byAgent = new Map<string, TraceSpan[]>();
  for (const span of spans) {
    if (span.kind === 'idle') continue;
    const list = byAgent.get(span.agentId);
    if (list) {
      list.push(span);
    } else {
      byAgent.set(span.agentId, [span]);
    }
  }

  const anomalies: LoopAnomaly[] = [];

  for (const [agentId, agentSpans] of byAgent.entries()) {
    const ordered = [...agentSpans].sort((a, b) => a.startedAt - b.startedAt);
    if (ordered.length < Math.min(failureThreshold, oscillationLength, stormThreshold)) {
      continue;
    }

    const agentName = ordered[ordered.length - 1].agentName;

    // 1. Check trailing consecutive failures on the same tool
    // Allow an actively `running` retry of the SAME tool at the very tip to extend the streak
    let failEndIdx = ordered.length - 1;
    const tipSpan = ordered[failEndIdx];
    let includeRunningTip = false;
    if (tipSpan.status === 'running' && failEndIdx >= 1) {
      const prevSpan = ordered[failEndIdx - 1];
      if (
        (prevSpan.status === 'error' || prevSpan.status === 'aborted') &&
        spanToolKey(prevSpan) === spanToolKey(tipSpan)
      ) {
        includeRunningTip = true;
        failEndIdx -= 1;
      }
    }

    if (
      failEndIdx >= 0 &&
      (ordered[failEndIdx].status === 'error' || ordered[failEndIdx].status === 'aborted')
    ) {
      const anchorKey = spanToolKey(ordered[failEndIdx]);
      const failedStreak: TraceSpan[] = [ordered[failEndIdx]];
      for (let i = failEndIdx - 1; i >= 0; i--) {
        const candidate = ordered[i];
        if (
          (candidate.status === 'error' || candidate.status === 'aborted') &&
          spanToolKey(candidate) === anchorKey
        ) {
          failedStreak.unshift(candidate);
        } else {
          break;
        }
      }

      if (failedStreak.length >= failureThreshold) {
        const allStreak = includeRunningTip ? [...failedStreak, tipSpan] : failedStreak;
        const first = allStreak[0];
        const last = allStreak[allStreak.length - 1];
        const toolLabel = last.toolName ?? GRANULAR_ACTIVITY_META[last.kind].shortLabel;
        anomalies.push({
          id: `anomaly-fail-${agentId}-${first.spanId}`,
          agentId,
          agentName,
          pattern: 'repeated_tool_failure',
          severity: failedStreak.length >= 5 ? 'critical' : 'warning',
          toolName: last.toolName,
          target: last.target,
          occurrences: failedStreak.length,
          spanIds: allStreak.map((s) => s.spanId),
          firstSeenAt: first.startedAt,
          lastSeenAt: last.endedAt ?? last.startedAt,
          summary: `${agentName} failed ${toolLabel} ${failedStreak.length}x consecutively`,
          suggestion: `Inspect ${toolLabel} error output or interrupt ${agentName} with an alternative approach.`,
        });
        continue;
      }
    }

    // 2. Check identical (tool, target) retry storm at tail
    const tailAnchorSig = spanSignatureKey(ordered[ordered.length - 1]);
    const tailAnchorTarget = ordered[ordered.length - 1].target;
    if (tailAnchorTarget || ordered[ordered.length - 1].toolName) {
      const identicalStreak: TraceSpan[] = [ordered[ordered.length - 1]];
      for (let i = ordered.length - 2; i >= 0; i--) {
        if (spanSignatureKey(ordered[i]) === tailAnchorSig) {
          identicalStreak.unshift(ordered[i]);
        } else {
          break;
        }
      }

      if (identicalStreak.length >= stormThreshold) {
        const first = identicalStreak[0];
        const last = identicalStreak[identicalStreak.length - 1];
        const toolLabel = last.toolName ?? GRANULAR_ACTIVITY_META[last.kind].shortLabel;
        anomalies.push({
          id: `anomaly-storm-${agentId}-${first.spanId}`,
          agentId,
          agentName,
          pattern: 'identical_retry_storm',
          severity: identicalStreak.length >= 6 ? 'critical' : 'warning',
          toolName: last.toolName,
          target: last.target,
          occurrences: identicalStreak.length,
          spanIds: identicalStreak.map((s) => s.spanId),
          firstSeenAt: first.startedAt,
          lastSeenAt: last.endedAt ?? last.startedAt,
          summary: `${agentName} repeated ${toolLabel}${last.target ? ` (${last.target})` : ''} ${identicalStreak.length}x without advancing`,
          suggestion: `Verify whether ${agentName} is missing file/context state or stuck re-reading the same target.`,
        });
        continue;
      }
    }

    // 3. Check alternating A -> B -> A -> B target/tool oscillation at tail
    if (ordered.length >= oscillationLength) {
      const n = ordered.length;
      const sigA = spanSignatureKey(ordered[n - 2]);
      const sigB = spanSignatureKey(ordered[n - 1]);
      if (sigA !== sigB) {
        const oscSpans: TraceSpan[] = [ordered[n - 2], ordered[n - 1]];
        for (let i = n - 3; i >= 0; i--) {
          const expected = (n - 1 - i) % 2 === 1 ? sigA : sigB;
          if (spanSignatureKey(ordered[i]) === expected) {
            oscSpans.unshift(ordered[i]);
          } else {
            break;
          }
        }

        if (oscSpans.length >= oscillationLength) {
          const first = oscSpans[0];
          const last = oscSpans[oscSpans.length - 1];
          const secondToLast = oscSpans[oscSpans.length - 2];
          const hasErrors = oscSpans.some((s) => s.status === 'error' || s.status === 'aborted');
          const labelA = secondToLast.toolName ?? GRANULAR_ACTIVITY_META[secondToLast.kind].shortLabel;
          const labelB = last.toolName ?? GRANULAR_ACTIVITY_META[last.kind].shortLabel;
          anomalies.push({
            id: `anomaly-osc-${agentId}-${first.spanId}`,
            agentId,
            agentName,
            pattern: 'target_oscillation',
            severity: oscSpans.length >= 6 || hasErrors ? 'critical' : 'warning',
            toolName: last.toolName ?? secondToLast.toolName,
            target: secondToLast.target ?? last.target,
            occurrences: oscSpans.length,
            spanIds: oscSpans.map((s) => s.spanId),
            firstSeenAt: first.startedAt,
            lastSeenAt: last.endedAt ?? last.startedAt,
            summary: `${agentName} oscillating between ${labelA} and ${labelB} (${oscSpans.length} spans)`,
            suggestion: `Review edit-test cycle on ${secondToLast.target ?? labelA}; agent is cycling without converging.`,
          });
        }
      }
    }
  }

  return anomalies;
}

// ---------------------------------------------------------------------------
// Filtering & Waterfall Summary Analytics (p50 / p95 Latency)
// ---------------------------------------------------------------------------

export function filterTraceSpans(
  spans: readonly TraceSpan[],
  filter?: TraceFilterOptions,
): TraceSpan[] {
  if (!filter) return [...spans];
  const query = filter.searchQuery?.trim().toLowerCase() ?? '';

  return spans.filter((span) => {
    if (filter.agentId && filter.agentId !== 'all' && span.agentId !== filter.agentId) {
      return false;
    }
    if (filter.category && filter.category !== 'all' && span.category !== filter.category) {
      return false;
    }
    if (filter.status && filter.status !== 'all' && span.status !== filter.status) {
      return false;
    }
    if (query) {
      const haystack = [
        span.agentName,
        span.headline,
        span.toolName ?? '',
        span.target ?? '',
        span.mcpServer ?? '',
        span.kind,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

/**
 * Nearest-rank / interpolated percentile calculation on an ascending numeric array.
 */
export function computePercentile(sortedAscending: readonly number[], percentile: number): number {
  if (sortedAscending.length === 0) return 0;
  if (sortedAscending.length === 1) return sortedAscending[0];
  const clamped = Math.max(0, Math.min(100, percentile));
  const rank = (clamped / 100) * (sortedAscending.length - 1);
  const lowerIdx = Math.floor(rank);
  const upperIdx = Math.ceil(rank);
  if (lowerIdx === upperIdx) return Math.round(sortedAscending[lowerIdx]);
  const weight = rank - lowerIdx;
  return Math.round(
    sortedAscending[lowerIdx] * (1 - weight) + sortedAscending[upperIdx] * weight,
  );
}

export interface SummarizeWaterfallOptions {
  referenceNow?: number;
  anomalies?: LoopAnomaly[];
}

export function summarizeTraceWaterfall(
  spans: readonly TraceSpan[],
  options?: SummarizeWaterfallOptions,
): TraceWaterfallSummary {
  const emptyCategories: Record<GranularActivityCategory, number> = {
    orchestration: 0,
    coding: 0,
    execution: 0,
    research: 0,
    system: 0,
    anomaly: 0,
    idle: 0,
  };

  if (spans.length === 0) {
    return {
      windowStart: 0,
      windowEnd: 0,
      windowDurationMs: 0,
      totalSpans: 0,
      runningSpans: 0,
      okSpans: 0,
      errorSpans: 0,
      abortedSpans: 0,
      totalTokensDelta: 0,
      p50DurationMs: 0,
      p95DurationMs: 0,
      maxDurationMs: 0,
      byAgent: [],
      byCategory: emptyCategories,
      anomalies: options?.anomalies ?? [],
    };
  }

  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const s of spans) {
    if (s.startedAt < minStart) minStart = s.startedAt;
    const candidateEnd = s.endedAt ?? s.startedAt + Math.max(0, s.durationMs);
    if (candidateEnd > maxEnd) maxEnd = candidateEnd;
  }

  const refNow =
    options?.referenceNow !== undefined ? Math.max(maxEnd, options.referenceNow) : maxEnd;

  let runningSpans = 0;
  let okSpans = 0;
  let errorSpans = 0;
  let abortedSpans = 0;
  let totalTokensDelta = 0;

  const durations: number[] = [];
  const agentMap = new Map<string, AgentTraceSummary>();
  const byCategory: Record<GranularActivityCategory, number> = { ...emptyCategories };

  for (const span of spans) {
    const effectiveEnd =
      span.endedAt !== null
        ? span.endedAt
        : Math.max(span.startedAt + span.durationMs, refNow);
    if (effectiveEnd > maxEnd) maxEnd = effectiveEnd;
    const effectiveDuration = Math.max(0, effectiveEnd - span.startedAt);

    durations.push(effectiveDuration);
    totalTokensDelta += Math.max(0, span.tokensDelta);
    byCategory[span.category] = (byCategory[span.category] ?? 0) + 1;

    switch (span.status) {
      case 'running':
        runningSpans++;
        break;
      case 'ok':
        okSpans++;
        break;
      case 'error':
        errorSpans++;
        break;
      case 'aborted':
        abortedSpans++;
        break;
    }

    const existing = agentMap.get(span.agentId);
    if (existing) {
      existing.spanCount += 1;
      if (span.status === 'running') existing.runningCount += 1;
      if (span.status === 'error' || span.status === 'aborted') existing.errorCount += 1;
      existing.totalDurationMs += effectiveDuration;
      existing.tokensDelta += Math.max(0, span.tokensDelta);
    } else {
      agentMap.set(span.agentId, {
        agentId: span.agentId,
        agentName: span.agentName,
        agentEmoji: span.agentEmoji,
        isSubagent: span.isSubagent,
        parentAgentId: span.parentAgentId,
        spanCount: 1,
        runningCount: span.status === 'running' ? 1 : 0,
        errorCount: span.status === 'error' || span.status === 'aborted' ? 1 : 0,
        totalDurationMs: effectiveDuration,
        tokensDelta: Math.max(0, span.tokensDelta),
      });
    }
  }

  durations.sort((a, b) => a - b);

  return {
    windowStart: minStart,
    windowEnd: maxEnd,
    windowDurationMs: Math.max(1, maxEnd - minStart),
    totalSpans: spans.length,
    runningSpans,
    okSpans,
    errorSpans,
    abortedSpans,
    totalTokensDelta,
    p50DurationMs: computePercentile(durations, 50),
    p95DurationMs: computePercentile(durations, 95),
    maxDurationMs: durations[durations.length - 1] ?? 0,
    byAgent: Array.from(agentMap.values()),
    byCategory,
    anomalies: options?.anomalies ?? detectLoopAnomalies(spans),
  };
}

// ---------------------------------------------------------------------------
// Observable TraceRecorder (Compatible with React useSyncExternalStore)
// ---------------------------------------------------------------------------

export type TraceSubscriber = () => void;

export class TraceRecorder {
  private state: TraceStoreState;
  private listeners = new Set<TraceSubscriber>();

  constructor(maxSpans = DEFAULT_MAX_TRACE_SPANS, initialState?: TraceStoreState) {
    this.state = initialState ?? createTraceStoreState(maxSpans);
  }

  getState = (): TraceStoreState => this.state;

  getSpans = (): TraceSpan[] => this.state.spans;

  getAnomalies = (options?: LoopDetectionOptions): LoopAnomaly[] =>
    detectLoopAnomalies(this.state.spans, options);

  getAgentAnomaly = (agentId: string, options?: LoopDetectionOptions): LoopAnomaly | null =>
    this.getAnomalies(options).find((a) => a.agentId === agentId) ?? null;

  getSummary = (options?: SummarizeWaterfallOptions): TraceWaterfallSummary =>
    summarizeTraceWaterfall(this.state.spans, options);

  subscribe = (listener: TraceSubscriber): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  startSpan(input: StartSpanInput): TraceSpan {
    const { state, span } = startTraceSpan(this.state, input);
    this.state = state;
    this.emit();
    return span;
  }

  finishSpan(spanId: string, finish: FinishSpanInput): void {
    const next = finishTraceSpan(this.state, spanId, finish);
    if (next !== this.state) {
      this.state = next;
      this.emit();
    }
  }

  appendSpan(span: TraceSpan): void {
    this.state = appendTraceSpan(this.state, span);
    this.emit();
  }

  ingestSession(snapshot: TraceSessionSnapshot, now?: number): void {
    this.state = ingestSessionUpdate(this.state, snapshot, now);
    this.emit();
  }

  ingestGatewaySessions(sessions: readonly GatewaySessionInfo[], now: number): void {
    this.state = ingestGatewaySessions(this.state, sessions, now);
    this.emit();
  }

  clear(): void {
    this.state = createTraceStoreState(this.state.maxSpans);
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

// ---------------------------------------------------------------------------
// Realistic Multi-Agent Demo Trace Generator
// ---------------------------------------------------------------------------

export interface DemoTraceOptions {
  /** Anchor timestamp (defaults to fixed deterministic epoch if omitted in tests or passed by caller) */
  baseTime?: number;
  /** Include a realistic stuck-loop subagent scenario so anomaly banners can be previewed */
  includeLoopAnomaly?: boolean;
}

const FALLBACK_DEMO_AGENTS: Array<Pick<AgentConfig, 'id' | 'name' | 'emoji' | 'isSubagent' | 'parentId'>> = [
  { id: 'lead-architect', name: 'Architect', emoji: '🦉', isSubagent: false, parentId: null },
  { id: 'sub-coder', name: 'CodeWorker', emoji: '⚡', isSubagent: true, parentId: 'lead-architect' },
  { id: 'sub-research', name: 'Scout', emoji: '🔭', isSubagent: true, parentId: 'lead-architect' },
  { id: 'sub-qa', name: 'Verifier', emoji: '🧪', isSubagent: true, parentId: 'lead-architect' },
];

/**
 * Build a rich, deterministic multi-agent trace waterfall spanning coordinator
 * planning, parallel subagent delegation, MCP tool calls, code edits, test runs,
 * context compaction, synthesis, and optional stuck-loop detection.
 */
export function generateDemoTraceSpans(
  agents?: readonly Pick<AgentConfig, 'id' | 'name' | 'emoji' | 'isSubagent' | 'parentId'>[],
  options?: DemoTraceOptions,
): TraceSpan[] {
  const roster = agents && agents.length > 0 ? agents : FALLBACK_DEMO_AGENTS;
  const lead = roster[0];
  const workerA = roster[1] ?? {
    id: `${lead.id}-sub-1`,
    name: 'Sub-Coder',
    emoji: '⚡',
    isSubagent: true,
    parentId: lead.id,
  };
  const workerB = roster[2] ?? {
    id: `${lead.id}-sub-2`,
    name: 'Sub-Scout',
    emoji: '🔭',
    isSubagent: true,
    parentId: lead.id,
  };
  const workerQa = roster[3] ?? {
    id: `${lead.id}-sub-3`,
    name: 'Sub-QA',
    emoji: '🧪',
    isSubagent: true,
    parentId: lead.id,
  };

  const t0 = options?.baseTime ?? 1_760_000_000_000;
  const includeLoop = options?.includeLoopAnomaly ?? true;

  let state = createTraceStoreState(120);

  const add = (spec: StartSpanInput) => {
    state = startTraceSpan(state, spec).state;
  };

  // Coordinator: Plan -> Delegate -> Wait -> Synthesize
  add({
    agentId: lead.id,
    agentName: lead.name,
    agentEmoji: lead.emoji,
    parentAgentId: null,
    isSubagent: false,
    runId: 'run-wave-1',
    kind: 'planning',
    headline: 'Planning · Decompose 3 parallel workstreams',
    toolName: 'todo_write',
    target: '3 workstreams',
    startedAt: t0,
    endedAt: t0 + 1_400,
    status: 'ok',
    tokensDelta: 1_120,
  });

  add({
    agentId: lead.id,
    agentName: lead.name,
    agentEmoji: lead.emoji,
    parentAgentId: null,
    isSubagent: false,
    runId: 'run-wave-1',
    kind: 'delegating',
    headline: 'Delegating · 3 subagents',
    toolName: 'task',
    target: '3 subagents',
    startedAt: t0 + 1_450,
    endedAt: t0 + 2_300,
    status: 'ok',
    tokensDelta: 840,
  });

  // Subagent A (Coder): Search -> Read -> Edit -> Build
  add({
    agentId: workerA.id,
    agentName: workerA.name,
    agentEmoji: workerA.emoji,
    parentAgentId: workerA.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-coder',
    kind: 'code_searching',
    headline: 'Searching executionStateToBehavior',
    toolName: 'grep',
    target: 'executionStateToBehavior',
    startedAt: t0 + 2_400,
    endedAt: t0 + 3_250,
    status: 'ok',
    tokensDelta: 620,
  });

  add({
    agentId: workerA.id,
    agentName: workerA.name,
    agentEmoji: workerA.emoji,
    parentAgentId: workerA.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-coder',
    kind: 'code_reading',
    headline: 'Reading src/api/gateway/route.ts',
    toolName: 'view',
    target: 'src/api/gateway/route.ts',
    startedAt: t0 + 3_300,
    endedAt: t0 + 4_500,
    status: 'ok',
    tokensDelta: 1_950,
  });

  add({
    agentId: workerA.id,
    agentName: workerA.name,
    agentEmoji: workerA.emoji,
    parentAgentId: workerA.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-coder',
    kind: 'code_editing',
    headline: 'Editing src/lib/execution-taxonomy.ts',
    toolName: 'edit',
    target: 'src/lib/execution-taxonomy.ts',
    startedAt: t0 + 4_600,
    endedAt: t0 + 7_400,
    status: 'ok',
    tokensDelta: 3_420,
  });

  add({
    agentId: workerA.id,
    agentName: workerA.name,
    agentEmoji: workerA.emoji,
    parentAgentId: workerA.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-coder',
    kind: 'building',
    headline: 'Building Next.js app',
    toolName: 'powershell',
    target: 'npm run build',
    startedAt: t0 + 7_500,
    endedAt: null,
    status: 'running',
    tokensDelta: 910,
  });

  // Subagent B (Researcher): MCP GitHub -> Web Fetch -> Context Compact -> Report
  add({
    agentId: workerB.id,
    agentName: workerB.name,
    agentEmoji: workerB.emoji,
    parentAgentId: workerB.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-scout',
    kind: 'mcp_calling',
    headline: 'MCP github · search_code',
    toolName: 'mcp__github__search_code',
    mcpServer: 'github',
    target: 'SessionLiveState',
    startedAt: t0 + 2_500,
    endedAt: t0 + 4_800,
    status: 'ok',
    tokensDelta: 2_310,
  });

  add({
    agentId: workerB.id,
    agentName: workerB.name,
    agentEmoji: workerB.emoji,
    parentAgentId: workerB.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-scout',
    kind: 'web_researching',
    headline: 'Researching modelcontextprotocol.io/specification',
    toolName: 'web_fetch',
    target: 'modelcontextprotocol.io/specification',
    startedAt: t0 + 4_900,
    endedAt: t0 + 6_700,
    status: 'ok',
    tokensDelta: 4_180,
  });

  add({
    agentId: workerB.id,
    agentName: workerB.name,
    agentEmoji: workerB.emoji,
    parentAgentId: workerB.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-scout',
    kind: 'context_compacting',
    headline: 'Compacting context (94% context)',
    toolName: null,
    target: '94% context',
    startedAt: t0 + 6_800,
    endedAt: t0 + 7_900,
    status: 'ok',
    tokensDelta: 480,
  });

  add({
    agentId: workerB.id,
    agentName: workerB.name,
    agentEmoji: workerB.emoji,
    parentAgentId: workerB.parentId ?? lead.id,
    isSubagent: true,
    runId: 'run-sub-scout',
    kind: 'reporting',
    headline: 'Reported back to coordinator',
    toolName: null,
    target: null,
    startedAt: t0 + 8_000,
    endedAt: t0 + 8_900,
    status: 'ok',
    tokensDelta: 740,
  });

  // Coordinator waiting while subagents execute
  add({
    agentId: lead.id,
    agentName: lead.name,
    agentEmoji: lead.emoji,
    parentAgentId: null,
    isSubagent: false,
    runId: 'run-wave-1',
    kind: 'waiting_subagents',
    headline: 'Waiting on 2 active subagents',
    toolName: 'read_agent',
    target: '2 active subagents',
    startedAt: t0 + 2_350,
    endedAt: null,
    status: 'running',
    tokensDelta: 190,
  });

  // Subagent C (QA): Optional stuck loop on failing test command
  if (includeLoop) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const attemptStart = t0 + 3_000 + attempt * 1_900;
      add({
        agentId: workerQa.id,
        agentName: workerQa.name,
        agentEmoji: workerQa.emoji,
        parentAgentId: workerQa.parentId ?? lead.id,
        isSubagent: true,
        runId: 'run-sub-qa',
        kind: 'testing',
        headline: 'Running vitest suite',
        toolName: 'vitest',
        target: 'npx vitest run src/__tests__/ws.test.ts',
        startedAt: attemptStart,
        endedAt: attemptStart + 1_650,
        status: 'error',
        tokensDelta: 890,
        errorMessage: 'ECONNREFUSED 127.0.0.1:18789 during mock WebSocket handshake',
      });
    }
  } else {
    add({
      agentId: workerQa.id,
      agentName: workerQa.name,
      agentEmoji: workerQa.emoji,
      parentAgentId: workerQa.parentId ?? lead.id,
      isSubagent: true,
      runId: 'run-sub-qa',
      kind: 'testing',
      headline: 'Running vitest suite',
      toolName: 'vitest',
      target: 'npx vitest run',
      startedAt: t0 + 3_200,
      endedAt: t0 + 6_100,
      status: 'ok',
      tokensDelta: 1_240,
    });
  }

  return state.spans;
}

export function createDemoTraceRecorder(
  agents?: readonly Pick<AgentConfig, 'id' | 'name' | 'emoji' | 'isSubagent' | 'parentId'>[],
  options?: DemoTraceOptions,
): TraceRecorder {
  const spans = generateDemoTraceSpans(agents, options);
  let state = createTraceStoreState(DEFAULT_MAX_TRACE_SPANS);
  for (const span of spans) {
    state = appendTraceSpan(state, span);
  }
  return new TraceRecorder(DEFAULT_MAX_TRACE_SPANS, state);
}
