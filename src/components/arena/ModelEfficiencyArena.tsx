'use client';

import React, { useMemo, useState } from 'react';
import { formatTokens } from '@/lib/state-mapper';
import {
  buildModelArenaReport,
  enrichDemoArenaAgents,
  formatArenaCost,
  formatArenaDuration,
  simulateRoutingRecommendations,
  type ModelScorecard,
  type MultiAxisScores,
  type RecommendationPriority,
  type RolePerformanceSummary,
  type RoutingRecommendation,
} from '@/lib/model-arena';
import type {
  ActivityEvent,
  AgentConfig,
  AgentDashboardState,
} from '@/lib/types';

export interface ModelEfficiencyArenaProps {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  activityFeed?: ActivityEvent[];
  demoMode?: boolean;
  onApplyRecommendation?: (recommendation: RoutingRecommendation) => void;
  className?: string;
}

type RoleLens = 'all' | 'coordinator' | 'subagent';
type SortMetric = 'composite' | 'completionRate' | 'costPerTask' | 'throughput';
type AxisKey = keyof Omit<MultiAxisScores, 'composite'>;

const AXIS_DEFINITIONS: Array<{
  key: AxisKey;
  label: string;
  shortLabel: string;
  color: string;
}> = [
  {
    key: 'throughput',
    label: 'Throughput',
    shortLabel: 'THR',
    color: 'var(--accent-primary)',
  },
  {
    key: 'reliability',
    label: 'Reliability',
    shortLabel: 'REL',
    color: 'var(--accent-success)',
  },
  {
    key: 'tokenEfficiency',
    label: 'Token Efficiency',
    shortLabel: 'TOK',
    color: 'var(--accent-info)',
  },
  {
    key: 'costEfficiency',
    label: 'Cost Efficiency',
    shortLabel: 'CST',
    color: 'var(--accent-warning)',
  },
];

const TIER_STYLES: Record<
  ModelScorecard['tier'],
  { label: string; badgeClass: string }
> = {
  frontier: {
    label: 'FRONTIER',
    badgeClass:
      'border-[var(--accent-info)] text-[var(--accent-info)] bg-purple-500/10',
  },
  balanced: {
    label: 'BALANCED',
    badgeClass:
      'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-sky-500/10',
  },
  economy: {
    label: 'ECONOMY',
    badgeClass:
      'border-[var(--accent-success)] text-[var(--accent-success)] bg-emerald-500/10',
  },
};

const PRIORITY_STYLES: Record<
  RecommendationPriority,
  { label: string; badgeClass: string }
> = {
  high: {
    label: 'HIGH IMPACT',
    badgeClass:
      'border-[var(--accent-danger)] text-[var(--accent-danger)] bg-red-500/10',
  },
  medium: {
    label: 'MEDIUM',
    badgeClass:
      'border-[var(--accent-warning)] text-[var(--accent-warning)] bg-amber-500/10',
  },
  low: {
    label: 'OPTIMIZATION',
    badgeClass:
      'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-sky-500/10',
  },
};

const CATEGORY_LABELS: Record<RoutingRecommendation['category'], string> = {
  cost_optimization: 'Subagent Downshift',
  reliability_escalation: 'Reliability Escalation',
  bottleneck_relief: 'Bottleneck Sharding',
  token_hygiene: 'Conciseness Guard',
  role_alignment: 'Coordinator Alignment',
};

function getConcisenessLabel(ratio: number): { text: string; color: string } {
  if (ratio <= 0) return { text: 'no output', color: 'var(--text-secondary)' };
  if (ratio <= 0.45) return { text: 'concise', color: 'var(--accent-success)' };
  if (ratio <= 0.9) return { text: 'balanced', color: 'var(--accent-primary)' };
  return { text: 'verbose', color: 'var(--accent-warning)' };
}

function getScoreColor(score: number): string {
  if (score >= 75) return 'var(--accent-success)';
  if (score >= 50) return 'var(--accent-warning)';
  return 'var(--accent-danger)';
}

