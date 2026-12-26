'use client';

import React, { useMemo, useState } from 'react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  analyzeDashboardUsage,
  formatCompactTokens,
  formatUsageReportCsv,
  formatUsageReportJson,
  formatUsd,
  summarizeFleetUsage,
  type AgentTelemetryInput,
  type CacheEstimationMode,
  type CustomPricingMap,
  type FleetUsageSummary,
} from '@/lib/usage-economics';
import { ContextWindowRadar } from './ContextWindowRadar';
import { SubtreeCostLedger } from './SubtreeCostLedger';

export interface UsageEconomicsDashboardProps {
  /** Precomputed summary (when omitted, computed automatically from `telemetryInputs` or `agents` + `agentStates`) */
  summary?: FleetUsageSummary;
  /** Raw telemetry inputs (optional alternative to `agents` + `agentStates`) */
  telemetryInputs?: AgentTelemetryInput[];
  /** Standard dashboard agent configs */
  agents?: AgentConfig[];
  /** Standard dashboard agent states */
  agentStates?: Record<string, AgentDashboardState>;
  /** Optional live activity feed for task completion correlation */
  activityFeed?: ActivityEvent[];
  /** Initial soft session/daily budget threshold in USD (default $10) */
  initialBudgetUsd?: number;
  /** Callback when user adjusts the soft budget slider */
  onBudgetChange?: (budgetUsd: number) => void;
  /** Optional custom model pricing overrides */
  customPricing?: CustomPricingMap;
  /** Initial cache estimation mode when gateway omits cache counters (default 'unreported') */
  defaultCacheEstimationMode?: CacheEstimationMode;
  /** Render ContextWindowRadar and SubtreeCostLedger directly inside the dashboard */
  showEmbeddedPanels?: boolean;
  /** Optional callback invoked when exporting CSV or JSON telemetry */
  onExport?: (format: 'csv' | 'json', payload: string) => void;
  /** Optional callback forwarded to ContextWindowRadar for resetting saturated sessions */
  onCompactAgent?: (agentId: string) => void;
  /** Optional CSS className */
  className?: string;
}

const BUDGET_PRESETS = [2, 5, 10, 25, 50, 100];

