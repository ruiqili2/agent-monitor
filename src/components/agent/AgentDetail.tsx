// ============================================================================
// AgentDetail — Rich Agent Inspector with LiveIntentBadge, Lineage & Context Radar
// ============================================================================

'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import { BEHAVIOR_INFO, formatTokens, formatUptime } from '@/lib/state-mapper';
import StatusBadge from '@/components/shared/StatusBadge';
import { LiveIntentBadge } from '@/components/trace/LiveIntentBadge';
import { ContextWindowRadar } from '@/components/usage/ContextWindowRadar';
import {
  resolveAgentLineage,
  resolveChildSubagents,
} from '@/components/inspector/AgentSubtreeDrawer';
import { deriveCardExecutionIntent } from '@/components/dashboard/AgentCard';
import { isAgentActiveState } from '@/components/dashboard/AgentGrid';
import {
  calculatePromptCacheEconomics,
  formatUsd,
  resolveModelPricing,
} from '@/lib/usage-economics';
import { drawAgent } from '@/sprites/characters';

export interface AgentDetailProps {
  agent: AgentConfig;
  state: AgentDashboardState | undefined;
  onChatClick: () => void;
  allAgents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  onCompactAgent?: (agentId: string) => void;
  onInspectSubtree?: () => void;
}

function LargePixelAvatar({ agent }: { agent: AgentConfig }) {
  const size = 80;
  const canvasRef = (canvas: HTMLCanvasElement | null) => {
    if (!canvas) return;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = false;
      drawAgent(ctx, size / 2, size / 2 + 12, 'stand', 's', 0, agent.avatar, agent.color, '');
    } catch {
      // Headless / jsdom environments do not implement canvas 2d context
    }
  };

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      className="rounded-xl shrink-0"
      style={{
        imageRendering: 'pixelated',
        backgroundColor: `${agent.color}15`,
        border: `2px solid ${agent.color}40`,
      }}
    />
  );
}

function DetailStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div>
      <span className="text-[10px] font-mono block" style={{ color: 'var(--text-secondary)' }}>
        {label}
      </span>
      <span className="font-pixel text-sm" style={{ color }}>
        {value}
      </span>
    </div>
  );
}

