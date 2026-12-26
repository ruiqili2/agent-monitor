// ============================================================================
// AgentCard — Semantic Multi-Agent Status, Hierarchy, Context & Cost Card
// ============================================================================

'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import type { AgentAvatar, AgentConfig, AgentDashboardState } from '@/lib/types';
import { AVATAR_OPTIONS, AGENT_COLOR_PALETTE } from '@/lib/config';
import { BEHAVIOR_INFO, formatRelativeTime } from '@/lib/state-mapper';
import StatusBadge from '@/components/shared/StatusBadge';
import { LiveIntentBadge } from '@/components/trace/LiveIntentBadge';
import {
  classifyDashboardAgentIntent,
  type ExecutionIntent,
  type ExecutionIntentInput,
} from '@/lib/execution-taxonomy';
import {
  calculatePromptCacheEconomics,
  evaluateContextHealth,
  formatCompactTokens,
  formatUsd,
  resolveModelPricing,
  type ContextHealth,
  type ContextHealthTier,
} from '@/lib/usage-economics';
import { drawAgent } from '@/sprites/characters';

export interface AgentCardProps {
  agent: AgentConfig;
  state: AgentDashboardState | undefined;
  onChatClick: (agentId: string) => void;
  onRestart?: (agentId: string) => void;
  onUpdateAgent?: (agentId: string, patch: Partial<AgentConfig>) => void;
  onInspectAgent?: (agentId: string) => void;
  activeSubagentCount?: number;
  subagentCount?: number;
  parentAgent?: AgentConfig | null;
  compact?: boolean;
}

type ExtendedDashboardState = AgentDashboardState & {
  agentEventData?: Record<string, unknown> | null;
  chatStatus?: string | null;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  intent?: ExecutionIntent | null;
};

const SHELL_TOOL_NAMES = new Set([
  'bash',
  'sh',
  'zsh',
  'powershell',
  'pwsh',
  'cmd',
  'exec',
  'terminal',
  'run_command',
  'run_terminal_cmd',
]);

