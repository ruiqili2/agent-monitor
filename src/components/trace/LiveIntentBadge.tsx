// ============================================================================
// LiveIntentBadge — Semantic Agent Intent & Tool Telemetry Indicator
//
// Supports compact pill mode (for agent cards, list rows, canvas HUD) and
// expanded inspector mode (for detail drawers & trace popovers).
// ============================================================================

'use client';

import React, { useEffect, useState } from 'react';
import { BEHAVIOR_INFO } from '@/lib/state-mapper';
import {
  classifyExecutionIntent,
  formatSpanDuration,
  GRANULAR_ACTIVITY_META,
  type ExecutionIntent,
  type ExecutionIntentInput,
  type ExecutionPhase,
} from '@/lib/execution-taxonomy';
import type { LoopAnomaly } from '@/lib/trace-store';

export interface LiveIntentBadgeProps {
  /** Pre-computed semantic execution intent (provide either `intent` or `input`) */
  intent?: ExecutionIntent;
  /** Raw telemetry input to classify on the fly if `intent` is omitted */
  input?: ExecutionIntentInput;
  /** Render density: compact inline chip or expanded detail card */
  mode?: 'compact' | 'expanded';
  /** Span or activity start timestamp (ms) for live elapsed timer */
  startedAt?: number | null;
  /** Optional deterministic reference timestamp (ms) — defaults to live 1s clock */
  now?: number;
  /** Optional structured stuck-loop warning from TraceRecorder */
  loopAnomaly?: LoopAnomaly | null;
  /** Optional click handler to inspect trace waterfall */
  onClick?: () => void;
  className?: string;
}

const PHASE_LABELS: Record<ExecutionPhase, string> = {
  starting: 'STARTING',
  running: 'RUNNING',
  streaming: 'STREAMING',
  waiting: 'WAITING',
  completed: 'DONE',
  error: 'ALERT',
};

function isLiveTickingPhase(phase: ExecutionPhase, kind: ExecutionIntent['kind']): boolean {
  if (kind === 'idle') return false;
  return phase === 'starting' || phase === 'running' || phase === 'streaming' || phase === 'waiting';
}

function PhasePulseDot({
  phase,
  color,
  isIdle,
}: {
  phase: ExecutionPhase;
  color: string;
  isIdle: boolean;
}) {
  const isAnimated =
    !isIdle && (phase === 'running' || phase === 'streaming' || phase === 'starting');
  const isError = phase === 'error';

  return (
    <span
      data-testid="intent-phase-dot"
      data-phase={phase}
      className="relative inline-flex h-2 w-2 shrink-0 items-center justify-center"
      aria-hidden="true"
    >
      {isAnimated && (
        <span
          className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
          style={{ backgroundColor: color }}
        />
      )}
      <span
        className={`relative inline-flex h-2 w-2 rounded-full ${isError ? 'animate-pulse' : ''}`}
        style={{
          backgroundColor: isIdle ? 'var(--text-secondary)' : color,
          opacity: isIdle ? 0.65 : 1,
        }}
      />
    </span>
  );
}