export function AgentDetail({
  agent,
  state,
  onChatClick,
  allAgents,
  agentStates,
  onCompactAgent,
  onInspectSubtree,
}: AgentDetailProps) {
  const behavior = state?.behavior ?? 'idle';
  const info = BEHAVIOR_INFO[behavior] ?? BEHAVIOR_INFO.idle;

  const effectiveAgents = useMemo(
    () => (allAgents && allAgents.length > 0 ? allAgents : [agent]),
    [allAgents, agent],
  );

  const effectiveStates = useMemo(() => {
    if (agentStates) return agentStates;
    return state ? { [agent.id]: state } : {};
  }, [agentStates, agent.id, state]);

  const lineageChain = useMemo(
    () => resolveAgentLineage(agent, effectiveAgents),
    [agent, effectiveAgents],
  );

  const childSubagents = useMemo(
    () => resolveChildSubagents(agent, effectiveAgents, effectiveStates),
    [agent, effectiveAgents, effectiveStates],
  );

  const activeSubagentCount = useMemo(
    () =>
      childSubagents.filter((child) => isAgentActiveState(effectiveStates[child.agent.id]))
        .length,
    [childSubagents, effectiveStates],
  );

  const intent = useMemo(
    () => deriveCardExecutionIntent(agent, state, activeSubagentCount),
    [agent, state, activeSubagentCount],
  );

  const pricing = useMemo(
    () => resolveModelPricing(agent.model, agent.modelProvider),
    [agent.model, agent.modelProvider],
  );

  const estCostUsd = useMemo(() => {
    const reportedIn = state?.inputTokens ?? 0;
    const reportedOut = state?.outputTokens ?? 0;
    const total = state?.totalTokens ?? 0;
    const hasSplit = reportedIn > 0 || reportedOut > 0;
    const inTokens = hasSplit ? reportedIn : Math.round(total * 0.75);
    const outTokens = hasSplit ? reportedOut : Math.max(0, total - inTokens);
    return calculatePromptCacheEconomics({
      inputTokens: inTokens,
      outputTokens: outTokens,
      model: agent.model,
      modelProvider: agent.modelProvider,
    }).actualCostUsd;
  }, [state?.inputTokens, state?.outputTokens, state?.totalTokens, agent.model, agent.modelProvider]);

  const isSubagent = Boolean(agent.isSubagent || agent.parentId);
  const depth = Math.max(1, agent.depth ?? Math.max(1, lineageChain.length - 1));
  const subagentCount = Math.max(agent.subagentIds?.length ?? 0, childSubagents.length);
  const branchLabel = isSubagent
    ? `Subagent L${depth}${agent.parentId ? ` of ${agent.parentId}` : ''}`
    : `${subagentCount} subagent${subagentCount === 1 ? '' : 's'}`;

  const scopedStates = useMemo(
    () => (state ? { [agent.id]: state } : {}),
    [agent.id, state],
  );

  return (
    <div className="space-y-5">
      <div
        data-testid="agent-detail-panel"
        className="rounded-xl p-6"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: `1px solid ${info.neonColor}30`,
        }}
      >
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <LargePixelAvatar agent={agent} />

          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <h1 className="font-pixel text-xl" style={{ color: 'var(--text-primary)' }}>
                {agent.name}
              </h1>
              <span className="text-xl">{agent.emoji}</span>
              {isSubagent ? (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded border"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--accent-warning) 18%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--accent-warning) 40%, transparent)',
                    color: 'var(--accent-warning)',
                  }}
                >
                  🛰️ Subagent · L{depth}
                </span>
              ) : subagentCount > 0 ? (
                <span
                  className="text-[11px] font-mono px-2 py-0.5 rounded border"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--accent-success) 18%, transparent)',
                    borderColor: 'color-mix(in srgb, var(--accent-success) 40%, transparent)',
                    color: 'var(--accent-success)',
                  }}
                >
                  👑 Coordinator · {subagentCount} subagent{subagentCount === 1 ? '' : 's'}
                </span>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2 mb-4">
              <StatusBadge behavior={behavior} size="lg" />
              <span
                className="rounded-lg px-2.5 py-1 text-xs font-mono border"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  borderColor: 'var(--border)',
                  color: 'var(--accent-primary)',
                }}
              >
                {agent.modelProvider ? `${agent.modelProvider}/` : ''}
                {agent.model ?? pricing.displayName}
              </span>
              <span
                className="rounded-lg px-2.5 py-1 text-xs font-mono font-semibold border"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  borderColor: 'var(--border)',
                  color: pricing.isLocalZeroCost
                    ? 'var(--accent-success)'
                    : 'var(--accent-warning)',
                }}
              >
                {pricing.isLocalZeroCost
                  ? 'Est. $0.00 (local)'
                  : `Est. ${formatUsd(estCostUsd)}`}
              </span>
            </div>

            {/* Expanded LiveIntentBadge */}
            <div className="mb-4">
              <LiveIntentBadge
                intent={intent}
                mode="expanded"
                startedAt={
                  state?.currentTask?.status === 'active'
                    ? state.currentTask.startedAt
                    : null
                }
              />
            </div>

            {state?.statusSummary && state.statusSummary !== intent.headline && (
              <p className="mt-2 text-sm leading-6" style={{ color: 'var(--text-primary)' }}>
                {state.statusSummary}
              </p>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
              <DetailStat
                label="UPTIME"
                value={formatUptime(Math.floor((state?.uptime ?? 0) / 1000))}
                color="var(--accent-primary)"
              />
              <DetailStat
                label="TOTAL TOKENS"
                value={
                  state?.usageKnown === false
                    ? 'unknown'
                    : formatTokens(state?.totalTokens ?? 0)
                }
                color="var(--accent-warning)"
              />
              <DetailStat
                label="INPUT / OUTPUT"
                value={
                  state?.usageKnown === false
                    ? 'unknown / unknown'
                    : `${formatTokens(state?.inputTokens ?? 0)} / ${formatTokens(state?.outputTokens ?? 0)}`
                }
                color="var(--accent-success)"
              />
              <DetailStat label="BRANCH" value={branchLabel} color="var(--accent-success)" />
            </div>

            {/* Parent / Child Lineage Section */}
            <div
              data-testid="agent-detail-lineage"
              className="mt-5 rounded-xl p-4 space-y-3"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[10px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  🌳 SUBTREE LINEAGE
                </span>
                {onInspectSubtree && (
                  <button
                    type="button"
                    onClick={onInspectSubtree}
                    className="text-[11px] font-mono underline cursor-pointer"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Open Subtree Drawer →
                  </button>
                )}
              </div>

              {/* Ancestor Breadcrumb Trail */}
              {lineageChain.length > 1 && (
                <div
                  data-testid="agent-lineage-ancestors"
                  className="flex flex-wrap items-center gap-1.5 text-xs font-mono"
                >
                  <span style={{ color: 'var(--text-secondary)' }}>Ancestry:</span>
                  {lineageChain.map((node, idx) => {
                    const isSelf = node.id === agent.id;
                    return (
                      <span key={node.id} className="inline-flex items-center gap-1.5">
                        {idx > 0 && <span style={{ color: 'var(--text-secondary)' }}>→</span>}
                        {isSelf ? (
                          <span
                            className="rounded px-2 py-0.5 font-semibold"
                            style={{
                              backgroundColor: 'var(--bg-primary)',
                              color: 'var(--accent-primary)',
                              border: '1px solid var(--accent-primary)',
                            }}
                          >
                            {node.emoji} {node.name}
                          </span>
                        ) : (
                          <Link
                            href={`/agent/${node.id}`}
                            data-testid={`lineage-link-${node.id}`}
                            className="rounded px-2 py-0.5 border transition-colors hover:brightness-110"
                            style={{
                              backgroundColor: 'var(--bg-primary)',
                              borderColor: 'var(--border)',
                              color: 'var(--text-primary)',
                            }}
                          >
                            {node.emoji} {node.name}
                          </Link>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}

              {/* Direct Child Subagents */}
              {childSubagents.length > 0 ? (
                <div data-testid="agent-lineage-children" className="space-y-1.5">
                  <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Spawned Subagents ({childSubagents.length}):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {childSubagents.map((child) => (
                      <Link
                        key={child.agent.id}
                        href={`/agent/${child.agent.id}`}
                        data-testid={`child-subagent-link-${child.agent.id}`}
                        className="flex items-center justify-between gap-2 rounded-lg p-2 border transition-colors hover:brightness-110"
                        style={{
                          backgroundColor: 'var(--bg-primary)',
                          borderColor: 'var(--border)',
                        }}
                      >
                        <div className="min-w-0">
                          <div
                            className="text-xs font-mono font-semibold truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {child.agent.emoji} {child.agent.name}
                          </div>
                          <div
                            className="text-[10px] font-mono truncate"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {child.behaviorEmoji} {child.behaviorLabel}
                            {child.toolName ? ` · ${child.toolName}` : ''}
                          </div>
                        </div>
                        <span
                          className="shrink-0 text-[10px] font-mono px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: 'var(--bg-secondary)',
                            color: 'var(--accent-warning)',
                          }}
                        >
                          {child.usageKnown ? `${child.tokenSharePercent}% tok` : '—'}
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              ) : (
                lineageChain.length <= 1 && (
                  <div className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Standalone primary session — no parent coordinator or spawned subagents.
                  </div>
                )
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
              <div
                className="rounded-xl p-4"
                style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
              >
                <div className="text-[10px] font-mono mb-2" style={{ color: 'var(--text-secondary)' }}>
                  SESSION
                </div>
                <div className="space-y-1 text-xs" style={{ color: 'var(--text-primary)' }}>
                  <div>{agent.sessionKind ?? 'unknown'} session</div>
                  <div>
                    {agent.modelProvider ? `${agent.modelProvider}/` : ''}
                    {agent.model ?? 'unknown'}
                  </div>
                  <div>{agent.channel ?? 'default channel'}</div>
                  <div>{agent.sendPolicy ?? 'unknown'} send policy</div>
                </div>
              </div>

              <div
                className="rounded-xl p-4"
                style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
              >
                <div className="text-[10px] font-mono mb-2" style={{ color: 'var(--text-secondary)' }}>
                  LIVE EXECUTION
                </div>
                <div className="space-y-1 text-xs" style={{ color: 'var(--text-primary)' }}>
                  <div>
                    {state?.toolName
                      ? `Tool: ${state.toolName}${state.toolPhase ? ` (${state.toolPhase})` : ''}`
                      : 'No active tool'}
                  </div>
                  <div>{state?.streamType ? `Stream: ${state.streamType}` : 'No live stream event'}</div>
                  <div>{state?.lastRunId ? `Run: ${state.lastRunId}` : 'Run ID unavailable'}</div>
                  <div>
                    {agent.reasoningLevel
                      ? `Reasoning: ${agent.reasoningLevel}`
                      : 'Reasoning level unavailable'}
                  </div>
                </div>
              </div>
            </div>

            {agent.lastMessagePreview && (
              <div
                className="mt-4 rounded-xl p-4 text-xs leading-5"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                {agent.lastMessagePreview}
              </div>
            )}
          </div>

          <div className="flex flex-wrap lg:flex-col gap-2 shrink-0">
            <button
              type="button"
              onClick={onChatClick}
              className="px-4 py-2 rounded-lg text-sm font-mono transition-colors hover:opacity-80 cursor-pointer"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--accent-primary) 18%, transparent)',
                color: 'var(--accent-primary)',
                border: '1px solid color-mix(in srgb, var(--accent-primary) 40%, transparent)',
              }}
            >
              💬 Open Chat
            </button>
            {onInspectSubtree && (
              <button
                type="button"
                onClick={onInspectSubtree}
                className="px-4 py-2 rounded-lg text-sm font-mono transition-colors hover:opacity-80 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              >
                🌳 Subtree
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Scoped Context Window Saturation Radar for this Agent */}
      <ContextWindowRadar
        agents={[agent]}
        agentStates={scopedStates}
        onCompactAgent={onCompactAgent}
      />
    </div>
  );
}

export default AgentDetail;