const FILE_PATH_EXTRACT_RE =
  /(?:^|\s|['"`])((?:[\w.-]+[\\/])+[\w.-]+\.[a-z0-9]{1,8}|[\w.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|json|md|yml|yaml|sql|css|html))(?:$|\s|['"`,:;)])/i;

/**
 * Derive rich semantic `ExecutionIntent` for an agent card using `classifyDashboardAgentIntent`
 * while extracting file/command targets from `statusSummary` or `currentTask` when raw event
 * payloads are omitted.
 */
export function deriveCardExecutionIntent(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  activeSubagentCount = 0,
): ExecutionIntent {
  const extState = state as ExtendedDashboardState | undefined;
  if (extState?.intent) {
    return extState.intent;
  }

  const overrides: Partial<ExecutionIntentInput> = {};

  if (extState?.agentEventData) {
    overrides.agentEventData = extState.agentEventData;
  } else if (state) {
    const summaryText = (state.statusSummary ?? state.currentTask?.title ?? '').trim();
    const synthesized: Record<string, unknown> = {};

    if (summaryText) {
      const pathMatch = summaryText.match(FILE_PATH_EXTRACT_RE);
      if (pathMatch?.[1]) {
        synthesized.path = pathMatch[1];
      }

      const normalizedTool = (state.toolName ?? '').trim().toLowerCase();
      if (SHELL_TOOL_NAMES.has(normalizedTool)) {
        const cleanedCmd = summaryText.replace(/^(?:running|executing)\s+/i, '').trim();
        if (cleanedCmd) {
          synthesized.command = cleanedCmd;
        }
      }
    }

    if (Object.keys(synthesized).length > 0) {
      overrides.agentEventData = synthesized;
    }
  }

  if (extState?.chatStatus) {
    overrides.chatStatus = extState.chatStatus;
  }

  // Enrich legacy/demo behavior states when no explicit tool or streamType is present
  if (state && !state.toolName && !state.streamType && activeSubagentCount === 0) {
    const summaryFallback = state.statusSummary ?? state.currentTask?.title ?? null;
    if (state.behavior === 'panicking') {
      overrides.agentStatus = 'error';
    } else if (state.behavior === 'thinking') {
      overrides.agentStatus = 'thinking';
    } else if (state.behavior === 'reporting') {
      overrides.chatStatus = overrides.chatStatus ?? 'final';
    } else if (
      state.behavior === 'working' ||
      state.behavior === 'researching' ||
      state.behavior === 'debugging' ||
      state.behavior === 'deploying' ||
      state.behavior === 'receiving_task' ||
      state.behavior === 'meeting'
    ) {
      overrides.agentStatus = state.behavior;
      if (summaryFallback) {
        overrides.statusSummary = summaryFallback;
      }
    }
  }

  return classifyDashboardAgentIntent(agent, state, activeSubagentCount, overrides);
}

function PixelAvatar({ agent, size = 48 }: { agent: AgentConfig; size?: number }) {
  const canvasRef = (canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      drawAgent(ctx, size / 2, size / 2 + 8, 'stand', 's', 0, agent.avatar, agent.color, '');
    } catch {
      // Headless / jsdom environments do not implement canvas 2d context
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className="rounded-lg shrink-0"
      style={{
        imageRendering: 'pixelated',
        backgroundColor: `${agent.color}15`,
        border: `1px solid ${agent.color}30`,
      }}
    />
  );
}

const CONTEXT_TIER_STYLE: Record<
  ContextHealthTier,
  { color: string; badge: string | null }
> = {
  healthy: { color: 'var(--accent-success)', badge: null },
  elevated: { color: 'var(--accent-warning)', badge: 'Elevated' },
  compaction_imminent: { color: '#FF9800', badge: 'Compact soon' },
  critical_overflow: { color: 'var(--accent-danger)', badge: '⚠️ Compact now' },
};

function ContextSaturationBar({ health }: { health: ContextHealth }) {
  const pct = Math.min(100, Math.max(0, Math.round(health.fillPct)));
  const styleMeta = CONTEXT_TIER_STYLE[health.status];

  return (
    <div data-testid="context-saturation-bar" data-status={health.status} className="w-full space-y-1">
      <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
        <span style={{ color: 'var(--text-secondary)' }}>
          Context{' '}
          <span style={{ color: 'var(--text-primary)' }}>
            {formatCompactTokens(health.contextTokens)}
          </span>
          /{formatCompactTokens(health.maxContextTokens)}
        </span>
        <div className="flex items-center gap-1.5">
          {styleMeta.badge && (
            <span
              data-testid="context-compaction-badge"
              className="rounded px-1 py-0.2 text-[9px] font-semibold"
              style={{
                backgroundColor: `color-mix(in srgb, ${styleMeta.color} 18%, transparent)`,
                color: styleMeta.color,
              }}
            >
              {styleMeta.badge}
            </span>
          )}
          <span className="font-semibold tabular-nums" style={{ color: styleMeta.color }}>
            {pct}%
          </span>
        </div>
      </div>

      <div
        className="h-1.5 w-full rounded-full overflow-hidden"
        style={{ backgroundColor: 'var(--border)' }}
      >
        <div
          data-testid="context-saturation-fill"
          className="h-full rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, backgroundColor: styleMeta.color }}
        />
      </div>
    </div>
  );
}

function AgentQuickEditor({
  agent,
  onUpdate,
  onClose,
}: {
  agent: AgentConfig;
  onUpdate: (patch: Partial<AgentConfig>) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="absolute inset-x-3 top-3 z-20 rounded-xl border p-3 shadow-2xl"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--accent-primary)' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
          Edit {agent.name}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-2 py-1 text-xs hover:bg-white/10"
          style={{ color: 'var(--text-secondary)' }}
        >
          ✕
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 mb-3">
        <input
          value={agent.name}
          onChange={(event) => onUpdate({ name: event.target.value })}
          placeholder="Name"
          className="rounded-lg border px-3 py-1.5 text-sm"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
        />
        <input
          value={agent.emoji}
          onChange={(event) => onUpdate({ emoji: event.target.value })}
          placeholder="Emoji"
          className="rounded-lg border px-3 py-1.5 text-sm"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
        />
      </div>

      <div className="mb-3">
        <div className="mb-1 text-xs" style={{ color: 'var(--text-secondary)' }}>Avatar</div>
        <div className="flex flex-wrap gap-1">
          {AVATAR_OPTIONS.map((avatar) => (
            <button
              key={avatar}
              type="button"
              onClick={() => onUpdate({ avatar: avatar as AgentAvatar })}
              className="rounded-md border px-2 py-1 text-xs transition-colors"
              style={agent.avatar === avatar
                ? { borderColor: 'var(--accent-primary)', color: 'var(--accent-primary)', backgroundColor: 'color-mix(in srgb, var(--accent-primary) 10%, transparent)' }
                : { borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
            >
              {avatar}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1 text-xs" style={{ color: 'var(--text-secondary)' }}>Color</div>
        <div className="flex flex-wrap gap-2">
          {AGENT_COLOR_PALETTE.map((color) => (
            <button
              key={color}
              type="button"
              onClick={() => onUpdate({ color })}
              className={`h-6 w-6 rounded-full border-2 transition-transform ${agent.color === color ? 'scale-110 border-white' : 'border-transparent'}`}
              style={{ backgroundColor: color }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AgentCard({
  agent,
  state,
  onChatClick,
  onRestart,
  onUpdateAgent,
  onInspectAgent,
  activeSubagentCount = 0,
  subagentCount: subagentCountProp,
  parentAgent,
  compact = false,
}: AgentCardProps) {
  const [, setClockTick] = useState(0);
  const [restarting, setRestarting] = useState(false);
  const [editing, setEditing] = useState(false);

  const behavior = state?.behavior ?? 'idle';
  const info = BEHAVIOR_INFO[behavior] ?? BEHAVIOR_INFO.idle;
  const isAnomaly = info.category === 'anomaly';
  const resolvedSubagentCount = Math.max(
    agent.subagentIds?.length ?? 0,
    subagentCountProp ?? 0,
  );
  const isSubagent = Boolean(agent.isSubagent || agent.parentId);
  const depth = Math.max(1, agent.depth ?? 1);

  useEffect(() => {
    const timer = setInterval(() => {
      setClockTick((n) => n + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const relativeTime = state ? formatRelativeTime(state.lastActivity) : 'unknown';

  const intent = useMemo(
    () => deriveCardExecutionIntent(agent, state, activeSubagentCount),
    [agent, state, activeSubagentCount],
  );

  const pricing = useMemo(
    () => resolveModelPricing(agent.model, agent.modelProvider),
    [agent.model, agent.modelProvider],
  );

  const contextHealth = useMemo(
    () =>
      evaluateContextHealth({
        agentId: agent.id,
        agentName: agent.name,
        agentEmoji: agent.emoji,
        isSubagent,
        model: agent.model,
        modelProvider: agent.modelProvider,
        contextTokens: state?.contextTokens,
        maxContextTokens: state?.maxContextTokens,
        totalTokens: state?.totalTokens ?? 0,
        totalTasks: state?.totalTasks,
        tokenUsage: state?.tokenUsage,
      }),
    [
      agent.id,
      agent.name,
      agent.emoji,
      agent.model,
      agent.modelProvider,
      isSubagent,
      state?.contextTokens,
      state?.maxContextTokens,
      state?.totalTokens,
      state?.totalTasks,
      state?.tokenUsage,
    ],
  );

  const tokenCostSummary = useMemo(() => {
    const extState = state as ExtendedDashboardState | undefined;
    const reportedIn = state?.inputTokens ?? 0;
    const reportedOut = state?.outputTokens ?? 0;
    const total = state?.totalTokens ?? 0;
    const hasSplit = reportedIn > 0 || reportedOut > 0;
    const effectiveInput = hasSplit ? reportedIn : Math.round(total * 0.75);
    const effectiveOutput = hasSplit ? reportedOut : Math.max(0, total - effectiveInput);

    const econ = calculatePromptCacheEconomics({
      inputTokens: effectiveInput,
      outputTokens: effectiveOutput,
      cacheReadTokens: extState?.cacheReadTokens,
      cacheWriteTokens: extState?.cacheWriteTokens,
      model: agent.model,
      modelProvider: agent.modelProvider,
    });

    return {
      inputTokens: reportedIn,
      outputTokens: reportedOut,
      hasSplit,
      totalTokens: total,
      estCostUsd: econ.actualCostUsd,
    };
  }, [state, agent.model, agent.modelProvider]);

  const modelProviderLabel = useMemo(() => {
    const rawProvider = agent.modelProvider?.trim();
    const rawModel = agent.model?.trim();
    if (rawProvider && rawModel) {
      return rawModel.toLowerCase().startsWith(`${rawProvider.toLowerCase()}/`)
        ? rawModel
        : `${rawProvider} · ${rawModel}`;
    }
    if (rawModel) {
      return pricing.provider !== 'unknown' ? `${pricing.provider} · ${rawModel}` : rawModel;
    }
    if (rawProvider) return rawProvider;
    return pricing.displayName;
  }, [agent.model, agent.modelProvider, pricing.provider, pricing.displayName]);

  const parentLabel = parentAgent
    ? `${parentAgent.emoji ? `${parentAgent.emoji} ` : ''}${parentAgent.name}`
    : agent.parentId ?? null;
  const parentIdTarget = parentAgent?.id ?? agent.parentId ?? null;

  const handleRestart = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (restarting || !onRestart) return;
    setRestarting(true);
    onRestart(agent.id);
    setTimeout(() => setRestarting(false), 3000);
  };

  const handleCardClick = () => {
    if (onInspectAgent) {
      onInspectAgent(agent.id);
    }
  };

  return (
    <div
      data-testid={`agent-card-${agent.id}`}
      onClick={handleCardClick}
      className={`group relative rounded-xl ${compact ? 'p-3' : 'p-4'} transition-all duration-300 hover:scale-[1.01] ${
        onInspectAgent ? 'cursor-pointer' : ''
      }`}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: `1px solid ${info.neonColor}30`,
        boxShadow: `0 0 20px ${info.neonColor}08`,
      }}
    >
      {/* Glow effect on hover */}
      <div
        className="absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"
        style={{
          boxShadow: `inset 0 0 30px ${info.neonColor}10, 0 0 30px ${info.neonColor}10`,
        }}
      />

      {editing && onUpdateAgent && (
        <AgentQuickEditor
          agent={agent}
          onUpdate={(patch) => onUpdateAgent(agent.id, patch)}
          onClose={() => setEditing(false)}
        />
      )}

      {/* Header: Avatar + Name + Status + Role & Model Pills */}
      <div className="flex items-start gap-3 mb-2.5">
        <PixelAvatar agent={agent} size={compact ? 40 : 48} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-pixel text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                {agent.name}
              </span>
              <span className="shrink-0">{agent.emoji}</span>
            </div>
            <StatusBadge behavior={behavior} size="sm" />
          </div>

          {/* Hierarchy Role Pills + Parent Lineage + Model/Provider Pill */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {isSubagent ? (
              <>
                <span
                  data-testid="role-pill-subagent"
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--accent-warning) 16%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--accent-warning) 38%, transparent)',
                    color: 'var(--accent-warning)',
                  }}
                >
                  🛰️ Subagent · L{depth}
                </span>
                {parentLabel && (
                  <button
                    type="button"
                    data-testid="parent-lineage-badge"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onInspectAgent && parentIdTarget) {
                        onInspectAgent(parentIdTarget);
                      }
                    }}
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border truncate max-w-[140px] ${
                      onInspectAgent && parentIdTarget ? 'hover:brightness-110 cursor-pointer' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--bg-secondary)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                    title={`Parent coordinator: ${parentLabel}`}
                  >
                    ↳ {parentLabel}
                  </button>
                )}
              </>
            ) : resolvedSubagentCount > 0 ? (
              <span
                data-testid="role-pill-coordinator"
                className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--accent-success) 16%, transparent)',
                  borderColor: 'color-mix(in srgb, var(--accent-success) 40%, transparent)',
                  color: 'var(--accent-success)',
                }}
              >
                👑 Coordinator · {resolvedSubagentCount} subagent
                {resolvedSubagentCount === 1 ? '' : 's'}
                {activeSubagentCount > 0 ? ` (${activeSubagentCount} active)` : ''}
              </span>
            ) : (
              <span
                data-testid="role-pill-standalone"
                className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-secondary)',
                }}
              >
                ⚡ Standalone
              </span>
            )}

            {(agent.model || agent.modelProvider) && (
              <span
                data-testid="model-provider-pill"
                className="text-[10px] font-mono px-1.5 py-0.5 rounded border truncate max-w-[175px]"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  borderColor: 'var(--border)',
                  color: 'var(--accent-primary)',
                }}
                title={modelProviderLabel}
              >
                {modelProviderLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Prominent Semantic LiveIntentBadge */}
      <div
        className="mb-2.5"
        onClick={(e) => {
          if (onInspectAgent) {
            e.stopPropagation();
            onInspectAgent(agent.id);
          }
        }}
      >
        <LiveIntentBadge
          intent={intent}
          mode="compact"
          startedAt={
            state?.currentTask?.status === 'active' ? state.currentTask.startedAt : null
          }
          onClick={onInspectAgent ? () => onInspectAgent(agent.id) : undefined}
          className="w-full"
        />
      </div>

      {/* Context Window Saturation + Input/Output Token Split + Est. Cost */}
      <div
        className="mb-2.5 rounded-lg p-2 space-y-1.5"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        {state?.usageKnown === false ? (
          <span className="text-[10px] font-mono block" style={{ color: 'var(--text-secondary)' }}>
            Tokens not reported
          </span>
        ) : (
          <>
            <ContextSaturationBar health={contextHealth} />
            <div
              data-testid="token-cost-row"
              className="flex items-center justify-between gap-2 pt-0.5 text-[10px] font-mono"
            >
              <span style={{ color: 'var(--text-secondary)' }}>
                {tokenCostSummary.hasSplit ? (
                  <>
                    In{' '}
                    <span style={{ color: 'var(--text-primary)' }}>
                      {formatCompactTokens(tokenCostSummary.inputTokens)}
                    </span>{' '}
                    · Out{' '}
                    <span style={{ color: 'var(--text-primary)' }}>
                      {formatCompactTokens(tokenCostSummary.outputTokens)}
                    </span>
                  </>
                ) : (
                  <>
                    Total{' '}
                    <span style={{ color: 'var(--text-primary)' }}>
                      {formatCompactTokens(tokenCostSummary.totalTokens)}
                    </span>
                  </>
                )}
              </span>

              <span
                data-testid="est-cost-pill"
                className="font-semibold tabular-nums"
                style={{
                  color: pricing.isLocalZeroCost
                    ? 'var(--accent-success)'
                    : 'var(--accent-warning)',
                }}
                title={`Pricing profile: ${pricing.displayName} ($${pricing.inputPer1M}/M in, $${pricing.outputPer1M}/M out)`}
              >
                {pricing.isLocalZeroCost
                  ? 'Est. $0.00 (local)'
                  : `Est. ${formatUsd(tokenCostSummary.estCostUsd)}`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Optional supplemental summary / last message preview */}
      {state?.statusSummary && state.statusSummary !== intent.headline && !compact && (
        <div className="mb-2">
          <p className="text-[10px] leading-4 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
            {state.statusSummary}
          </p>
        </div>
      )}

      {!state?.statusSummary && agent.lastMessagePreview && !compact && (
        <div className="mb-2">
          <p className="text-[10px] line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
            {agent.lastMessagePreview}
          </p>
        </div>
      )}

      {/* Footer: Last activity + Actions */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
          Last: {relativeTime}
        </span>
        <div className="flex items-center gap-1">
          {onInspectAgent && (
            <button
              type="button"
              data-testid="inspect-agent-btn"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onInspectAgent(agent.id);
              }}
              className="px-1.5 py-0.5 rounded text-[11px] font-mono hover:bg-white/10 transition-colors cursor-pointer"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-primary) 14%, transparent)',
                color: 'var(--accent-primary)',
                border: '1px solid color-mix(in srgb, var(--accent-primary) 35%, transparent)',
              }}
              title="Inspect Subtree & Trace"
            >
              🌳 Inspect
            </button>
          )}
          {onRestart && (
            <button
              type="button"
              onClick={handleRestart}
              disabled={restarting}
              className="p-1 rounded hover:bg-white/10 transition-colors text-sm cursor-pointer"
              title={isAnomaly ? 'Restart agent (crashed)' : 'Reset session'}
              style={isAnomaly ? { color: 'var(--accent-danger)' } : undefined}
            >
              {restarting ? '⏳' : '🔄'}
            </button>
          )}
          {onUpdateAgent && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setEditing((v) => !v);
              }}
              className="p-1 rounded hover:bg-white/10 transition-colors text-sm cursor-pointer"
              title="Edit agent"
            >
              ✏️
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onChatClick(agent.id);
            }}
            className="p-1 rounded hover:bg-white/10 transition-colors text-sm cursor-pointer"
            title="Chat with agent"
          >
            💬
          </button>
          <Link
            href={`/agent/${agent.id}`}
            onClick={(e) => e.stopPropagation()}
            className="p-1 rounded hover:bg-white/10 transition-colors text-sm"
            title="View details"
          >
            📊
          </Link>
        </div>
      </div>
    </div>
  );
}

export default AgentCard;
