// ============================================================================
// SystemStats — Fleet KPI Bar with Main vs Subagent Ratio, Fan-Out & Token Split
// ============================================================================

'use client';

import { useEffect, useMemo, useState } from 'react';
import type {
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  SystemStats as SystemStatsType,
} from '@/lib/types';
import { formatTokens } from '@/lib/state-mapper';

export interface SystemStatsProps {
  stats: SystemStatsType & {
    activeMainAgents?: number;
    activeSubAgents?: number;
    inputTokens?: number;
    outputTokens?: number;
    maxParallelFanOut?: number;
  };
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  inputTokens?: number;
  outputTokens?: number;
}

const ACTIVE_BEHAVIORS = new Set<AgentBehavior>([
  'working',
  'thinking',
  'researching',
  'meeting',
  'deploying',
  'debugging',
  'receiving_task',
  'reporting',
]);

function AnimatedNumber({ value, format }: { value: number; format?: (n: number) => string }) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const diff = value - display;
    if (Math.abs(diff) < 1) {
      if (display !== value) {
        const snap = setTimeout(() => setDisplay(value), 0);
        return () => clearTimeout(snap);
      }
      return;
    }
    const step = Math.ceil(Math.abs(diff) / 10);
    const timer = setTimeout(() => {
      setDisplay((prev) => prev + (diff > 0 ? step : -step));
    }, 30);
    return () => clearTimeout(timer);
  }, [value, display]);

  return (
    <span className="font-pixel">
      {format ? format(Math.round(display)) : Math.round(display)}
    </span>
  );
}