function triggerClientDownload(filename: string, content: string, mimeType: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return;
  if (typeof URL.createObjectURL !== 'function') return;
  try {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch {
    // Safely ignore environments without Blob download support
  }
}

export function UsageEconomicsDashboard({
  summary: externalSummary,
  telemetryInputs,
  agents = [],
  agentStates = {},
  activityFeed,
  initialBudgetUsd = 10,
  onBudgetChange,
  customPricing,
  defaultCacheEstimationMode = 'unreported',
  showEmbeddedPanels = false,
  onExport,
  onCompactAgent,
  className = '',
}: UsageEconomicsDashboardProps) {
  const [softBudgetUsd, setSoftBudgetUsd] = useState<number>(
    Math.max(1, initialBudgetUsd),
  );
  const [cacheMode, setCacheMode] = useState<CacheEstimationMode>(
    defaultCacheEstimationMode,
  );
  const [chartMode, setChartMode] = useState<'tokens' | 'cost'>('tokens');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [lastExportFormat, setLastExportFormat] = useState<'csv' | 'json' | null>(null);

  const computedSummary = useMemo<FleetUsageSummary>(() => {
    if (externalSummary) {
      // Re-evaluate budget gauge dynamically when the user moves the soft budget slider
      const currentSpendUsd = externalSummary.totalActualCostUsd;
      const usdPerHour = externalSummary.burnRate.usdPerHour;
      const projectedDailySpendUsd = Math.max(currentSpendUsd, usdPerHour * 24);
      const utilizationPct = (currentSpendUsd / softBudgetUsd) * 100;
      const remainingBudgetUsd = Math.max(0, softBudgetUsd - currentSpendUsd);
      const hoursUntilBudgetExhausted =
        currentSpendUsd >= softBudgetUsd
          ? 0
          : usdPerHour > 0
            ? remainingBudgetUsd / usdPerHour
            : null;
      const alertLevel =
        utilizationPct >= 100
          ? ('exceeded' as const)
          : utilizationPct >= 75
            ? ('approaching' as const)
            : ('ok' as const);

      return {
        ...externalSummary,
        burnRate: {
          ...externalSummary.burnRate,
          budget: {
            softBudgetUsd,
            currentSpendUsd,
            projectedDailySpendUsd,
            utilizationPct,
            remainingBudgetUsd,
            hoursUntilBudgetExhausted,
            alertLevel,
          },
        },
      };
    }

    if (telemetryInputs) {
      return summarizeFleetUsage(telemetryInputs, {
        customPricing,
        cacheEstimationMode: cacheMode,
        softBudgetUsd,
        activityFeed,
      });
    }

    return analyzeDashboardUsage(agents, agentStates, {
      customPricing,
      cacheEstimationMode: cacheMode,
      softBudgetUsd,
      activityFeed,
    });
  }, [
    externalSummary,
    telemetryInputs,
    agents,
    agentStates,
    activityFeed,
    customPricing,
    cacheMode,
    softBudgetUsd,
  ]);

  const handleBudgetUpdate = (nextUsd: number) => {
    const clamped = Math.max(1, nextUsd);
    setSoftBudgetUsd(clamped);
    onBudgetChange?.(clamped);
  };

  const handleExport = (format: 'csv' | 'json') => {
    const content =
      format === 'csv'
        ? formatUsageReportCsv(computedSummary)
        : formatUsageReportJson(computedSummary);
    const stamp = new Date(computedSummary.generatedAt).toISOString().slice(0, 10);
    triggerClientDownload(
      `agent-monitor-usage-${stamp}.${format}`,
      content,
      format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
    );
    onExport?.(format, content);
    setLastExportFormat(format);
  };

  const { burnRate } = computedSummary;
  const { budget } = burnRate;

  const budgetColor =
    budget.alertLevel === 'exceeded'
      ? 'var(--accent-danger)'
      : budget.alertLevel === 'approaching'
        ? 'var(--accent-warning)'
        : 'var(--accent-success)';

  // SVG Time-Series Geometry
  const svgWidth = 600;
  const svgHeight = 180;
  const padLeft = 44;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 28;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;

  const points = computedSummary.timeSeries;
  const maxY = useMemo(() => {
    if (points.length === 0) return 1;
    if (chartMode === 'cost') {
      return Math.max(...points.map((p) => p.cumulativeCostUsd), 0.0001);
    }
    return Math.max(...points.map((p) => p.totalTokens), 1);
  }, [points, chartMode]);

  const activePoint =
    hoveredIdx !== null && points[hoveredIdx]
      ? points[hoveredIdx]
      : points.length > 0
        ? points[points.length - 1]
        : null;

  const subagentTokenSharePct =
    computedSummary.totalTokens > 0
      ? (computedSummary.subtree.delegatedSubagentTokens / computedSummary.totalTokens) * 100
      : 0;

  return (
    <div
      aria-label="Usage Economics Dashboard"
      className={`space-y-4 ${className}`}
    >
      {/* Main FinOps Card */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-5">
        {/* Top Bar: Title, Cache Mode Toggle & Export Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              <span>💰 Multi-Agent Usage & FinOps Telemetry</span>
              {computedSummary.localAgentCount > 0 && (
                <span
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full border"
                  style={{
                    color: 'var(--accent-success)',
                    borderColor: 'rgba(102, 187, 106, 0.4)',
                    backgroundColor: 'rgba(102, 187, 106, 0.12)',
                  }}
                >
                  {computedSummary.localAgentCount} Local $0
                </span>
              )}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Real-time token velocity, prompt cache savings, model pricing mix & swarm spend attribution
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!externalSummary && (
              <button
                type="button"
                onClick={() =>
                  setCacheMode((prev) =>
                    prev === 'unreported' ? 'heuristic' : 'unreported',
                  )
                }
                className="px-2.5 py-1.5 rounded-lg border text-[11px] font-mono transition-colors"
                style={
                  cacheMode === 'heuristic'
                    ? {
                        borderColor: 'var(--accent-info)',
                        color: 'var(--accent-info)',
                        backgroundColor: 'rgba(171, 71, 188, 0.14)',
                      }
                    : {
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                        backgroundColor: 'var(--bg-secondary)',
                      }
                }
              >
                {cacheMode === 'heuristic'
                  ? '⚡ Heuristic Cache: ON'
                  : 'Cache Mode: Strict'}
              </button>
            )}

            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-card-hover)] text-xs font-mono text-[var(--text-primary)] transition-colors"
            >
              ⬇ Export CSV
            </button>
            <button
              type="button"
              onClick={() => handleExport('json')}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-card-hover)] text-xs font-mono text-[var(--text-primary)] transition-colors"
            >
              ⬇ Export JSON
            </button>
            {lastExportFormat && (
              <span
                role="status"
                className="text-[11px] font-mono text-[var(--accent-success)]"
              >
                Exported {lastExportFormat.toUpperCase()}
              </span>
            )}
          </div>
        </div>

        {/* 1. Top KPI Ribbon */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* KPI 1: Total Tokens */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Total Fleet Tokens</span>
              <span className="font-mono text-[10px]">
                {computedSummary.coordinatorCount} main · {computedSummary.subagentCount} sub
              </span>
            </div>
            <div
              data-testid="kpi-total-tokens"
              className="text-2xl font-bold font-mono text-[var(--accent-primary)] mt-1"
            >
              {formatCompactTokens(computedSummary.totalTokens)}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-[var(--text-secondary)]">
              <span>
                {formatCompactTokens(computedSummary.totalInputTokens)} in /{' '}
                {formatCompactTokens(computedSummary.totalOutputTokens)} out
              </span>
              <span>{subagentTokenSharePct.toFixed(0)}% subagent</span>
            </div>
          </div>

          {/* KPI 2: Est. Spend & Burn Rate */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Est. Spend & Burn</span>
              <span className="font-mono text-[10px] text-[var(--accent-warning)]">
                {formatUsd(burnRate.usdPerHour)}/hr
              </span>
            </div>
            <div
              data-testid="kpi-total-spend"
              className="text-2xl font-bold font-mono text-[var(--accent-warning)] mt-1"
            >
              {formatUsd(computedSummary.totalActualCostUsd)}
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-[var(--text-secondary)]">
              <span>{formatCompactTokens(burnRate.tokensPerMinute)} tok/min</span>
              <span>24h proj: {formatUsd(burnRate.projectedDailyUsd)}</span>
            </div>
          </div>

          {/* KPI 3: Prompt Cache Savings */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Prompt Cache Savings</span>
              <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border border-[var(--border)]">
                {computedSummary.cacheDataSource}
              </span>
            </div>
            <div
              data-testid="kpi-cache-savings"
              className="text-2xl font-bold font-mono mt-1"
              style={{
                color:
                  computedSummary.totalNetCacheSavingsUsd > 0
                    ? 'var(--accent-success)'
                    : 'var(--text-primary)',
              }}
            >
              {computedSummary.cacheDataSource === 'unreported'
                ? 'Unreported'
                : `${formatUsd(computedSummary.totalNetCacheSavingsUsd)} (${computedSummary.fleetCacheSavingsPct.toFixed(1)}%)`}
            </div>
            <div className="mt-1.5 text-[11px] font-mono text-[var(--text-secondary)] truncate">
              {computedSummary.cacheDataSource === 'unreported' ? (
                computedSummary.potentialCacheSavingsUsd > 0 ? (
                  <span>
                    Up to{' '}
                    <strong className="text-[var(--accent-success)]">
                      {formatUsd(computedSummary.potentialCacheSavingsUsd)}
                    </strong>{' '}
                    savable w/ prefix cache
                  </span>
                ) : (
                  <span>Gateway reported input/output only</span>
                )
              ) : (
                <span>
                  {computedSummary.fleetCacheHitRatioPct.toFixed(1)}% hit · vs{' '}
                  {formatUsd(computedSummary.totalUncachedCostUsd)} uncached
                </span>
              )}
            </div>
          </div>

          {/* KPI 4: Fleet Efficiency */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>Fleet Efficiency</span>
              <span className="font-mono text-[10px]">
                Out/In: {burnRate.outputToInputRatio.toFixed(2)}x
              </span>
            </div>
            <div
              data-testid="kpi-efficiency-score"
              className="text-2xl font-bold font-mono mt-1"
              style={{
                color:
                  burnRate.efficiencyScore >= 80
                    ? 'var(--accent-success)'
                    : burnRate.efficiencyScore >= 60
                      ? 'var(--accent-warning)'
                      : 'var(--accent-danger)',
              }}
            >
              {burnRate.efficiencyScore}/100
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] font-mono text-[var(--text-secondary)]">
              <span>
                {burnRate.tokensPerCompletedTask !== null
                  ? `${formatCompactTokens(burnRate.tokensPerCompletedTask)} tok/task`
                  : `${burnRate.completedTasks} tasks done`}
              </span>
              <span>
                {burnRate.wasteDiagnostics.length} alert
                {burnRate.wasteDiagnostics.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Soft Budget Slider & Runway Gauge */}
        <div
          className="rounded-xl border p-3.5"
          style={{
            borderColor:
              budget.alertLevel === 'ok' ? 'var(--border)' : budgetColor,
            backgroundColor: 'var(--bg-secondary)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                🎯 Soft Session Budget:
              </span>
              <span className="text-sm font-bold font-mono text-[var(--accent-primary)]">
                {formatUsd(budget.softBudgetUsd)}
              </span>
              <span
                data-testid="budget-alert-badge"
                className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border"
                style={{
                  color: budgetColor,
                  borderColor: budgetColor,
                }}
              >
                {budget.alertLevel === 'exceeded'
                  ? 'BUDGET EXCEEDED'
                  : budget.alertLevel === 'approaching'
                    ? 'APPROACHING CAP'
                    : 'WITHIN BUDGET'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {BUDGET_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleBudgetUpdate(preset)}
                  className="px-2 py-0.5 rounded border font-mono text-[10px] transition-colors"
                  style={
                    softBudgetUsd === preset
                      ? {
                          borderColor: 'var(--accent-primary)',
                          color: 'var(--accent-primary)',
                          backgroundColor: 'rgba(79, 195, 247, 0.12)',
                        }
                      : {
                          borderColor: 'var(--border)',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  ${preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <input
              type="range"
              aria-label="Soft budget threshold in USD"
              min={1}
              max={100}
              step={1}
              value={Math.min(100, Math.round(softBudgetUsd))}
              onChange={(e) => handleBudgetUpdate(Number(e.target.value))}
              className="w-36 sm:w-48 accent-[var(--accent-primary)] cursor-pointer"
            />
            <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-[var(--bg-primary)] border border-[var(--border)]">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.max(0, budget.utilizationPct))}%`,
                  backgroundColor: budgetColor,
                }}
              />
            </div>
            <span
              className="text-xs font-mono font-semibold min-w-[52px] text-right"
              style={{ color: budgetColor }}
            >
              {budget.utilizationPct.toFixed(1)}%
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
            <span>
              Remaining:{' '}
              <strong className="text-[var(--text-primary)]">
                {formatUsd(budget.remainingBudgetUsd)}
              </strong>
            </span>
            <span>
              Runway:{' '}
              <strong style={{ color: budgetColor }}>
                {budget.hoursUntilBudgetExhausted === null
                  ? '∞ ($0/hr burn)'
                  : budget.hoursUntilBudgetExhausted === 0
                    ? '0.0h (Cap reached)'
                    : `~${budget.hoursUntilBudgetExhausted.toFixed(1)}h at current burn`}
              </strong>
            </span>
          </div>
        </div>

        {/* 3. Main 2-Column Grid: Interactive SVG Time-Series + Model Mix */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Interactive SVG Time-Series Chart */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                  📈 Token & Spend Velocity
                </h3>
                {activePoint && (
                  <p className="text-[11px] font-mono text-[var(--text-secondary)] mt-0.5">
                    {activePoint.label} · {formatCompactTokens(activePoint.inputTokens)} in /{' '}
                    {formatCompactTokens(activePoint.outputTokens)} out · Cumul:{' '}
                    <strong className="text-[var(--accent-warning)]">
                      {formatUsd(activePoint.cumulativeCostUsd)}
                    </strong>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1">
                {(['tokens', 'cost'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setChartMode(m)}
                    className="px-2 py-0.5 rounded border font-mono text-[10px]"
                    style={
                      chartMode === m
                        ? {
                            borderColor: 'var(--accent-primary)',
                            color: 'var(--accent-primary)',
                            backgroundColor: 'rgba(79, 195, 247, 0.12)',
                          }
                        : {
                            borderColor: 'var(--border)',
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {m === 'tokens' ? 'Tokens' : 'Cumul $'}
                  </button>
                ))}
              </div>
            </div>

            {points.length === 0 ? (
              <div className="h-40 flex items-center justify-center text-xs text-[var(--text-secondary)]">
                Waiting for token activity snapshots...
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                role="img"
                aria-label="Token and cost velocity time-series chart"
                className="w-full h-44 overflow-visible"
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {/* Horizontal gridlines */}
                {[0, 0.5, 1].map((ratio) => {
                  const y = padTop + plotH * (1 - ratio);
                  const val = maxY * ratio;
                  return (
                    <g key={ratio}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={svgWidth - padRight}
                        y2={y}
                        stroke="rgba(255,255,255,0.08)"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={padLeft - 6}
                        y={y + 3}
                        textAnchor="end"
                        fill="var(--text-secondary)"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {chartMode === 'cost'
                          ? formatUsd(val)
                          : formatCompactTokens(val)}
                      </text>
                    </g>
                  );
                })}

                {chartMode === 'tokens' ? (
                  /* Stacked Input + Output Bars */
                  points.map((pt, idx) => {
                    const slotW = plotW / Math.max(points.length, 1);
                    const barW = Math.max(4, Math.min(26, slotW * 0.68));
                    const x = padLeft + idx * slotW + (slotW - barW) / 2;
                    const inH = (pt.inputTokens / maxY) * plotH;
                    const outH = (pt.outputTokens / maxY) * plotH;
                    const yIn = padTop + plotH - inH;
                    const yOut = yIn - outH;
                    const isHovered = hoveredIdx === idx;

                    return (
                      <g
                        key={pt.timestamp}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={padLeft + idx * slotW}
                          y={padTop}
                          width={slotW}
                          height={plotH}
                          fill={isHovered ? 'rgba(255,255,255,0.04)' : 'transparent'}
                        />
                        <rect
                          x={x}
                          y={yIn}
                          width={barW}
                          height={Math.max(1, inH)}
                          rx={1.5}
                          fill="var(--accent-primary)"
                          opacity={isHovered ? 1 : 0.82}
                        />
                        {pt.outputTokens > 0 && (
                          <rect
                            x={x}
                            y={yOut}
                            width={barW}
                            height={Math.max(1, outH)}
                            rx={1.5}
                            fill="var(--accent-info)"
                            opacity={isHovered ? 1 : 0.9}
                          />
                        )}
                      </g>
                    );
                  })
                ) : (
                  /* Cumulative Spend Polyline */
                  <>
                    {points.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="var(--accent-warning)"
                        strokeWidth={2.2}
                        points={points
                          .map((pt, idx) => {
                            const x =
                              padLeft +
                              (idx / Math.max(1, points.length - 1)) * plotW;
                            const y =
                              padTop +
                              plotH -
                              (pt.cumulativeCostUsd / maxY) * plotH;
                            return `${x},${y}`;
                          })
                          .join(' ')}
                      />
                    )}
                    {points.map((pt, idx) => {
                      const x =
                        points.length === 1
                          ? padLeft + plotW / 2
                          : padLeft + (idx / (points.length - 1)) * plotW;
                      const y =
                        padTop + plotH - (pt.cumulativeCostUsd / maxY) * plotH;
                      return (
                        <circle
                          key={pt.timestamp}
                          cx={x}
                          cy={y}
                          r={hoveredIdx === idx ? 5 : 3}
                          fill="var(--accent-warning)"
                          onMouseEnter={() => setHoveredIdx(idx)}
                          className="cursor-pointer"
                        />
                      );
                    })}
                  </>
                )}

                {/* X-axis Start / End Labels */}
                <text
                  x={padLeft}
                  y={svgHeight - 6}
                  fill="var(--text-secondary)"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {points[0]?.label}
                </text>
                {points.length > 1 && (
                  <text
                    x={svgWidth - padRight}
                    y={svgHeight - 6}
                    textAnchor="end"
                    fill="var(--text-secondary)"
                    fontSize="9"
                    fontFamily="monospace"
                  >
                    {points[points.length - 1]?.label}
                  </text>
                )}
              </svg>
            )}
          </div>

          {/* Model Mix Cost & Token Comparison Bars */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] p-3.5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                🧩 Model Mix: Token vs Spend Share
              </h3>
              <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                {computedSummary.modelMix.length} model
                {computedSummary.modelMix.length === 1 ? '' : 's'}
              </span>
            </div>

            {computedSummary.modelMix.length === 0 ? (
              <div className="h-40 flex items-center justify-center text-xs text-[var(--text-secondary)]">
                No model usage data available.
              </div>
            ) : (
              <div className="space-y-3 max-h-48 overflow-y-auto pr-1">
                {computedSummary.modelMix.map((entry) => (
                  <div key={entry.modelId} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {entry.displayName}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                          ({entry.agentCount})
                        </span>
                        {entry.isLocalZeroCost && (
                          <span
                            className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border"
                            style={{
                              color: 'var(--accent-success)',
                              borderColor: 'rgba(102, 187, 106, 0.4)',
                            }}
                          >
                            LOCAL $0
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-right shrink-0">
                        <span className="text-[var(--text-secondary)] mr-2">
                          {formatCompactTokens(entry.totalTokens)}
                        </span>
                        <strong
                          style={{
                            color: entry.isLocalZeroCost
                              ? 'var(--accent-success)'
                              : 'var(--accent-warning)',
                          }}
                        >
                          {formatUsd(entry.costUsd)}
                        </strong>
                      </div>
                    </div>

                    {/* Dual Comparison Bars: Token % vs Spend % */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
                        <span className="w-10">Tok</span>
                        <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-[var(--bg-primary)]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, entry.tokenSharePct)}%`,
                              backgroundColor: 'var(--accent-primary)',
                            }}
                          />
                        </div>
                        <span className="w-10 text-right">
                          {entry.tokenSharePct.toFixed(0)}%
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
                        <span className="w-10">Spend</span>
                        <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-[var(--bg-primary)]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, entry.costSharePct)}%`,
                              backgroundColor: entry.isLocalZeroCost
                                ? 'var(--accent-success)'
                                : 'var(--accent-warning)',
                            }}
                          />
                        </div>
                        <span className="w-10 text-right">
                          {entry.costSharePct.toFixed(0)}%
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 4. Actionable FinOps & Context Waste Diagnostics */}
        {burnRate.wasteDiagnostics.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
              🔍 FinOps & Context Diagnostics
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {burnRate.wasteDiagnostics.map((diag) => {
                const diagColor =
                  diag.severity === 'critical'
                    ? 'var(--accent-danger)'
                    : diag.severity === 'warning'
                      ? 'var(--accent-warning)'
                      : 'var(--accent-info)';
                return (
                  <div
                    key={diag.id}
                    className="rounded-lg border px-3 py-2 text-xs bg-[var(--bg-secondary)]"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span style={{ color: diagColor }}>{diag.title}</span>
                      {typeof diag.estimatedSavingsUsd === 'number' &&
                        diag.estimatedSavingsUsd > 0 && (
                          <span className="font-mono text-[10px] text-[var(--accent-success)]">
                            Save ~{formatUsd(diag.estimatedSavingsUsd)}
                          </span>
                        )}
                    </div>
                    <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {diag.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Optional Embedded Panels for Single-Mount Integration */}
      {showEmbeddedPanels && (
        <>
          <ContextWindowRadar
            items={computedSummary.contextHealth}
            onCompactAgent={onCompactAgent}
          />
          <SubtreeCostLedger subtree={computedSummary.subtree} />
        </>
      )}
    </div>
  );
}

export default UsageEconomicsDashboard;
