// ============================================================================
// ExecutionWaterfall — Multi-Agent Gantt / Span Trace Waterfall & Loop Inspector
//
// Renders live scaled timeline bars across parent coordinators and subagents,
// filter pills (agent / category / status), p50 & p95 latency stats, stuck-loop
// anomaly callout banners, and a click-to-inspect span detail drawer.
// ============================================================================

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { formatTokens } from '@/lib/state-mapper';
import {
  formatSpanDuration,
  GRANULAR_ACTIVITY_META,
  type ExecutionIntent,
  type GranularActivityCategory,
} from '@/lib/execution-taxonomy';
import {
  detectLoopAnomalies,
  filterTraceSpans,
  summarizeTraceWaterfall,
  type LoopAnomaly,
  type LoopAnomalyPattern,
  type TraceSpan,
  type TraceSpanStatus,
} from '@/lib/trace-store';
import { LiveIntentBadge } from './LiveIntentBadge';

export interface ExecutionWaterfallProps {
  spans: readonly TraceSpan[];
  anomalies?: readonly LoopAnomaly[];
  /** Optional reference clock (ms) for deterministic live-bar scaling */
  now?: number;
  title?: string;
  maxVisibleSpans?: number;
  initialAgentFilter?: string;
  initialCategoryFilter?: GranularActivityCategory | 'all';
  initialStatusFilter?: TraceSpanStatus | 'all';
  onSelectSpan?: (span: TraceSpan | null) => void;
  onDismissAnomaly?: (anomalyId: string) => void;
  className?: string;
}

const CATEGORY_OPTIONS: Array<{ value: GranularActivityCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'orchestration', label: 'Orchestration' },
  { value: 'coding', label: 'Coding' },
  { value: 'execution', label: 'Execution' },
  { value: 'research', label: 'Research & MCP' },
  { value: 'system', label: 'System' },
  { value: 'anomaly', label: 'Anomaly' },
];

const STATUS_OPTIONS: Array<{ value: TraceSpanStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All Status' },
  { value: 'running', label: 'Running' },
  { value: 'ok', label: 'OK' },
  { value: 'error', label: 'Error' },
  { value: 'aborted', label: 'Aborted' },
];

const PATTERN_LABELS: Record<LoopAnomalyPattern, string> = {
  repeated_tool_failure: 'Repeated Tool Failure',
  target_oscillation: 'Target Oscillation',
  identical_retry_storm: 'Identical Retry Storm',
};

function getSpanBarColor(span: TraceSpan): string {
  if (span.status === 'error' || span.status === 'aborted') {
    return 'var(--accent-danger)';
  }
  const meta = GRANULAR_ACTIVITY_META[span.kind];
  return meta.neonColor;
}

function spanToExecutionIntent(span: TraceSpan): ExecutionIntent {
  const meta = GRANULAR_ACTIVITY_META[span.kind];
  return {
    kind: span.kind,
    headline: span.headline,
    target: span.target,
    mcpServer: span.mcpServer,
    phase:
      span.status === 'running'
        ? 'running'
        : span.status === 'ok'
          ? 'completed'
          : 'error',
    legacyBehavior: meta.legacyBehavior,
    confidence: span.toolName || span.mcpServer ? 'exact' : 'inferred',
  };
}

function formatClockTimestamp(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return `${ts}ms`;
  }
}