export function SystemStats({
  stats,
  agents,
  agentStates,
  inputTokens: inputTokensProp,
  outputTokens: outputTokensProp,
}: SystemStatsProps) {
  const derived = useMemo(() => {
    const subTotal =
      stats.subAgents ??
      (agents ? agents.filter((a) => Boolean(a.isSubagent || a.parentId)).length : 0);
    const mainTotal =
      stats.mainAgents ??
      (agents
        ? agents.filter((a) => !a.isSubagent && !a.parentId).length
        : Math.max(0, stats.totalAgents - subTotal));

    let activeMain: number;
    let activeSub: number;

    if (agents && agentStates) {
      activeMain = 0;
      activeSub = 0;
      for (const agent of agents) {
        const st = agentStates[agent.id];
        const isCrashedOrDead =
          st?.behavior === 'dead' || st?.behavior === 'panicking';
        const phase = (st?.toolPhase ?? '').toLowerCase();
        const hasActiveTool =
          Boolean(st?.toolName) &&
          phase !== 'error' &&
          phase !== 'failed' &&
          phase !== 'aborted' &&
          phase !== 'completed';
        const active =
          !isCrashedOrDead &&
          (hasActiveTool || (st ? ACTIVE_BEHAVIORS.has(st.behavior) : false));
        if (!active) continue;
        if (agent.isSubagent || agent.parentId) {
          activeSub += 1;
        } else {
          activeMain += 1;
        }
      }
    } else if (
      typeof stats.activeMainAgents === 'number' ||
      typeof stats.activeSubAgents === 'number'
    ) {
      activeMain = stats.activeMainAgents ?? Math.max(0, stats.activeAgents - (stats.activeSubAgents ?? 0));
      activeSub = stats.activeSubAgents ?? Math.max(0, stats.activeAgents - activeMain);
    } else {
      const total = Math.max(1, mainTotal + subTotal);
      activeSub = Math.min(subTotal, Math.round((stats.activeAgents * subTotal) / total));
      activeMain = Math.min(mainTotal, Math.max(0, stats.activeAgents - activeSub));
    }

    let maxCoordinatorChildren = 0;
    if (agents) {
      const childSetByParent = new Map<string, Set<string>>();
      const addChild = (parentId: string, childId: string) => {
        if (parentId === childId) return;
        const set = childSetByParent.get(parentId) ?? new Set<string>();
        set.add(childId);
        childSetByParent.set(parentId, set);
      };
      for (const a of agents) {
        for (const subId of a.subagentIds ?? []) {
          addChild(a.id, subId);
        }
        if (a.parentId) {
          addChild(a.parentId, a.id);
        }
      }
      for (const set of childSetByParent.values()) {
        if (set.size > maxCoordinatorChildren) maxCoordinatorChildren = set.size;
      }
    }

    const fanOutFactor =
      stats.maxParallelFanOut ??
      (maxCoordinatorChildren > 0
        ? maxCoordinatorChildren
        : mainTotal > 0 && subTotal > 0
          ? Number((subTotal / mainTotal).toFixed(1))
          : 0);

    let inTok = inputTokensProp ?? stats.inputTokens ?? 0;
    let outTok = outputTokensProp ?? stats.outputTokens ?? 0;
    if (inTok === 0 && outTok === 0 && agentStates) {
      for (const st of Object.values(agentStates)) {
        inTok += st.inputTokens ?? 0;
        outTok += st.outputTokens ?? 0;
      }
    }
    const splitSum = inTok + outTok;
    const hasTokenSplit = splitSum > 0;
    const inPct = hasTokenSplit ? Math.round((inTok / splitSum) * 100) : 0;
    const outPct = hasTokenSplit ? 100 - inPct : 0;

    return {
      mainTotal,
      subTotal,
      activeMain,
      activeSub,
      fanOutFactor,
      inTok,
      outTok,
      hasTokenSplit,
      inPct,
      outPct,
    };
  }, [stats, agents, agentStates, inputTokensProp, outputTokensProp]);

  const items = [
    { label: 'Sessions', value: stats.totalAgents, icon: '[]', color: 'var(--accent-primary)' },
    { label: 'Primary', value: derived.mainTotal, icon: '👑', color: 'var(--accent-primary)' },
    { label: 'Subagents', value: derived.subTotal, icon: '🛰️', color: 'var(--accent-warning)' },
    { label: 'Active', value: stats.activeAgents, icon: '⚡', color: 'var(--accent-success)' },
    { label: 'Tokens', value: stats.totalTokens, icon: '🪙', color: 'var(--accent-warning)', format: formatTokens },
    { label: 'Broadcasts', value: stats.totalBroadcasts ?? 0, icon: '📡', color: 'var(--accent-success)' },
    { label: 'Failed', value: stats.failedTasks, icon: '⚠️', color: 'var(--accent-danger)' },
  ];

  const totalActiveDenom = Math.max(1, derived.activeMain + derived.activeSub);
  const activeMainSharePct =
    derived.activeMain + derived.activeSub > 0
      ? Math.round((derived.activeMain / totalActiveDenom) * 100)
      : derived.mainTotal + derived.subTotal > 0
        ? Math.round((derived.mainTotal / (derived.mainTotal + derived.subTotal)) * 100)
        : 100;

  return (
    <div data-testid="system-stats" className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex flex-col items-center gap-1 rounded-xl px-3 py-3 transition-all hover:scale-105"
            style={{
              backgroundColor: 'var(--bg-card)',
              border: '1px solid var(--border)',
            }}
          >
            <span className="text-base font-mono">{item.icon}</span>
            <span className="text-lg" style={{ color: item.color }}>
              <AnimatedNumber value={item.value} format={item.format} />
            </span>
            <span
              className="text-[10px] font-mono uppercase tracking-wider text-center"
              style={{ color: 'var(--text-secondary)' }}
            >
              {item.label}
            </span>
          </div>
        ))}
      </div>

      {/* Multi-Agent Telemetry Strip: Active Ratio, Parallel Fan-Out & Token Split */}
      <div
        className="grid grid-cols-1 gap-2.5 rounded-xl p-3 sm:grid-cols-3"
        style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
      >
        {/* 1. Main vs Subagent Active Ratio */}
        <div data-testid="stats-main-sub-ratio" className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span style={{ color: 'var(--text-secondary)' }}>MAIN : SUB ACTIVE</span>
            <span style={{ color: 'var(--text-primary)' }}>
              {derived.activeMain}/{derived.mainTotal}P · {derived.activeSub}/{derived.subTotal}S
            </span>
          </div>
          <div
            className="flex h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--border)' }}
          >
            <div
              style={{
                width: `${activeMainSharePct}%`,
                backgroundColor: 'var(--accent-primary)',
              }}
            />
            <div
              style={{
                width: `${100 - activeMainSharePct}%`,
                backgroundColor: 'var(--accent-warning)',
              }}
            />
          </div>
        </div>

        {/* 2. Parallel Fan-Out Indicator */}
        <div
          data-testid="stats-fanout-indicator"
          className="flex items-center justify-between rounded-lg px-2.5 py-1.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            🔀 PARALLEL FAN-OUT
          </span>
          <span
            className="text-xs font-mono font-semibold"
            style={{
              color:
                derived.fanOutFactor > 0
                  ? 'var(--accent-warning)'
                  : 'var(--text-secondary)',
            }}
          >
            {derived.fanOutFactor > 0 ? `${derived.fanOutFactor}x width` : '1x serial'}
          </span>
        </div>

        {/* 3. Input / Output Token Split */}
        <div data-testid="stats-token-split" className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono">
            <span style={{ color: 'var(--text-secondary)' }}>PROMPT / OUTPUT</span>
            <span style={{ color: 'var(--text-primary)' }}>
              {derived.hasTokenSplit
                ? `${formatTokens(derived.inTok)} (${derived.inPct}%) / ${formatTokens(derived.outTok)} (${derived.outPct}%)`
                : `${formatTokens(stats.totalTokens)} total`}
            </span>
          </div>
          <div
            className="flex h-1.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: 'var(--border)' }}
          >
            {derived.hasTokenSplit ? (
              <>
                <div
                  style={{
                    width: `${derived.inPct}%`,
                    backgroundColor: 'var(--accent-primary)',
                  }}
                />
                <div
                  style={{
                    width: `${derived.outPct}%`,
                    backgroundColor: 'var(--accent-success)',
                  }}
                />
              </>
            ) : (
              <div
                style={{
                  width: stats.totalTokens > 0 ? '100%' : '0%',
                  backgroundColor: 'var(--accent-warning)',
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SystemStats;