function RoleSummaryCard({
  title,
  subtitle,
  icon,
  summary,
  servingModels,
}: {
  title: string;
  subtitle: string;
  icon: string;
  summary: RolePerformanceSummary;
  servingModels: string[];
}) {
  const mixTotal =
    summary.workloadMix.light_lookup +
    summary.workloadMix.standard_execution +
    summary.workloadMix.complex_reasoning;

  const lookupPct =
    mixTotal > 0
      ? Math.round((summary.workloadMix.light_lookup / mixTotal) * 100)
      : 0;
  const standardPct =
    mixTotal > 0
      ? Math.round((summary.workloadMix.standard_execution / mixTotal) * 100)
      : 0;
  const complexPct = Math.max(0, 100 - lookupPct - standardPct);

  return (
    <div
      data-testid={`role-card-${summary.role}`}
      className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-4 flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg">{icon}</span>
            <h4 className="font-bold text-sm text-[var(--text-primary)]">
              {title}
            </h4>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            {subtitle}
          </p>
        </div>
        <span className="font-mono text-xs px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]">
          {summary.activeAgents}/{summary.agentCount} active
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-[var(--text-secondary)]">Completion</div>
          <div
            className="font-mono text-sm font-bold mt-0.5"
            style={{ color: 'var(--accent-success)' }}
          >
            {summary.completionRatePct.toFixed(1)}%
          </div>
          <div className="text-[10px] text-[var(--text-secondary)]">
            {summary.completedTasks} done / {summary.failedTasks} fail
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-[var(--text-secondary)]">Avg Duration</div>
          <div className="font-mono text-sm font-bold mt-0.5 text-[var(--text-primary)]">
            {formatArenaDuration(summary.avgTaskDurationSec)}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)]">
            {summary.activeConcurrencySharePct.toFixed(0)}% concurrency
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-[var(--text-secondary)]">Tokens / Task</div>
          <div
            className="font-mono text-sm font-bold mt-0.5"
            style={{ color: 'var(--accent-primary)' }}
          >
            {summary.completedTasks > 0
              ? formatTokens(summary.avgTokensPerCompletedTask)
              : '—'}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)]">
            O/I {summary.outputToInputRatio.toFixed(2)}x
          </div>
        </div>

        <div className="p-2.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
          <div className="text-[var(--text-secondary)]">Est. Cost / Task</div>
          <div
            className="font-mono text-sm font-bold mt-0.5"
            style={{ color: 'var(--accent-warning)' }}
          >
            {summary.completedTasks > 0
              ? formatArenaCost(summary.estimatedCostPerCompletedTaskUsd)
              : '—'}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)]">
            Total {formatArenaCost(summary.totalEstimatedCostUsd)}
          </div>
        </div>
      </div>

      {/* Workload complexity bar */}
      <div>
        <div className="flex justify-between text-[11px] text-[var(--text-secondary)] mb-1">
          <span>Workload Complexity Mix</span>
          <span className="font-mono">
            Lookup {lookupPct}% · Std {standardPct}% · Complex {complexPct}%
          </span>
        </div>
        <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-card)] flex">
          {lookupPct > 0 && (
            <div
              style={{
                width: `${lookupPct}%`,
                backgroundColor: 'var(--accent-success)',
              }}
              title={`Light Lookup: ${lookupPct}%`}
            />
          )}
          {standardPct > 0 && (
            <div
              style={{
                width: `${standardPct}%`,
                backgroundColor: 'var(--accent-primary)',
              }}
              title={`Standard Execution: ${standardPct}%`}
            />
          )}
          {complexPct > 0 && (
            <div
              style={{
                width: `${complexPct}%`,
                backgroundColor: 'var(--accent-info)',
              }}
              title={`Complex Reasoning: ${complexPct}%`}
            />
          )}
        </div>
      </div>

      {servingModels.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Models:
          </span>
          {servingModels.map((mKey) => (
            <span
              key={mKey}
              className="font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-primary)]"
            >
              {mKey}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function ModelEfficiencyArena({
  agents,
  agentStates,
  activityFeed = [],
  demoMode = false,
  onApplyRecommendation,
  className = '',
}: ModelEfficiencyArenaProps) {
  const [roleLens, setRoleLens] = useState<RoleLens>('all');
  const [sortBy, setSortBy] = useState<SortMetric>('composite');
  const [selectedModelKey, setSelectedModelKey] = useState<string | null>(null);
  const [focusedAxis, setFocusedAxis] = useState<AxisKey | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<
    RecommendationPriority | 'all'
  >('all');
  const [simulatedRecIds, setSimulatedRecIds] = useState<string[]>([]);
  const [appliedRecIds, setAppliedRecIds] = useState<string[]>([]);
  const [dismissedRecIds, setDismissedRecIds] = useState<string[]>([]);
  const [expandedRecIds, setExpandedRecIds] = useState<string[]>([]);

  const effectiveAgents = useMemo(
    () => (demoMode ? enrichDemoArenaAgents(agents) : agents),
    [agents, demoMode],
  );

  const report = useMemo(
    () =>
      buildModelArenaReport({
        agents: effectiveAgents,
        agentStates,
        activityFeed,
      }),
    [effectiveAgents, agentStates, activityFeed],
  );

  const displayedModels = useMemo(() => {
    const filtered = report.models.filter((m) => {
      if (roleLens === 'coordinator') return m.coordinatorCount > 0;
      if (roleLens === 'subagent') return m.subagentCount > 0;
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'completionRate': {
          const rateA =
            roleLens === 'all'
              ? a.completionRatePct
              : a.roleBreakdown[roleLens].completionRatePct;
          const rateB =
            roleLens === 'all'
              ? b.completionRatePct
              : b.roleBreakdown[roleLens].completionRatePct;
          return rateB - rateA;
        }
        case 'costPerTask': {
          const costA =
            a.completedTasks > 0
              ? a.estimatedCostPerCompletedTaskUsd
              : Number.POSITIVE_INFINITY;
          const costB =
            b.completedTasks > 0
              ? b.estimatedCostPerCompletedTaskUsd
              : Number.POSITIVE_INFINITY;
          return costA - costB;
        }
        case 'throughput':
          return b.axes.throughput - a.axes.throughput;
        case 'composite':
        default:
          return b.axes.composite - a.axes.composite;
      }
    });
  }, [report.models, roleLens, sortBy]);

  const visibleRecommendations = useMemo(
    () =>
      report.recommendations.filter((rec) => {
        if (dismissedRecIds.includes(rec.id)) return false;
        if (priorityFilter !== 'all' && rec.priority !== priorityFilter) {
          return false;
        }
        return true;
      }),
    [report.recommendations, dismissedRecIds, priorityFilter],
  );

  const simulation = useMemo(
    () => simulateRoutingRecommendations(report, simulatedRecIds),
    [report, simulatedRecIds],
  );

  const coordinatorModels = useMemo(
    () =>
      report.models
        .filter((m) => m.coordinatorCount > 0)
        .map((m) => m.displayName),
    [report.models],
  );

  const subagentModels = useMemo(
    () =>
      report.models
        .filter((m) => m.subagentCount > 0)
        .map((m) => m.displayName),
    [report.models],
  );

  const toggleSimulate = (id: string) => {
    setSimulatedRecIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleExpanded = (id: string) => {
    setExpandedRecIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleApply = (rec: RoutingRecommendation) => {
    setAppliedRecIds((prev) => (prev.includes(rec.id) ? prev : [...prev, rec.id]));
    setSimulatedRecIds((prev) =>
      prev.includes(rec.id) ? prev : [...prev, rec.id],
    );
    onApplyRecommendation?.(rec);
  };

  const handleDismiss = (id: string) => {
    setDismissedRecIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setSimulatedRecIds((prev) => prev.filter((item) => item !== id));
  };

  const activeAxes = useMemo(
    () =>
      focusedAxis === 'all'
        ? AXIS_DEFINITIONS
        : AXIS_DEFINITIONS.filter((ax) => ax.key === focusedAxis),
    [focusedAxis],
  );

  // SVG dimensions for multi-axis horizontal bar chart
  const svgLabelColWidth = 210;
  const svgBarAreaWidth = 420;
  const svgScoreColWidth = 90;
  const svgTotalWidth = svgLabelColWidth + svgBarAreaWidth + svgScoreColWidth;
  const barHeight = 10;
  const barGap = 5;
  const modelGroupPadding = 22;
  const groupContentHeight =
    activeAxes.length * (barHeight + barGap) - barGap;
  const rowHeight = groupContentHeight + modelGroupPadding;
  const svgTopHeaderHeight = 32;
  const svgHeight =
    svgTopHeaderHeight + Math.max(1, displayedModels.length) * rowHeight + 12;

  return (
    <section
      aria-label="Multi-Model Efficiency Arena"
      data-testid="model-efficiency-arena"
      className={`bg-[var(--bg-card)] border border-[var(--border)] rounded-xl p-6 space-y-6 ${className}`}
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-pixel text-base sm:text-lg text-[var(--text-primary)]">
              🏟️ Model Efficiency Arena
            </h2>
            {demoMode && (
              <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full border border-[var(--accent-info)] text-[var(--accent-info)]">
                DEMO FLEET TELEMETRY
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Live &amp; historical efficiency across (provider, model) pairs,
            Coordinator vs Subagent roles, and smart routing recommendations.
          </p>
        </div>

        {/* Role Lens & Sort Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Role filter"
            className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs"
          >
            {(
              [
                { id: 'all', label: 'All Roles' },
                { id: 'coordinator', label: 'Coordinators' },
                { id: 'subagent', label: 'Worker Subagents' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRoleLens(tab.id)}
                aria-pressed={roleLens === tab.id}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  roleLens === tab.id
                    ? 'bg-[var(--accent-primary)] text-black font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <span>Sort:</span>
            <select
              aria-label="Sort models by"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortMetric)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] px-2.5 py-1 text-xs font-mono"
            >
              <option value="composite">Arena Score</option>
              <option value="completionRate">Completion %</option>
              <option value="costPerTask">Lowest Cost/Task</option>
              <option value="throughput">Throughput</option>
            </select>
          </label>
        </div>
      </div>

      {/* Top Fleet KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-3.5">
          <div className="text-xs text-[var(--text-secondary)]">
            Active Models
          </div>
          <div className="font-mono text-xl font-bold text-[var(--text-primary)] mt-1">
            {report.totals.distinctModels}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
            Top:{' '}
            <span className="font-mono text-[var(--accent-primary)]">
              {report.topOverallModelKey ?? '—'}
            </span>
          </div>
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-3.5">
          <div className="text-xs text-[var(--text-secondary)]">
            Completion / Fail Rate
          </div>
          <div className="font-mono text-xl font-bold mt-1">
            <span style={{ color: 'var(--accent-success)' }}>
              {report.totals.overallCompletionRatePct.toFixed(1)}%
            </span>
            <span className="text-xs text-[var(--text-secondary)] font-normal">
              {' '}
              / {report.totals.overallFailureRatePct.toFixed(1)}% fail
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            {report.totals.completedTasks} completed ·{' '}
            {report.totals.abortedRuns} aborted
          </div>
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-3.5">
          <div className="text-xs text-[var(--text-secondary)]">
            Avg Tokens / Done Task
          </div>
          <div
            className="font-mono text-xl font-bold mt-1"
            style={{ color: 'var(--accent-info)' }}
          >
            {report.totals.completedTasks > 0
              ? formatTokens(report.totals.avgTokensPerCompletedTask)
              : '—'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            Conciseness O/I: {report.totals.overallOutputToInputRatio.toFixed(2)}x
          </div>
        </div>

        <div className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-3.5">
          <div className="text-xs text-[var(--text-secondary)]">
            Est. Cost / Done Task
          </div>
          <div
            className="font-mono text-xl font-bold mt-1"
            style={{ color: 'var(--accent-warning)' }}
          >
            {report.totals.completedTasks > 0
              ? formatArenaCost(report.totals.avgCostPerCompletedTaskUsd)
              : '—'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
            Total spend: {formatArenaCost(report.totals.totalEstimatedCostUsd)}
          </div>
        </div>
      </div>

      {displayedModels.length === 0 ? (
        <div
          data-testid="arena-empty-state"
          className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-8 text-center text-sm text-[var(--text-secondary)]"
        >
          No agents match the selected role filter yet. Connect sessions or
          switch the role lens to inspect multi-model efficiency.
        </div>
      ) : (
        <>
          {/* SVG Multi-Axis Comparison Bars */}
          <div className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  📐 Multi-Axis Efficiency Comparison (0–100)
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Normalized side-by-side model scores across Throughput,
                  Reliability, Token Efficiency, and Cost Efficiency.
                </p>
              </div>

              {/* Axis Legend / Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFocusedAxis('all')}
                  aria-pressed={focusedAxis === 'all'}
                  className={`text-[11px] px-2 py-0.5 rounded border transition-colors ${
                    focusedAxis === 'all'
                      ? 'border-[var(--accent-primary)] text-[var(--text-primary)] bg-[var(--bg-card)]'
                      : 'border-[var(--border)] text-[var(--text-secondary)]'
                  }`}
                >
                  All 4 Axes
                </button>
                {AXIS_DEFINITIONS.map((axis) => (
                  <button
                    key={axis.key}
                    type="button"
                    onClick={() =>
                      setFocusedAxis((prev) =>
                        prev === axis.key ? 'all' : axis.key,
                      )
                    }
                    aria-pressed={focusedAxis === axis.key}
                    className={`inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded border transition-colors ${
                      focusedAxis === axis.key
                        ? 'border-[var(--accent-primary)] text-[var(--text-primary)] bg-[var(--bg-card)]'
                        : 'border-[var(--border)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full inline-block"
                      style={{ backgroundColor: axis.color }}
                    />
                    {axis.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <svg
                role="img"
                aria-label="Multi-axis model efficiency comparison"
                data-testid="arena-multiaxis-svg"
                viewBox={`0 0 ${svgTotalWidth} ${svgHeight}`}
                className="w-full min-w-[620px] h-auto"
              >
                {/* Scale Gridlines (0, 25, 50, 75, 100) */}
                {[0, 25, 50, 75, 100].map((tick) => {
                  const x =
                    svgLabelColWidth + (tick / 100) * svgBarAreaWidth;
                  return (
                    <g key={tick}>
                      <line
                        x1={x}
                        y1={svgTopHeaderHeight - 6}
                        x2={x}
                        y2={svgHeight - 8}
                        stroke="var(--border)"
                        strokeDasharray={tick === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={x}
                        y={18}
                        textAnchor="middle"
                        fill="var(--text-secondary)"
                        fontSize="10"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                <text
                  x={svgLabelColWidth + svgBarAreaWidth + svgScoreColWidth / 2}
                  y={18}
                  textAnchor="middle"
                  fill="var(--text-secondary)"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  SCORE
                </text>

                {displayedModels.map((model, idx) => {
                  const groupY = svgTopHeaderHeight + idx * rowHeight;
                  const isSelected = selectedModelKey === model.key;
                  const isDimmed =
                    selectedModelKey !== null && !isSelected;

                  return (
                    <g
                      key={model.key}
                      data-testid={`svg-model-row-${model.key}`}
                      opacity={isDimmed ? 0.45 : 1}
                      style={{ cursor: 'pointer' }}
                      onClick={() =>
                        setSelectedModelKey((prev) =>
                          prev === model.key ? null : model.key,
                        )
                      }
                    >
                      {isSelected && (
                        <rect
                          x={4}
                          y={groupY - 6}
                          width={svgTotalWidth - 8}
                          height={rowHeight - 6}
                          rx={8}
                          fill="var(--bg-card)"
                          stroke="var(--accent-primary)"
                          strokeWidth={1}
                        />
                      )}

                      {/* Model label */}
                      <text
                        x={12}
                        y={groupY + 13}
                        fill="var(--text-primary)"
                        fontSize="12"
                        fontWeight="bold"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {model.displayName.length > 25
                          ? `${model.displayName.slice(0, 24)}…`
                          : model.displayName}
                      </text>
                      <text
                        x={12}
                        y={groupY + 27}
                        fill="var(--text-secondary)"
                        fontSize="10"
                      >
                        {model.tier.toUpperCase()} · {model.coordinatorCount}C /{' '}
                        {model.subagentCount}S
                      </text>

                      {/* 4 Multi-Axis Bars */}
                      {activeAxes.map((axis, axisIdx) => {
                        const score = model.axes[axis.key];
                        const y =
                          groupY + axisIdx * (barHeight + barGap) + 2;
                        const width = Math.max(
                          2,
                          (score / 100) * svgBarAreaWidth,
                        );
                        return (
                          <g key={axis.key}>
                            <rect
                              x={svgLabelColWidth}
                              y={y}
                              width={svgBarAreaWidth}
                              height={barHeight}
                              rx={4}
                              fill="var(--bg-card)"
                            />
                            <rect
                              data-testid={`svg-bar-${model.key}-${axis.key}`}
                              x={svgLabelColWidth}
                              y={y}
                              width={width}
                              height={barHeight}
                              rx={4}
                              fill={axis.color}
                            >
                              <title>
                                {`${model.displayName} — ${axis.label}: ${score}/100`}
                              </title>
                            </rect>
                          </g>
                        );
                      })}

                      {/* Composite Score Badge */}
                      <text
                        x={
                          svgLabelColWidth +
                          svgBarAreaWidth +
                          svgScoreColWidth / 2
                        }
                        y={groupY + groupContentHeight / 2 + 6}
                        textAnchor="middle"
                        fill={getScoreColor(model.axes.composite)}
                        fontSize="14"
                        fontWeight="bold"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {model.axes.composite}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Side-by-Side Model Scorecard Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                📋 Side-by-Side Model Scorecard
              </h3>
              {selectedModelKey && (
                <button
                  type="button"
                  onClick={() => setSelectedModelKey(null)}
                  className="text-xs text-[var(--accent-primary)] hover:underline"
                >
                  Clear selection ({selectedModelKey})
                </button>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
              <table
                data-testid="model-scorecard-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead>
                  <tr className="bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-b border-[var(--border)]">
                    <th className="py-3 px-3 font-semibold">
                      Provider / Model
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Completion %
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Fail / Abort %
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Avg Duration
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Tokens / Task
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Conciseness (O/I)
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Active Share
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Est. Cost / Task
                    </th>
                    <th className="py-3 px-3 font-semibold text-right">
                      Score
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {displayedModels.map((model) => {
                    const metrics =
                      roleLens === 'all'
                        ? model
                        : model.roleBreakdown[roleLens];
                    const tierMeta = TIER_STYLES[model.tier];
                    const conciseness = getConcisenessLabel(
                      metrics.outputToInputRatio,
                    );
                    const isSelected = selectedModelKey === model.key;

                    return (
                      <tr
                        key={model.key}
                        data-testid={`scorecard-row-${model.key}`}
                        onClick={() =>
                          setSelectedModelKey((prev) =>
                            prev === model.key ? null : model.key,
                          )
                        }
                        className={`cursor-pointer transition-colors hover:bg-[var(--bg-card-hover)] ${
                          isSelected ? 'bg-[var(--bg-card-hover)]' : ''
                        }`}
                      >
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-bold text-[var(--text-primary)]">
                              {model.displayName}
                            </span>
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${tierMeta.badgeClass}`}
                            >
                              {tierMeta.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                            {model.coordinatorCount} Coordinator
                            {model.coordinatorCount === 1 ? '' : 's'} ·{' '}
                            {model.subagentCount} Subagent
                            {model.subagentCount === 1 ? '' : 's'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <div
                            className="font-bold"
                            style={{ color: 'var(--accent-success)' }}
                          >
                            {metrics.completionRatePct.toFixed(1)}%
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {metrics.completedTasks} done
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <div
                            className="font-bold"
                            style={{
                              color:
                                metrics.failureRatePct >= 25
                                  ? 'var(--accent-danger)'
                                  : 'var(--text-primary)',
                            }}
                          >
                            {metrics.failureRatePct.toFixed(1)}%
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {metrics.failedTasks} fail · {metrics.abortedRuns}{' '}
                            abort
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono text-[var(--text-primary)]">
                          {formatArenaDuration(metrics.avgTaskDurationSec)}
                        </td>

                        <td className="py-3 px-3 text-right font-mono text-[var(--text-primary)]">
                          <div>
                            {metrics.completedTasks > 0
                              ? formatTokens(metrics.avgTokensPerCompletedTask)
                              : '—'}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {formatTokens(metrics.totalTokens)} total
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <div className="text-[var(--text-primary)]">
                            {metrics.outputToInputRatio.toFixed(2)}x
                          </div>
                          <div
                            className="text-[10px]"
                            style={{ color: conciseness.color }}
                          >
                            {conciseness.text}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <div className="text-[var(--text-primary)]">
                            {metrics.activeConcurrencySharePct.toFixed(0)}%
                          </div>
                          <div className="w-16 ml-auto mt-1 h-1.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(
                                  100,
                                  metrics.activeConcurrencySharePct,
                                )}%`,
                                backgroundColor: 'var(--accent-primary)',
                              }}
                            />
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <div
                            className="font-bold"
                            style={{ color: 'var(--accent-warning)' }}
                          >
                            {metrics.completedTasks > 0
                              ? formatArenaCost(
                                  metrics.estimatedCostPerCompletedTaskUsd,
                                )
                              : '—'}
                          </div>
                          <div className="text-[10px] text-[var(--text-secondary)]">
                            {formatArenaCost(metrics.totalEstimatedCostUsd)}{' '}
                            total
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          <span
                            className="inline-block px-2 py-1 rounded-md font-bold bg-[var(--bg-secondary)] border border-[var(--border)]"
                            style={{
                              color: getScoreColor(model.axes.composite),
                            }}
                          >
                            {model.axes.composite}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Role Breakdown: Coordinators vs Worker Subagents */}
      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-bold text-[var(--text-primary)]">
            🧭 Role Breakdown: Coordinators vs Worker Subagents
          </h3>
          <p className="text-xs text-[var(--text-secondary)]">
            Compare orchestration overhead on root Coordinators against parallel
            execution efficiency on spawned Worker Subagents.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <RoleSummaryCard
            title="Coordinators"
            subtitle="Root sessions handling planning, delegation & synthesis"
            icon="🧭"
            summary={report.roleSummaries.coordinator}
            servingModels={coordinatorModels}
          />
          <RoleSummaryCard
            title="Worker Subagents"
            subtitle="Spawned child sessions executing scoped lookup, coding & test tasks"
            icon="⚙️"
            summary={report.roleSummaries.subagent}
            servingModels={subagentModels}
          />
        </div>
      </div>

      {/* Smart Subagent Routing Advisor (Interactive Optimization Cards) */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              🧠 Smart Subagent Routing Advisor
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Quantified model-routing recommendations detected from live
              workload patterns. Toggle cards to simulate fleet impact.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {dismissedRecIds.length > 0 && (
              <button
                type="button"
                onClick={() => setDismissedRecIds([])}
                className="text-xs px-2.5 py-1 rounded-lg border border-[var(--border)] text-[var(--accent-primary)] hover:bg-[var(--bg-secondary)]"
              >
                Restore dismissed ({dismissedRecIds.length})
              </button>
            )}

            {(['all', 'high', 'medium', 'low'] as const).map((prio) => (
              <button
                key={prio}
                type="button"
                onClick={() => setPriorityFilter(prio)}
                aria-pressed={priorityFilter === prio}
                className={`text-[11px] px-2.5 py-1 rounded-lg border transition-colors ${
                  priorityFilter === prio
                    ? 'border-[var(--accent-primary)] bg-[var(--bg-secondary)] text-[var(--text-primary)] font-semibold'
                    : 'border-[var(--border)] text-[var(--text-secondary)]'
                }`}
              >
                {prio === 'all' ? 'All' : prio.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Live What-If Routing Simulation Banner */}
        {simulation.selectedIds.length > 0 && (
          <div
            data-testid="routing-simulation-banner"
            className="rounded-xl border border-[var(--accent-primary)] bg-[var(--bg-secondary)] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-[var(--accent-primary)]">
                ⚡ What-If Routing Simulation ({simulation.selectedIds.length}{' '}
                active optimization
                {simulation.selectedIds.length === 1 ? '' : 's'})
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                Impacting {simulation.affectedAgentCount} agent session
                {simulation.affectedAgentCount === 1 ? '' : 's'} · Baseline{' '}
                <span className="font-mono text-[var(--text-primary)]">
                  {formatArenaCost(simulation.baselineCostUsd)}
                </span>{' '}
                → Projected{' '}
                <span className="font-mono text-[var(--accent-success)]">
                  {formatArenaCost(simulation.projectedCostUsd)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right font-mono">
                <div
                  className="text-sm font-bold"
                  style={{ color: 'var(--accent-success)' }}
                >
                  -{simulation.projectedCostReductionPct.toFixed(1)}% Cost
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Save {formatArenaCost(simulation.projectedSavingsUsd)}
                </div>
              </div>

              <div className="text-right font-mono">
                <div
                  className="text-sm font-bold"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  +{simulation.projectedThroughputGainPct}% Throughput
                </div>
                <button
                  type="button"
                  onClick={() => setSimulatedRecIds([])}
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline"
                >
                  Reset simulation
                </button>
              </div>
            </div>
          </div>
        )}

        {visibleRecommendations.length === 0 ? (
          <div
            data-testid="advisor-optimal-banner"
            className="bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl p-5 text-center text-xs text-[var(--text-secondary)]"
          >
            ✅ Routing topology looks well-balanced for the current filter — no
            high-friction model mismatches detected.
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {visibleRecommendations.map((rec) => {
              const prioMeta = PRIORITY_STYLES[rec.priority];
              const isSimulated = simulatedRecIds.includes(rec.id);
              const isApplied = appliedRecIds.includes(rec.id);
              const isExpanded = expandedRecIds.includes(rec.id);

              return (
                <article
                  key={rec.id}
                  data-testid={`routing-card-${rec.id}`}
                  className={`rounded-xl border p-4 bg-[var(--bg-secondary)] transition-colors flex flex-col justify-between gap-3 ${
                    isSimulated
                      ? 'border-[var(--accent-primary)]'
                      : 'border-[var(--border)]'
                  }`}
                >
                  <div className="space-y-2.5">
                    {/* Top metadata pills */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded border ${prioMeta.badgeClass}`}
                        >
                          {prioMeta.label}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)]">
                          {CATEGORY_LABELS[rec.category]}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                        {rec.confidenceScore}% confidence
                      </span>
                    </div>

                    {/* Title & Route Chip */}
                    <h4 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                      {rec.title}
                    </h4>

                    <div className="inline-flex flex-wrap items-center gap-1.5 font-mono text-xs px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border)]">
                      <span className="text-[var(--text-secondary)]">
                        {rec.sourceModelKey}
                      </span>
                      <span className="text-[var(--accent-primary)]">→</span>
                      <span className="text-[var(--accent-success)] font-semibold">
                        {rec.recommendedModelKey}
                      </span>
                      <span className="text-[10px] text-[var(--text-secondary)] ml-1">
                        ({rec.targetRole})
                      </span>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      {rec.summary}
                    </p>

                    {/* Quantified Impact Badges */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {rec.estimatedCostReductionPct > 0 && (
                        <span
                          className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-[var(--bg-card)] border border-[var(--border)]"
                          style={{ color: 'var(--accent-success)' }}
                        >
                          -{rec.estimatedCostReductionPct}% Est. Cost
                        </span>
                      )}
                      {rec.estimatedThroughputGainPct > 0 && (
                        <span
                          className="font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-[var(--bg-card)] border border-[var(--border)]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          +{rec.estimatedThroughputGainPct}% Throughput
                        </span>
                      )}
                      {rec.estimatedSavingsUsd > 0 && (
                        <span
                          className="font-mono text-xs px-2.5 py-1 rounded-md bg-[var(--bg-card)] border border-[var(--border)]"
                          style={{ color: 'var(--accent-warning)' }}
                        >
                          Save {formatArenaCost(rec.estimatedSavingsUsd)}
                        </span>
                      )}
                    </div>

                    {/* Expandable Evidence / Affected Agents */}
                    {isExpanded && (
                      <div
                        data-testid={`routing-evidence-${rec.id}`}
                        className="rounded-lg bg-[var(--bg-card)] border border-[var(--border)] p-3 space-y-2 text-xs"
                      >
                        <div className="text-[var(--text-primary)]">
                          <span className="font-semibold">Why: </span>
                          <span className="text-[var(--text-secondary)]">
                            {rec.rationale}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                            Affected sessions ({rec.affectedAgentNames.length}):
                          </span>
                          {rec.affectedAgentNames.map((name, i) => (
                            <span
                              key={`${rec.affectedAgentIds[i]}-${name}`}
                              className="font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)]"
                            >
                              {name}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Interactive Card Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleSimulate(rec.id)}
                        aria-pressed={isSimulated}
                        className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                          isSimulated
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-black font-semibold'
                            : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
                        }`}
                      >
                        {isSimulated ? 'Simulated ✓' : 'Simulate Route'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApply(rec)}
                        disabled={isApplied}
                        className={`text-xs px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                          isApplied
                            ? 'border-[var(--accent-success)] text-[var(--accent-success)] bg-emerald-500/10 cursor-default'
                            : 'border-[var(--accent-success)] text-[var(--accent-success)] hover:bg-emerald-500/10'
                        }`}
                      >
                        {isApplied ? 'Applied ✓' : rec.actionLabel}
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(rec.id)}
                        aria-expanded={isExpanded}
                        className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        {isExpanded ? 'Hide Evidence' : 'Inspect Evidence'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDismiss(rec.id)}
                        aria-label={`Dismiss recommendation ${rec.title}`}
                        className="text-xs text-[var(--text-secondary)] hover:text-[var(--accent-danger)]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export default ModelEfficiencyArena;