export function ExecutionWaterfall({
  spans,
  anomalies: anomaliesProp,
  now: nowProp,
  title = 'Execution Trace & Tool Waterfall',
  maxVisibleSpans = 80,
  initialAgentFilter = 'all',
  initialCategoryFilter = 'all',
  initialStatusFilter = 'all',
  onSelectSpan,
  onDismissAnomaly,
  className = '',
}: ExecutionWaterfallProps) {
  const [agentFilter, setAgentFilter] = useState<string>(initialAgentFilter);
  const [categoryFilter, setCategoryFilter] = useState<GranularActivityCategory | 'all'>(
    initialCategoryFilter,
  );
  const [statusFilter, setStatusFilter] = useState<TraceSpanStatus | 'all'>(initialStatusFilter);
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});

  const hasRunningSpans = useMemo(
    () => spans.some((s) => s.status === 'running'),
    [spans],
  );

  const [liveClock, setLiveClock] = useState<number | null>(() =>
    typeof nowProp === 'number' ? nowProp : null,
  );

  useEffect(() => {
    if (nowProp !== undefined || !hasRunningSpans) return;
    const tick = () => setLiveClock(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [nowProp, hasRunningSpans]);

  const effectiveNow = nowProp ?? liveClock ?? undefined;

  const computedAnomalies = useMemo(
    () => (anomaliesProp ? [...anomaliesProp] : detectLoopAnomalies(spans)),
    [anomaliesProp, spans],
  );

  const visibleAnomalies = useMemo(
    () => computedAnomalies.filter((a) => !dismissedIds[a.id]),
    [computedAnomalies, dismissedIds],
  );

  const overallSummary = useMemo(
    () =>
      summarizeTraceWaterfall(spans, {
        referenceNow: effectiveNow,
        anomalies: computedAnomalies,
      }),
    [spans, effectiveNow, computedAnomalies],
  );

  const filteredSpans = useMemo(() => {
    const matching = filterTraceSpans(spans, {
      agentId: agentFilter,
      category: categoryFilter,
      status: statusFilter,
    });
    const sorted = [...matching].sort((a, b) => a.startedAt - b.startedAt);
    if (sorted.length > maxVisibleSpans) {
      return sorted.slice(sorted.length - maxVisibleSpans);
    }
    return sorted;
  }, [spans, agentFilter, categoryFilter, statusFilter, maxVisibleSpans]);

  const filteredSummary = useMemo(
    () =>
      summarizeTraceWaterfall(filteredSpans, {
        referenceNow: effectiveNow,
        anomalies: computedAnomalies,
      }),
    [filteredSpans, effectiveNow, computedAnomalies],
  );

  const selectedSpan = useMemo(
    () => spans.find((s) => s.spanId === selectedSpanId) ?? null,
    [spans, selectedSpanId],
  );

  const selectedSpanAnomaly = useMemo(() => {
    if (!selectedSpan) return null;
    return computedAnomalies.find((a) => a.agentId === selectedSpan.agentId) ?? null;
  }, [selectedSpan, computedAnomalies]);

  const handleSelectSpan = (span: TraceSpan) => {
    const nextId = selectedSpanId === span.spanId ? null : span.spanId;
    setSelectedSpanId(nextId);
    onSelectSpan?.(nextId ? span : null);
  };

  const handleCloseDrawer = () => {
    setSelectedSpanId(null);
    onSelectSpan?.(null);
  };

  const handleDismissAnomaly = (anomalyId: string) => {
    setDismissedIds((prev) => ({ ...prev, [anomalyId]: true }));
    onDismissAnomaly?.(anomalyId);
  };

  const handleResetFilters = () => {
    setAgentFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
  };

  const hasActiveFilter =
    agentFilter !== 'all' || categoryFilter !== 'all' || statusFilter !== 'all';

  const anomalySpanSet = useMemo(() => {
    const set = new Set<string>();
    for (const anomaly of computedAnomalies) {
      for (const id of anomaly.spanIds) {
        set.add(id);
      }
    }
    return set;
  }, [computedAnomalies]);

  const rulerTicks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <section
      aria-label={title}
      data-testid="execution-waterfall"
      className={`rounded-xl border p-4 ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
        color: 'var(--text-primary)',
      }}
    >
      {/* Header + Latency & Throughput Stats */}
      <div className="mb-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <span className="text-base" aria-hidden="true">
            🌊
          </span>
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            {title}
          </h3>
          <span
            className="rounded-full px-2 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {filteredSpans.length} / {spans.length} spans
          </span>
        </div>

        {/* Latency & Token KPIs */}
        <div
          data-testid="waterfall-latency-stats"
          className="flex flex-wrap items-center gap-2 font-mono text-xs"
        >
          <span
            className="rounded-md px-2 py-1"
            style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            title="Median span execution latency"
          >
            <span style={{ color: 'var(--text-secondary)' }}>p50 </span>
            <strong style={{ color: 'var(--accent-primary)' }}>
              {formatSpanDuration(filteredSummary.p50DurationMs)}
            </strong>
          </span>

          <span
            className="rounded-md px-2 py-1"
            style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            title="95th percentile span execution latency"
          >
            <span style={{ color: 'var(--text-secondary)' }}>p95 </span>
            <strong style={{ color: 'var(--accent-warning)' }}>
              {formatSpanDuration(filteredSummary.p95DurationMs)}
            </strong>
          </span>

          <span
            className="rounded-md px-2 py-1"
            style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            title="Tokens consumed across displayed spans"
          >
            <span style={{ color: 'var(--text-secondary)' }}>Tokens </span>
            <strong style={{ color: 'var(--accent-success)' }}>
              +{formatTokens(filteredSummary.totalTokensDelta)}
            </strong>
          </span>

          {filteredSummary.errorSpans + filteredSummary.abortedSpans > 0 && (
            <span
              className="rounded-md px-2 py-1"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-danger) 16%, transparent)',
                color: 'var(--accent-danger)',
                border: '1px solid color-mix(in srgb, var(--accent-danger) 40%, transparent)',
              }}
            >
              {filteredSummary.errorSpans + filteredSummary.abortedSpans} failed
            </span>
          )}
        </div>
      </div>

      {/* Stuck-Loop Anomaly Callout Banner */}
      {visibleAnomalies.length > 0 && (
        <div
          data-testid="waterfall-anomaly-banner"
          role="alert"
          className="mb-3 space-y-2 rounded-xl p-3"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--accent-danger) 12%, var(--bg-secondary))',
            border: '1px solid var(--accent-danger)',
          }}
        >
          {visibleAnomalies.map((anomaly) => (
            <div
              key={anomaly.id}
              className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase"
                    style={{
                      backgroundColor: 'var(--accent-danger)',
                      color: '#ffffff',
                    }}
                  >
                    {anomaly.severity}
                  </span>
                  <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-danger)' }}>
                    ⚠️ {PATTERN_LABELS[anomaly.pattern]}
                  </span>
                  <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    — {anomaly.summary}
                  </span>
                  {anomaly.target && (
                    <code
                      className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        color: 'var(--accent-primary)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {anomaly.target}
                    </code>
                  )}
                </div>
                <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {anomaly.suggestion}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setAgentFilter(anomaly.agentId);
                    const lastSpanId = anomaly.spanIds[anomaly.spanIds.length - 1];
                    const targetSpan = spans.find((s) => s.spanId === lastSpanId);
                    if (targetSpan) {
                      setSelectedSpanId(targetSpan.spanId);
                      onSelectSpan?.(targetSpan);
                    }
                  }}
                  className="rounded-lg px-2.5 py-1 font-mono text-xs transition-colors hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--accent-primary)',
                    border: '1px solid var(--accent-primary)',
                  }}
                >
                  Inspect Loop
                </button>
                <button
                  type="button"
                  aria-label={`Dismiss anomaly for ${anomaly.agentName}`}
                  onClick={() => handleDismissAnomaly(anomaly.id)}
                  className="rounded-lg px-2 py-1 font-mono text-xs transition-colors hover:bg-white/10"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filter Pills Bar */}
      <div className="mb-3 space-y-2 rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
        {/* Agent Filter Row */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by agent">
          <span className="mr-1 font-mono text-[10px] uppercase" style={{ color: 'var(--text-secondary)' }}>
            Agents:
          </span>
          <button
            type="button"
            aria-pressed={agentFilter === 'all'}
            onClick={() => setAgentFilter('all')}
            className="rounded-full px-2.5 py-0.5 font-mono text-xs transition-colors"
            style={
              agentFilter === 'all'
                ? {
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--bg-primary)',
                    fontWeight: 600,
                  }
                : {
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                  }
            }
          >
            All ({overallSummary.byAgent.length})
          </button>

          {overallSummary.byAgent.map((ag) => {
            const active = agentFilter === ag.agentId;
            return (
              <button
                key={ag.agentId}
                type="button"
                aria-pressed={active}
                onClick={() => setAgentFilter(active ? 'all' : ag.agentId)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-xs transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--accent-primary)',
                        color: 'var(--bg-primary)',
                        fontWeight: 600,
                      }
                    : {
                        backgroundColor: 'var(--bg-primary)',
                        color: 'var(--text-primary)',
                        border: '1px solid var(--border)',
                      }
                }
              >
                {ag.agentEmoji && <span>{ag.agentEmoji}</span>}
                <span>{ag.agentName}</span>
                {ag.isSubagent && (
                  <span className="text-[9px] opacity-80">[SUB]</span>
                )}
                <span className="text-[10px] opacity-75">({ag.spanCount})</span>
              </button>
            );
          })}
        </div>

        {/* Category & Status Filter Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by category">
            <span className="mr-1 font-mono text-[10px] uppercase" style={{ color: 'var(--text-secondary)' }}>
              Category:
            </span>
            {CATEGORY_OPTIONS.map((opt) => {
              const active = categoryFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategoryFilter(opt.value)}
                  className="rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'color-mix(in srgb, var(--accent-primary) 22%, transparent)',
                          color: 'var(--accent-primary)',
                          border: '1px solid var(--accent-primary)',
                        }
                      : {
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-secondary)',
                          border: '1px solid var(--border)',
                        }
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by status">
            <span className="mr-1 font-mono text-[10px] uppercase" style={{ color: 'var(--text-secondary)' }}>
              Status:
            </span>
            {STATUS_OPTIONS.map((opt) => {
              const active = statusFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(opt.value)}
                  className="rounded-md px-2 py-0.5 font-mono text-[11px] transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'color-mix(in srgb, var(--accent-primary) 22%, transparent)',
                          color: 'var(--accent-primary)',
                          border: '1px solid var(--accent-primary)',
                        }
                      : {
                          backgroundColor: 'var(--bg-primary)',
                          color: 'var(--text-secondary)',
                          border: '1px solid var(--border)',
                        }
                  }
                >
                  {opt.label}
                </button>
              );
            })}

            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="ml-1 rounded-md px-2 py-0.5 font-mono text-[11px] underline"
                style={{ color: 'var(--accent-warning)' }}
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Waterfall Gantt Rows or Empty State */}
      {filteredSpans.length === 0 ? (
        <div
          data-testid="waterfall-empty-state"
          className="rounded-xl border border-dashed py-8 text-center"
          style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
        >
          <p className="text-sm">
            {spans.length === 0
              ? 'No execution spans recorded yet.'
              : 'No spans match the current filter selection.'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-2 rounded-lg px-3 py-1 font-mono text-xs"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--accent-primary)',
                border: '1px solid var(--accent-primary)',
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            {/* Time Ruler */}
            <div
              className="mb-1.5 grid grid-cols-[230px_1fr] items-center gap-3 border-b pb-1.5 font-mono text-[10px]"
              style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              <div>AGENT · ACTIVITY</div>
              <div className="relative flex justify-between">
                {rulerTicks.map((ratio) => (
                  <span key={ratio}>
                    +{formatSpanDuration(Math.round(filteredSummary.windowDurationMs * ratio))}
                  </span>
                ))}
              </div>
            </div>

            {/* Span Rows */}
            <div className="space-y-1" role="listbox" aria-label="Execution spans">
              {filteredSpans.map((span) => {
                const meta = GRANULAR_ACTIVITY_META[span.kind];
                const barColor = getSpanBarColor(span);
                const isSelected = selectedSpanId === span.spanId;
                const isAnomalySpan = anomalySpanSet.has(span.spanId);

                const effectiveEnd =
                  span.endedAt !== null
                    ? span.endedAt
                    : Math.max(
                        span.startedAt + span.durationMs,
                        effectiveNow ?? filteredSummary.windowEnd,
                      );
                const effectiveDuration = Math.max(0, effectiveEnd - span.startedAt);
                const rawLeftPct =
                  ((span.startedAt - filteredSummary.windowStart) /
                    filteredSummary.windowDurationMs) *
                  100;
                const leftPct = Math.max(0, Math.min(98, rawLeftPct));
                const rawWidthPct =
                  (effectiveDuration / filteredSummary.windowDurationMs) * 100;
                const widthPct = Math.max(1.8, Math.min(100 - leftPct, rawWidthPct));

                return (
                  <div
                    key={span.spanId}
                    role="option"
                    tabIndex={0}
                    aria-selected={isSelected}
                    data-testid={`waterfall-span-row-${span.spanId}`}
                    onClick={() => handleSelectSpan(span)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectSpan(span);
                      }
                    }}
                    className="grid cursor-pointer grid-cols-[230px_1fr] items-center gap-3 rounded-lg px-2 py-1.5 transition-colors"
                    style={{
                      backgroundColor: isSelected
                        ? 'color-mix(in srgb, var(--accent-primary) 14%, var(--bg-secondary))'
                        : 'var(--bg-secondary)',
                      border: isSelected
                        ? '1px solid var(--accent-primary)'
                        : isAnomalySpan
                          ? '1px solid color-mix(in srgb, var(--accent-danger) 50%, transparent)'
                          : '1px solid transparent',
                    }}
                  >
                    {/* Left Column: Hierarchy + Agent + Headline */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-xs">
                        {span.isSubagent && (
                          <span
                            className="shrink-0 font-mono text-[10px]"
                            style={{ color: 'var(--text-secondary)' }}
                            title={`Subagent of ${span.parentAgentId ?? 'parent'}`}
                          >
                            ↳
                          </span>
                        )}
                        {span.agentEmoji && <span className="shrink-0">{span.agentEmoji}</span>}
                        <span
                          className="shrink-0 font-semibold"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {span.agentName}
                        </span>
                        <span className="shrink-0" aria-hidden="true">
                          {meta.icon}
                        </span>
                        {span.mcpServer && (
                          <span
                            className="shrink-0 rounded px-1 font-mono text-[9px]"
                            style={{
                              backgroundColor:
                                'color-mix(in srgb, var(--accent-info) 20%, transparent)',
                              color: 'var(--accent-info)',
                            }}
                          >
                            {span.mcpServer}
                          </span>
                        )}
                      </div>
                      <div
                        className="truncate font-mono text-[11px]"
                        style={{ color: 'var(--text-secondary)' }}
                        title={span.headline}
                      >
                        {span.headline}
                      </div>
                    </div>

                    {/* Right Column: Scaled Timeline Bar */}
                    <div
                      className="relative h-6 rounded-md"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div
                        data-testid={`waterfall-bar-${span.spanId}`}
                        className={`absolute top-1 bottom-1 rounded transition-all ${
                          span.status === 'running' ? 'animate-pulse' : ''
                        }`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: barColor,
                          opacity: span.status === 'running' ? 0.95 : 0.82,
                        }}
                      />
                      <span
                        className="pointer-events-none absolute inset-y-0 right-2 flex items-center font-mono text-[10px] tabular-nums"
                        style={{
                          color:
                            span.status === 'error' || span.status === 'aborted'
                              ? 'var(--accent-danger)'
                              : 'var(--text-secondary)',
                        }}
                      >
                        {span.status === 'running' ? '● ' : ''}
                        {formatSpanDuration(effectiveDuration)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Click-to-Inspect Span Detail Drawer */}
      {selectedSpan && (
        <aside
          aria-label="Selected span details"
          data-testid="waterfall-span-drawer"
          className="mt-4 rounded-xl border p-4"
          style={{
            backgroundColor: 'var(--bg-primary)',
            borderColor: 'var(--accent-primary)',
          }}
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold uppercase" style={{ color: 'var(--accent-primary)' }}>
                Span Inspector
              </span>
              <code
                className="rounded px-1.5 py-0.5 font-mono text-[11px]"
                style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}
              >
                {selectedSpan.spanId}
              </code>
            </div>

            <button
              type="button"
              aria-label="Close span details"
              onClick={handleCloseDrawer}
              className="rounded-lg px-2 py-1 font-mono text-xs hover:bg-white/10"
              style={{ color: 'var(--text-secondary)' }}
            >
              ✕ Close
            </button>
          </div>

          <LiveIntentBadge
            mode="expanded"
            intent={spanToExecutionIntent(selectedSpan)}
            startedAt={selectedSpan.startedAt}
            now={selectedSpan.endedAt ?? effectiveNow}
            loopAnomaly={selectedSpanAnomaly}
            className="mb-3"
          />

          <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            >
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                AGENT
              </div>
              <div className="mt-0.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                {selectedSpan.agentEmoji ? `${selectedSpan.agentEmoji} ` : ''}
                {selectedSpan.agentName}
              </div>
              {selectedSpan.parentAgentId && (
                <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  parent: {selectedSpan.parentAgentId}
                </div>
              )}
            </div>

            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            >
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                STATUS & TOOL
              </div>
              <div className="mt-0.5 font-semibold uppercase" style={{ color: 'var(--text-primary)' }}>
                {selectedSpan.status}
                {selectedSpan.toolName ? ` · ${selectedSpan.toolName}` : ''}
              </div>
              {selectedSpan.runId && (
                <div className="truncate text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                  run: {selectedSpan.runId}
                </div>
              )}
            </div>

            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            >
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                TIMING
              </div>
              <div className="mt-0.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                {formatSpanDuration(
                  selectedSpan.endedAt !== null
                    ? selectedSpan.endedAt - selectedSpan.startedAt
                    : Math.max(
                        selectedSpan.durationMs,
                        (effectiveNow ?? selectedSpan.startedAt) - selectedSpan.startedAt,
                      ),
                )}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                {formatClockTimestamp(selectedSpan.startedAt)}
              </div>
            </div>

            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
            >
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                TOKENS DELTA
              </div>
              <div className="mt-0.5 font-semibold" style={{ color: 'var(--accent-success)' }}>
                +{formatTokens(selectedSpan.tokensDelta)}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                {selectedSpan.tokensDelta.toLocaleString()} tok
              </div>
            </div>
          </div>

          {selectedSpan.errorMessage && (
            <div
              data-testid="waterfall-drawer-error"
              className="mt-3 rounded-lg p-2.5 font-mono text-xs"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-danger) 14%, transparent)',
                border: '1px solid color-mix(in srgb, var(--accent-danger) 45%, transparent)',
                color: 'var(--accent-danger)',
              }}
            >
              Error: {selectedSpan.errorMessage}
            </div>
          )}
        </aside>
      )}
    </section>
  );
}

export default ExecutionWaterfall;
