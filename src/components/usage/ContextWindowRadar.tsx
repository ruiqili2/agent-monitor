'use client';

import React, { useMemo, useState } from 'react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  buildAgentTelemetryFromDashboard,
  evaluateContextHealth,
  formatCompactTokens,
  type ContextHealth,
  type ContextHealthTier,
  type CustomPricingMap,
} from '@/lib/usage-economics';

export interface ContextWindowRadarProps {
  /** Precomputed context health entries (takes precedence when provided) */
  items?: ContextHealth[];
  /** Standard dashboard agent configs (used when `items` is omitted) */
  agents?: AgentConfig[];
  /** Standard dashboard agent runtime states (used when `items` is omitted) */
  agentStates?: Record<string, AgentDashboardState>;
  /** Optional model pricing/context overrides */
  customPricing?: CustomPricingMap;
  /** Optional override for auto-compaction trigger ratio (default 0.92) */
  autoCompactionRatio?: number;
  /** Optional callback for triggering compaction / session reset */
  onCompactAgent?: (agentId: string) => void;
  /** Optional callback when clicking an agent row */
  onSelectAgent?: (agentId: string) => void;
  /** Optional CSS className */
  className?: string;
}

type RadarFilter = 'all' | 'at_risk' | 'elevated_plus';

const TIER_META: Record<
  ContextHealthTier,
  { label: string; color: string; bgTint: string; borderTint: string }
> = {
  healthy: {
    label: 'Healthy',
    color: 'var(--accent-success)',
    bgTint: 'rgba(102, 187, 106, 0.14)',
    borderTint: 'rgba(102, 187, 106, 0.35)',
  },
  elevated: {
    label: 'Elevated',
    color: 'var(--accent-warning)',
    bgTint: 'rgba(255, 202, 40, 0.14)',
    borderTint: 'rgba(255, 202, 40, 0.38)',
  },
  compaction_imminent: {
    label: 'Compaction Imminent',
    color: '#FF9800',
    bgTint: 'rgba(255, 152, 0, 0.16)',
    borderTint: 'rgba(255, 152, 0, 0.45)',
  },
  critical_overflow: {
    label: 'Critical Overflow',
    color: 'var(--accent-danger)',
    bgTint: 'rgba(239, 83, 80, 0.18)',
    borderTint: 'rgba(239, 83, 80, 0.5)',
  },
};