export function LiveIntentBadge({
  intent: intentProp,
  input,
  mode = 'compact',
  startedAt = null,
  now: nowProp,
  loopAnomaly = null,
  onClick,
  className = '',
}: LiveIntentBadgeProps) {
  const resolvedIntent: ExecutionIntent =
    intentProp ??
    classifyExecutionIntent({
      ...input,
      hasLoopAnomaly: input?.hasLoopAnomaly ?? Boolean(loopAnomaly),
      loopCount: input?.loopCount ?? loopAnomaly?.occurrences,
    });

  const meta = GRANULAR_ACTIVITY_META[resolvedIntent.kind];
  const legacyInfo = BEHAVIOR_INFO[resolvedIntent.legacyBehavior];
  const hasLoopWarning = resolvedIntent.kind === 'loop_warning' || Boolean(loopAnomaly);
  const accentColor = hasLoopWarning ? 'var(--accent-danger)' : meta.neonColor;

  const shouldTick =
    typeof startedAt === 'number' &&
    nowProp === undefined &&
    isLiveTickingPhase(resolvedIntent.phase, resolvedIntent.kind);

  const [liveClock, setLiveClock] = useState<number | null>(() =>
    typeof nowProp === 'number' ? nowProp : null,
  );

  useEffect(() => {
    if (!shouldTick) return;
    const updateClock = () => setLiveClock(Date.now());
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, [shouldTick, startedAt]);

  const effectiveNow = nowProp ?? liveClock;
  const elapsedMs =
    typeof startedAt === 'number' && typeof effectiveNow === 'number'
      ? Math.max(0, effectiveNow - startedAt)
      : null;

  if (mode === 'compact') {
    const Wrapper = onClick ? 'button' : 'div';
    return (
      <Wrapper
        type={onClick ? 'button' : undefined}
        onClick={onClick}
        role={onClick ? undefined : 'status'}
        aria-label={`${meta.label}: ${resolvedIntent.headline}`}
        data-testid="live-intent-badge"
        data-kind={resolvedIntent.kind}
        data-mode="compact"
        className={`inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-colors ${
          onClick ? 'cursor-pointer hover:brightness-110' : ''
        } ${className}`}
        style={{
          backgroundColor: 'var(--bg-secondary)',
          border: `1px solid ${hasLoopWarning ? 'var(--accent-danger)' : `${meta.neonColor}40`}`,
          color: 'var(--text-primary)',
        }}
      >
        <PhasePulseDot
          phase={hasLoopWarning ? 'error' : resolvedIntent.phase}
          color={accentColor}
          isIdle={resolvedIntent.kind === 'idle'}
        />

        <span className="shrink-0 text-xs leading-none" aria-hidden="true">
          {hasLoopWarning ? '⚠️' : meta.icon}
        </span>

        <span className="truncate font-medium" title={resolvedIntent.headline}>
          {resolvedIntent.headline}
        </span>

        {resolvedIntent.mcpServer && (
          <span
            data-testid="intent-mcp-badge"
            className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--accent-info) 18%, transparent)',
              color: 'var(--accent-info)',
              border: '1px solid color-mix(in srgb, var(--accent-info) 38%, transparent)',
            }}
          >
            MCP:{resolvedIntent.mcpServer}
          </span>
        )}

        {resolvedIntent.target && (
          <code
            data-testid="intent-target-pill"
            className="max-w-[150px] shrink-0 truncate rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{
              backgroundColor: 'var(--bg-primary)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
            title={resolvedIntent.target}
          >
            {resolvedIntent.target}
          </code>
        )}

        {hasLoopWarning && (
          <span
            data-testid="intent-loop-warning"
            className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--accent-danger) 20%, transparent)',
              color: 'var(--accent-danger)',
              border: '1px solid color-mix(in srgb, var(--accent-danger) 45%, transparent)',
            }}
          >
            {loopAnomaly ? `LOOP ${loopAnomaly.occurrences}x` : 'LOOP'}
          </span>
        )}

        {elapsedMs !== null && (
          <span
            data-testid="intent-elapsed-timer"
            className="shrink-0 font-mono text-[10px] tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
          >
            {formatSpanDuration(elapsedMs)}
          </span>
        )}
      </Wrapper>
    );
  }

  // Expanded Mode
  return (
    <div
      role="status"
      aria-label={`${meta.label}: ${resolvedIntent.headline}`}
      data-testid="live-intent-badge"
      data-kind={resolvedIntent.kind}
      data-mode="expanded"
      onClick={onClick}
      className={`rounded-xl p-3 transition-all ${onClick ? 'cursor-pointer' : ''} ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: `1px solid ${hasLoopWarning ? 'var(--accent-danger)' : 'var(--border)'}`,
      }}
    >
      {/* Top Row: Category + Phase + Confidence + Elapsed */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PhasePulseDot
            phase={hasLoopWarning ? 'error' : resolvedIntent.phase}
            color={accentColor}
            isIdle={resolvedIntent.kind === 'idle'}
          />
          <span className="text-sm leading-none" aria-hidden="true">
            {meta.icon}
          </span>
          <span
            className="font-mono text-xs font-semibold uppercase tracking-wide"
            style={{ color: accentColor }}
          >
            {meta.label}
          </span>
          <span
            className="rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            {PHASE_LABELS[resolvedIntent.phase]}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className="rounded px-1.5 py-0.5 font-mono text-[10px]"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color:
                resolvedIntent.confidence === 'exact'
                  ? 'var(--accent-success)'
                  : 'var(--text-secondary)',
            }}
            title={`Intent classification confidence: ${resolvedIntent.confidence}`}
          >
            {resolvedIntent.confidence.toUpperCase()}
          </span>

          {elapsedMs !== null && (
            <span
              data-testid="intent-elapsed-timer"
              className="rounded px-1.5 py-0.5 font-mono text-xs tabular-nums"
              style={{
                backgroundColor: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border)',
              }}
            >
              ⏱ {formatSpanDuration(elapsedMs)}
            </span>
          )}
        </div>
      </div>

      {/* Headline */}
      <div
        className="mb-2 text-sm font-semibold leading-snug"
        style={{ color: 'var(--text-primary)' }}
      >
        {resolvedIntent.headline}
      </div>

      {/* Target, MCP & Legacy Behavior Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {resolvedIntent.target && (
          <code
            data-testid="intent-target-pill"
            className="rounded-md px-2 py-0.5 font-mono text-xs"
            style={{
              backgroundColor: 'var(--bg-primary)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {resolvedIntent.target}
          </code>
        )}

        {resolvedIntent.mcpServer && (
          <span
            data-testid="intent-mcp-badge"
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-xs"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--accent-info) 18%, transparent)',
              color: 'var(--accent-info)',
              border: '1px solid color-mix(in srgb, var(--accent-info) 40%, transparent)',
            }}
          >
            🔌 MCP · {resolvedIntent.mcpServer}
          </span>
        )}

        <span
          className="rounded-md px-2 py-0.5 font-mono text-[10px]"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border)',
          }}
          title="Backward-compatible office behavior state"
        >
          {legacyInfo.emoji} {legacyInfo.label}
        </span>
      </div>

      {/* Loop Warning Banner inside Expanded Badge */}
      {hasLoopWarning && (
        <div
          data-testid="intent-loop-warning"
          className="mt-2.5 rounded-lg p-2 text-xs"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--accent-danger) 14%, transparent)',
            border: '1px solid color-mix(in srgb, var(--accent-danger) 45%, transparent)',
            color: 'var(--text-primary)',
          }}
        >
          <div className="font-semibold" style={{ color: 'var(--accent-danger)' }}>
            ⚠️ {loopAnomaly ? loopAnomaly.summary : 'Repeated tool loop detected'}
          </div>
          {loopAnomaly?.suggestion && (
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              {loopAnomaly.suggestion}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default LiveIntentBadge;