export function ContextWindowRadar({
  items,
  agents = [],
  agentStates = {},
  customPricing,
  autoCompactionRatio,
  onCompactAgent,
  onSelectAgent,
  className = '',
}: ContextWindowRadarProps) {
  const [filter, setFilter] = useState<RadarFilter>('all');

  const computedItems = useMemo<ContextHealth[]>(() => {
    if (items) {
      return [...items].sort((a, b) => b.fillRatio - a.fillRatio);
    }
    const telemetry = buildAgentTelemetryFromDashboard(agents, agentStates);
    return telemetry
      .map((t) =>
        evaluateContextHealth({
          agentId: t.id,
          agentName: t.name,
          agentEmoji: t.emoji,
          isSubagent: t.isSubagent,
          model: t.model,
          modelProvider: t.modelProvider,
          contextTokens: t.contextTokens,
          maxContextTokens: t.maxContextTokens,
          systemTokens: t.systemTokens,
          totalTokens: t.totalTokens,
          turnCount: t.turnCount,
          totalTasks: t.totalTasks,
          tokenUsage: t.tokenUsage,
          autoCompactionRatio,
          customPricing,
        }),
      )
      .sort((a, b) => b.fillRatio - a.fillRatio);
  }, [items, agents, agentStates, customPricing, autoCompactionRatio]);

  const tierCounts = useMemo(() => {
    const counts: Record<ContextHealthTier, number> = {
      healthy: 0,
      elevated: 0,
      compaction_imminent: 0,
      critical_overflow: 0,
    };
    for (const entry of computedItems) {
      counts[entry.status] += 1;
    }
    return counts;
  }, [computedItems]);

  const filteredItems = useMemo(() => {
    if (filter === 'at_risk') {
      return computedItems.filter(
        (i) => i.status === 'compaction_imminent' || i.status === 'critical_overflow',
      );
    }
    if (filter === 'elevated_plus') {
      return computedItems.filter((i) => i.status !== 'healthy');
    }
    return computedItems;
  }, [computedItems, filter]);

  const atRiskCount = tierCounts.compaction_imminent + tierCounts.critical_overflow;

  return (
    <section
      aria-label="Context Window Radar"
      className={`rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 sm:p-5 ${className}`}
    >
      {/* Header & Fleet Tier Badges */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
              📡 Context Window Saturation Radar
            </h3>
            {atRiskCount > 0 && (
              <span
                className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full border"
                style={{
                  color: 'var(--accent-danger)',
                  backgroundColor: 'rgba(239, 83, 80, 0.16)',
                  borderColor: 'rgba(239, 83, 80, 0.4)',
                }}
              >
                {atRiskCount} at risk
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Live context fill, system vs conversation split, and turns until auto-compaction
          </p>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 text-xs">
          {(
            [
              { id: 'all', label: `All (${computedItems.length})` },
              {
                id: 'elevated_plus',
                label: `≥60% (${computedItems.length - tierCounts.healthy})`,
              },
              { id: 'at_risk', label: `≥80% (${atRiskCount})` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className="px-2.5 py-1 rounded-lg border transition-colors font-mono text-[11px]"
                style={
                  active
                    ? {
                        borderColor: 'var(--accent-primary)',
                        color: 'var(--accent-primary)',
                        backgroundColor: 'rgba(79, 195, 247, 0.12)',
                      }
                    : {
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                        backgroundColor: 'var(--bg-secondary)',
                      }
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tier Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        {(
          [
            'healthy',
            'elevated',
            'compaction_imminent',
            'critical_overflow',
          ] as ContextHealthTier[]
        ).map((tier) => {
          const meta = TIER_META[tier];
          return (
            <div
              key={tier}
              className="rounded-lg border px-3 py-2 flex items-center justify-between"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-secondary)',
              }}
            >
              <span className="text-[11px] text-[var(--text-secondary)] truncate pr-2">
                {meta.label}
              </span>
              <span className="text-sm font-bold font-mono" style={{ color: meta.color }}>
                {tierCounts[tier]}
              </span>
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-secondary)] mb-3 px-1">
        <span className="flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-sm inline-block"
            style={{ backgroundColor: 'var(--accent-info)' }}
          />
          System / Tools
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-sm inline-block"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          />
          Conversation History
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-sm inline-block border border-[var(--border)]"
            style={{ backgroundColor: 'var(--bg-primary)' }}
          />
          Headroom
        </span>
        <span className="ml-auto font-mono text-[10px]">
          Thresholds: 60% Elevated · 80% Imminent · 92% Critical
        </span>
      </div>

      {/* Per-Agent Heatbars */}
      {filteredItems.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] py-8 text-center text-xs text-[var(--text-secondary)]">
          {computedItems.length === 0
            ? 'No active agent sessions to monitor.'
            : 'No agents match the selected context risk filter.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredItems.map((item) => {
            const meta = TIER_META[item.status];
            const clampedTotalPct = Math.min(100, Math.max(0, item.fillPct));
            const sysPct =
              item.maxContextTokens > 0
                ? Math.min(clampedTotalPct, (item.estimatedSystemTokens / item.maxContextTokens) * 100)
                : 0;
            const histPct = Math.max(0, clampedTotalPct - sysPct);
            const triggerMarkerPct = Math.min(100, Math.max(0, item.autoCompactionRatio * 100));

            return (
              <div
                key={item.agentId}
                onClick={onSelectAgent ? () => onSelectAgent(item.agentId) : undefined}
                className={`rounded-lg border p-3 transition-colors ${
                  onSelectAgent ? 'cursor-pointer hover:bg-[var(--bg-card-hover)]' : ''
                }`}
                style={{
                  borderColor: item.compactRecommended ? meta.borderTint : 'var(--border)',
                  backgroundColor: 'var(--bg-secondary)',
                }}
              >
                {/* Row Top: Identity + Badges */}
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-base leading-none" aria-hidden="true">
                      {item.agentEmoji}
                    </span>
                    <span className="text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate">
                      {item.agentName}
                    </span>
                    {item.isSubagent && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border)] text-[var(--text-secondary)]">
                        SUB
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                      {item.resolvedModel.displayName}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.compactRecommended && (
                      <span
                        data-testid={`compact-recommended-${item.agentId}`}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full border"
                        style={{
                          color: meta.color,
                          backgroundColor: meta.bgTint,
                          borderColor: meta.borderTint,
                        }}
                      >
                        ⚡ Compact / Reset recommended
                      </span>
                    )}
                    <span
                      className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md border"
                      style={{
                        color: meta.color,
                        backgroundColor: meta.bgTint,
                        borderColor: meta.borderTint,
                      }}
                    >
                      {meta.label}
                    </span>
                    {item.compactRecommended && onCompactAgent && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCompactAgent(item.agentId);
                        }}
                        className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md border transition-opacity hover:opacity-90"
                        style={{
                          borderColor: 'var(--accent-primary)',
                          color: 'var(--accent-primary)',
                          backgroundColor: 'rgba(79, 195, 247, 0.12)',
                        }}
                      >
                        Reset Session
                      </button>
                    )}
                  </div>
                </div>

                {/* Segmented Heatbar */}
                <div
                  role="meter"
                  aria-label={`${item.agentName} context saturation`}
                  aria-valuenow={Math.round(item.fillPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="relative h-3 w-full rounded-full overflow-hidden border border-[var(--border)] flex"
                  style={{ backgroundColor: 'var(--bg-primary)' }}
                >
                  {/* System / Tools Overhead */}
                  {sysPct > 0 && (
                    <div
                      title={`System & Tools: ${formatCompactTokens(item.estimatedSystemTokens)}`}
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${sysPct}%`,
                        backgroundColor: 'var(--accent-info)',
                      }}
                    />
                  )}
                  {/* Conversation & Tool History */}
                  {histPct > 0 && (
                    <div
                      title={`History: ${formatCompactTokens(item.estimatedHistoryTokens)}`}
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${histPct}%`,
                        backgroundColor: meta.color,
                      }}
                    />
                  )}
                  {/* 80% Warning Tick */}
                  <div
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 w-[1px] bg-white/30"
                    style={{ left: '80%' }}
                  />
                  {/* Auto-Compaction Trigger Tick */}
                  <div
                    aria-hidden="true"
                    title={`Auto-compaction threshold (${triggerMarkerPct.toFixed(0)}%)`}
                    className="absolute top-0 bottom-0 w-[2px]"
                    style={{
                      left: `${triggerMarkerPct}%`,
                      backgroundColor: 'var(--accent-danger)',
                    }}
                  />
                </div>

                {/* Micro-telemetry Footer */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono text-[var(--text-secondary)]">
                  <div>
                    <span className="text-[var(--text-primary)] font-semibold">
                      {formatCompactTokens(item.contextTokens)}
                    </span>{' '}
                    / {formatCompactTokens(item.maxContextTokens)}{' '}
                    <span style={{ color: meta.color }}>({item.fillPct.toFixed(1)}%)</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      Headroom:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {formatCompactTokens(item.remainingHeadroomTokens)}
                      </strong>
                    </span>
                    {item.tokenGrowthPerTurn > 0 && (
                      <span>
                        Growth:{' '}
                        <strong className="text-[var(--text-primary)]">
                          +{formatCompactTokens(item.tokenGrowthPerTurn)}/turn
                        </strong>
                      </span>
                    )}
                    <span>
                      Forecast:{' '}
                      <strong style={{ color: item.compactRecommended ? meta.color : 'var(--text-primary)' }}>
                        {item.estimatedTurnsRemaining === null
                          ? 'Idle'
                          : item.estimatedTurnsRemaining === 0
                            ? '0 turns (Compaction due)'
                            : `~${item.estimatedTurnsRemaining} turn${
                                item.estimatedTurnsRemaining === 1 ? '' : 's'
                              } left`}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default ContextWindowRadar;
