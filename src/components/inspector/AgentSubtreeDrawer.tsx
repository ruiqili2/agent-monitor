'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type {
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
} from '@/lib/types';
import {
  BEHAVIOR_INFO,
  formatTokens,
  formatUptime,
  formatRelativeTime,
  summarizeExecution,
} from '@/lib/state-mapper';
import StatusBadge from '@/components/shared/StatusBadge';

// ---------------------------------------------------------------------------
// Public Types & Pure Lineage / Subtree Helpers
// ---------------------------------------------------------------------------

export interface ResolvedSubagentInfo {
  agent: AgentConfig;
  behavior: AgentBehavior;
  behaviorLabel: string;
  behaviorEmoji: string;
  behaviorColor: string;
  toolName: string | null;
  toolPhase: string | null;
  statusSummary: string;
  totalTokens: number;
  usageKnown: boolean;
  /** Share (0–100) of total tokens across sibling child subagents */
  tokenSharePercent: number;
}

export interface ContextSaturationInfo {
  contextTokens: number;
  maxContextTokens: number;
  percent: number;
  severity: 'normal' | 'elevated' | 'critical';
  isEstimated: boolean;
}

export interface AgentSubtreeDrawerProps {
  /** Selected agent ID to inspect */
  agentId?: string | null;
  /** Optional direct agent config reference (alternative to agentId) */
  agent?: AgentConfig | null;
  /** Explicit open flag; defaults to Boolean(agentId || agent) */
  isOpen?: boolean;
  /** All agents & subagents in workspace used to resolve lineage and child subagents */
  allAgents: AgentConfig[];
  /** Live dashboard state map keyed by agent ID */
  agentStates: Record<string, AgentDashboardState>;
  /** Close drawer handler */
  onClose: () => void;
  /** Select / jump inspector focus to another agent (ancestor, parent, or child) */
  onSelectAgent?: (agentId: string) => void;
  /** Open direct chat thread for an agent */
  onOpenChat?: (agentId: string) => void;
  /** Send a quick nudge / directive message to an agent */
  onSendNudge?: (agentId: string, directive: string) => void | Promise<void>;
  /** Restart an agent's session */
  onRestartSession?: (agentId: string) => void | Promise<void>;
}

const QUICK_NUDGE_PRESETS: { label: string; directive: string }[] = [
  {
    label: 'Status & Blockers',
    directive: 'Report your exact current step, active blockers, and ETA in 2 sentences.',
  },
  {
    label: 'Unblock & Proceed',
    directive: 'Make a reasonable assumption on any ambiguity and execute the next concrete step now.',
  },
  {
    label: 'Summarize Findings',
    directive: 'Synthesize your key findings so far and hand off a concise summary to your parent coordinator.',
  },
];

/**
 * Resolve full ancestor lineage from Root Coordinator → ... → Parent Agent → Current Agent.
 * Safely guards against cyclic parent references and synthesizes placeholders for missing IDs.
 */
export function resolveAgentLineage(
  targetAgentOrId: AgentConfig | string | null | undefined,
  allAgents: AgentConfig[],
): AgentConfig[] {
  if (!targetAgentOrId) return [];

  const byId = new Map(allAgents.map((a) => [a.id, a]));
  const bySessionKey = new Map(
    allAgents.filter((a) => a.sessionKey).map((a) => [a.sessionKey as string, a]),
  );

  const current: AgentConfig | undefined =
    typeof targetAgentOrId === 'string'
      ? byId.get(targetAgentOrId)
      : byId.get(targetAgentOrId.id) ?? targetAgentOrId;

  if (!current) return [];

  const findParent = (node: AgentConfig): AgentConfig | undefined => {
    if (node.parentId) {
      const found = byId.get(node.parentId);
      if (found) return found;
      return {
        id: node.parentId,
        name: node.parentId,
        emoji: '🧭',
        color: '#4FC3F7',
        avatar: 'glasses',
      };
    }
    if (node.parentSessionKey && bySessionKey.has(node.parentSessionKey)) {
      return bySessionKey.get(node.parentSessionKey);
    }
    return allAgents.find((candidate) => candidate.subagentIds?.includes(node.id));
  };

  const chain: AgentConfig[] = [current];
  const visited = new Set<string>([current.id]);

  let cursor: AgentConfig = current;
  while (true) {
    const parent = findParent(cursor);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    chain.unshift(parent);
    cursor = parent;
  }

  // If rootId is known and still not at head of chain, prepend it
  if (current.rootId && !visited.has(current.rootId)) {
    const rootNode = byId.get(current.rootId) ?? {
      id: current.rootId,
      name: current.rootId,
      emoji: '🧭',
      color: '#4FC3F7',
      avatar: 'suit',
    };
    chain.unshift(rootNode);
  }

  return chain;
}

/**
 * Resolve direct child subagents for an agent (combining `agent.subagentIds` and `parentId` links)
 * along with live status and relative token share percentages.
 */
export function resolveChildSubagents(
  agent: AgentConfig | null | undefined,
  allAgents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState> = {},
): ResolvedSubagentInfo[] {
  if (!agent) return [];

  const byId = new Map(allAgents.map((a) => [a.id, a]));
  const orderedIds: string[] = [];
  const seen = new Set<string>();

  for (const id of agent.subagentIds ?? []) {
    if (id !== agent.id && !seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  for (const candidate of allAgents) {
    if (candidate.parentId === agent.id && candidate.id !== agent.id && !seen.has(candidate.id)) {
      seen.add(candidate.id);
      orderedIds.push(candidate.id);
    }
  }

  const rawChildren = orderedIds.map((childId) => {
    const childConfig: AgentConfig =
      byId.get(childId) ?? {
        id: childId,
        name: childId,
        emoji: '🤖',
        color: '#66BB6A',
        avatar: 'robot',
        isSubagent: true,
        parentId: agent.id,
      };
    const state = agentStates[childId];
    const behavior: AgentBehavior = state?.behavior ?? 'idle';
    const info = BEHAVIOR_INFO[behavior] ?? BEHAVIOR_INFO.idle;
    const totalTokens = state?.usageKnown === false ? 0 : Math.max(0, state?.totalTokens ?? 0);

    return {
      agent: childConfig,
      behavior,
      behaviorLabel: info.label,
      behaviorEmoji: info.emoji,
      behaviorColor: info.neonColor,
      toolName: state?.toolName ?? null,
      toolPhase: state?.toolPhase ?? null,
      statusSummary:
        state?.statusSummary ??
        summarizeExecution({
          behavior,
          isSubagent: true,
        }),
      totalTokens,
      usageKnown: state?.usageKnown !== false,
    };
  });

  const totalSiblingTokens = rawChildren.reduce((sum, c) => sum + c.totalTokens, 0);

  return rawChildren.map((child) => ({
    ...child,
    tokenSharePercent:
      totalSiblingTokens > 0
        ? Math.round((child.totalTokens / totalSiblingTokens) * 100)
        : 0,
  }));
}

/**
 * Compute context window saturation gauge metrics for an agent.
 */
export function computeContextSaturation(
  state?: AgentDashboardState,
): ContextSaturationInfo {
  const hasExplicitMax =
    typeof state?.maxContextTokens === 'number' && state.maxContextTokens > 0;
  const maxContextTokens = hasExplicitMax ? (state!.maxContextTokens as number) : 128000;
  const contextTokens = Math.max(
    0,
    state?.contextTokens ?? state?.inputTokens ?? 0,
  );
  const rawPercent = maxContextTokens > 0 ? (contextTokens / maxContextTokens) * 100 : 0;
  const percent = Math.min(100, Math.max(0, Math.round(rawPercent)));

  const severity: ContextSaturationInfo['severity'] =
    percent >= 85 ? 'critical' : percent >= 65 ? 'elevated' : 'normal';

  return {
    contextTokens,
    maxContextTokens,
    percent,
    severity,
    isEstimated: !hasExplicitMax,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function AgentSubtreeDrawer({
  agentId,
  agent: agentProp,
  isOpen,
  allAgents,
  agentStates,
  onClose,
  onSelectAgent,
  onOpenChat,
  onSendNudge,
  onRestartSession,
}: AgentSubtreeDrawerProps) {
  const [nudgeText, setNudgeText] = useState('');
  const [lastNudgeSent, setLastNudgeSent] = useState<string | null>(null);
  const [logSearchQuery, setLogSearchQuery] = useState('');
  const [historyTab, setHistoryTab] = useState<'all' | 'tasks' | 'logs'>('all');

  const currentAgent = useMemo<AgentConfig | null>(() => {
    if (agentProp) return agentProp;
    if (!agentId) return null;
    return allAgents.find((a) => a.id === agentId) ?? null;
  }, [agentProp, agentId, allAgents]);

  const effectiveOpen = isOpen !== undefined ? isOpen : Boolean(currentAgent);

  // Reset transient feedback when switching inspected agent
  useEffect(() => {
    setLastNudgeSent(null);
  }, [currentAgent?.id]);

  // Escape key closes drawer
  useEffect(() => {
    if (!effectiveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveOpen, onClose]);

  const lineage = useMemo(
    () => resolveAgentLineage(currentAgent, allAgents),
    [currentAgent, allAgents],
  );

  const childSubagents = useMemo(
    () => resolveChildSubagents(currentAgent, allAgents, agentStates),
    [currentAgent, allAgents, agentStates],
  );

  const currentState = currentAgent ? agentStates[currentAgent.id] : undefined;
  const behavior: AgentBehavior = currentState?.behavior ?? 'idle';
  const behaviorInfo = BEHAVIOR_INFO[behavior] ?? BEHAVIOR_INFO.idle;

  // Token input / output split (fallback to summing tokenUsage history if needed)
  const tokenBreakdown = useMemo(() => {
    const usageArr = currentState?.tokenUsage ?? [];
    const fallbackInput = usageArr.reduce((sum, u) => sum + u.input, 0);
    const fallbackOutput = usageArr.reduce((sum, u) => sum + u.output, 0);

    const input = currentState?.inputTokens ?? fallbackInput;
    const output = currentState?.outputTokens ?? fallbackOutput;
    const total = currentState?.totalTokens ?? input + output;
    const denom = input + output;
    const inputPct = denom > 0 ? Math.round((input / denom) * 100) : 0;
    const outputPct = denom > 0 ? 100 - inputPct : 0;

    return {
      input,
      output,
      total,
      inputPct,
      outputPct,
      usageKnown: currentState?.usageKnown !== false,
    };
  }, [currentState]);

  const saturation = useMemo(
    () => computeContextSaturation(currentState),
    [currentState],
  );

  // Filtered tasks & session logs
  const allTasks = useMemo<AgentTask[]>(() => {
    if (!currentState) return [];
    return currentState.currentTask
      ? [currentState.currentTask, ...currentState.taskHistory]
      : [...currentState.taskHistory];
  }, [currentState]);

  const filteredTasks = useMemo(() => {
    const q = logSearchQuery.trim().toLowerCase();
    if (!q) return allTasks;
    return allTasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q),
    );
  }, [allTasks, logSearchQuery]);

  const filteredLogs = useMemo(() => {
    const logs = currentState?.sessionLog ?? [];
    const q = logSearchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((entry) => entry.toLowerCase().includes(q));
  }, [currentState?.sessionLog, logSearchQuery]);

  const parentAgent = lineage.length >= 2 ? lineage[lineage.length - 2] : null;
  const firstChildAgent = childSubagents.length > 0 ? childSubagents[0].agent : null;

  const handleSendQuickNudge = useCallback(
    (directiveToSend: string) => {
      const trimmed = directiveToSend.trim();
      if (!currentAgent || !trimmed) return;
      void onSendNudge?.(currentAgent.id, trimmed);
      setLastNudgeSent(trimmed);
      setNudgeText('');
    },
    [currentAgent, onSendNudge],
  );

  if (!effectiveOpen || !currentAgent) return null;

  const effectiveSummary =
    currentState?.statusSummary ??
    summarizeExecution({
      behavior,
      isSubagent: Boolean(currentAgent.isSubagent || parentAgent),
    });

  const lastMessagePreview =
    currentState?.lastMessagePreview ?? currentAgent.lastMessagePreview ?? null;
  const reasoningLevel =
    currentState?.reasoningLevel ?? currentAgent.reasoningLevel ?? 'standard';
  const thinkingLevel =
    currentState?.thinkingLevel ?? currentAgent.thinkingLevel ?? 'default';
  const sendPolicy =
    currentState?.sendPolicy ?? currentAgent.sendPolicy ?? 'unknown';

  const saturationColor =
    saturation.severity === 'critical'
      ? 'var(--accent-danger)'
      : saturation.severity === 'elevated'
        ? 'var(--accent-warning)'
        : 'var(--accent-success)';

  const subtreeTotalTokens =
    tokenBreakdown.total +
    childSubagents.reduce((sum, child) => sum + child.totalTokens, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`Agent Subtree Inspector: ${currentAgent.name}`}
    >
      {/* Backdrop */}
      <div
        data-testid="inspector-drawer-backdrop"
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Slide-over Panel */}
      <aside className="relative z-10 w-full max-w-xl h-full bg-[var(--bg-primary)] border-l border-[var(--border)] shadow-2xl flex flex-col animate-slide-in overflow-hidden">
        {/* Drawer Header */}
        <div
          className="px-5 py-4 border-b border-[var(--border)] flex items-start justify-between gap-3"
          style={{ backgroundColor: 'var(--bg-secondary)' }}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-2xl flex-shrink-0"
              style={{
                backgroundColor: `${currentAgent.color || '#4FC3F7'}20`,
                border: `1px solid ${currentAgent.color || '#4FC3F7'}50`,
              }}
            >
              {currentAgent.emoji || '🤖'}
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-[var(--text-primary)] truncate">
                  {currentAgent.name}
                </h2>
                <span
                  className="text-[10px] font-mono px-2 py-0.5 rounded uppercase"
                  style={{
                    backgroundColor:
                      currentAgent.isSubagent || parentAgent
                        ? 'rgba(255, 202, 40, 0.16)'
                        : 'rgba(79, 195, 247, 0.16)',
                    color:
                      currentAgent.isSubagent || parentAgent
                        ? 'var(--accent-warning)'
                        : 'var(--accent-primary)',
                  }}
                >
                  {currentAgent.isSubagent || parentAgent
                    ? `Subagent · Depth ${currentAgent.depth ?? lineage.length - 1}`
                    : 'Root Coordinator'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-1.5">
                <StatusBadge behavior={behavior} size="sm" />
                <span className="text-xs font-mono text-[var(--text-secondary)]">
                  {currentAgent.modelProvider ? `${currentAgent.modelProvider}/` : ''}
                  {currentAgent.model ?? 'default-model'}
                </span>
                <span className="text-xs font-mono text-[var(--text-secondary)]">
                  · Uptime {formatUptime(Math.floor((currentState?.uptime ?? 0) / 1000))}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/10 transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Scrollable Inspector Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* 1. Lineage Breadcrumb */}
          <section
            aria-label="Agent lineage"
            className="rounded-xl p-4 bg-[var(--bg-card)] border border-[var(--border)]"
          >
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                🧭 Execution Lineage Breadcrumb
              </span>
              <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                {lineage.length === 1 ? 'Top-level root' : `${lineage.length} hops`}
              </span>
            </div>

            <nav
              data-testid="lineage-breadcrumb"
              aria-label="Lineage breadcrumb"
              className="flex flex-wrap items-center gap-1.5"
            >
              {lineage.map((node, index) => {
                const isCurrent = node.id === currentAgent.id;
                const roleTag =
                  index === 0 && lineage.length > 1
                    ? 'Root'
                    : index === lineage.length - 2
                      ? 'Parent'
                      : isCurrent
                        ? node.isSubagent || lineage.length > 1
                          ? 'Current Subagent'
                          : 'Root Coordinator'
                        : `Depth ${index}`;

                return (
                  <React.Fragment key={node.id}>
                    {index > 0 && (
                      <span
                        className="text-xs font-mono text-[var(--text-secondary)] px-0.5"
                        aria-hidden="true"
                      >
                        →
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={isCurrent}
                      onClick={() => onSelectAgent?.(node.id)}
                      data-testid={`lineage-node-${node.id}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono transition-colors ${
                        isCurrent
                          ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border border-[var(--accent-primary)]/40 font-semibold cursor-default'
                          : 'bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border)] hover:border-[var(--accent-primary)] cursor-pointer'
                      }`}
                    >
                      <span>{node.emoji || '🤖'}</span>
                      <span>{node.name}</span>
                      <span className="text-[10px] opacity-75">({roleTag})</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>
          </section>

          {/* 2. What It's Really Doing Right Now */}
          <section
            aria-label="Live execution telemetry"
            className="rounded-xl p-4 bg-[var(--bg-card)] border border-[var(--border)] space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                ⚡ What It&apos;s Really Doing Right Now
              </span>
              <span
                className="text-xs font-mono"
                style={{ color: behaviorInfo.neonColor }}
              >
                {behaviorInfo.emoji} {behaviorInfo.label}
              </span>
            </div>

            {/* Status Summary */}
            <p
              data-testid="inspector-status-summary"
              className="text-sm font-medium text-[var(--text-primary)] leading-relaxed"
            >
              {effectiveSummary}
            </p>

            {/* Active Tool & Stream Snapshot */}
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="inspector-active-tool"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)]"
              >
                <span>🔧</span>
                <span>
                  {currentState?.toolName ? currentState.toolName : 'No active tool'}
                </span>
                {currentState?.toolPhase && (
                  <span className="px-1.5 py-0.5 rounded bg-[var(--accent-info)]/20 text-[var(--accent-info)] text-[10px]">
                    {currentState.toolPhase}
                  </span>
                )}
              </span>

              {currentState?.streamType && (
                <span className="px-2.5 py-1 rounded-md text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)]">
                  📡 Stream: {currentState.streamType}
                </span>
              )}
            </div>

            {/* Reasoning / Thinking / Send Policy Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span
                data-testid="pill-reasoning-level"
                className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] border border-[var(--accent-primary)]/30"
              >
                🧠 Reasoning: {reasoningLevel}
              </span>
              <span
                data-testid="pill-thinking-level"
                className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-[var(--accent-info)]/15 text-[var(--accent-info)] border border-[var(--accent-info)]/30"
              >
                💭 Thinking: {thinkingLevel}
              </span>
              <span
                data-testid="pill-send-policy"
                className="px-2.5 py-1 rounded-full text-[11px] font-mono bg-[var(--bg-secondary)] text-[var(--text-secondary)] border border-[var(--border)]"
              >
                🛡️ Send Policy: {sendPolicy}
              </span>
            </div>

            {/* Last Message Preview */}
            {lastMessagePreview && (
              <div
                data-testid="inspector-last-message"
                className="rounded-lg p-3 bg-[var(--bg-secondary)] border border-[var(--border)] text-xs text-[var(--text-primary)] leading-5 font-mono"
              >
                <span className="block text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                  Latest Message / Output Preview
                </span>
                {lastMessagePreview}
              </div>
            )}
          </section>

          {/* 3. Child Subagents List */}
          <section
            aria-label="Child subagents"
            className="rounded-xl p-4 bg-[var(--bg-card)] border border-[var(--border)] space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                🕸️ Child Subagents ({childSubagents.length})
              </span>
              <span className="text-[11px] font-mono text-[var(--accent-warning)]">
                Subtree Total: 🪙 {formatTokens(subtreeTotalTokens)}
              </span>
            </div>

            {childSubagents.length === 0 ? (
              <div className="rounded-lg p-3 bg-[var(--bg-secondary)] border border-[var(--border)] text-xs font-mono text-[var(--text-secondary)] text-center">
                Leaf agent — no child subagents spawned from this session
              </div>
            ) : (
              <div className="space-y-2" data-testid="child-subagents-list">
                {childSubagents.map((child) => (
                  <button
                    key={child.agent.id}
                    type="button"
                    data-testid={`child-subagent-row-${child.agent.id}`}
                    onClick={() => onSelectAgent?.(child.agent.id)}
                    className="w-full text-left rounded-lg p-3 bg-[var(--bg-secondary)] border border-[var(--border)] hover:border-[var(--accent-primary)] transition-colors space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-base">{child.agent.emoji || '🤖'}</span>
                        <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                          {child.agent.name}
                        </span>
                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded"
                          style={{
                            backgroundColor: `${child.behaviorColor}20`,
                            color: child.behaviorColor,
                          }}
                        >
                          {child.behaviorEmoji} {child.behaviorLabel}
                        </span>
                        {child.toolName && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-info)]/15 text-[var(--accent-info)]">
                            🔧 {child.toolName}
                          </span>
                        )}
                      </div>

                      <span className="text-xs font-mono text-[var(--accent-warning)] whitespace-nowrap">
                        {child.usageKnown ? formatTokens(child.totalTokens) : 'unknown'} (
                        {child.tokenSharePercent}%)
                      </span>
                    </div>

                    {/* Token Share Bar */}
                    <div className="w-full h-1.5 rounded-full bg-black/40 overflow-hidden">
                      <div
                        data-testid={`subagent-token-share-${child.agent.id}`}
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.max(child.tokenSharePercent, child.totalTokens > 0 ? 4 : 0)}%`,
                          backgroundColor: child.agent.color || 'var(--accent-primary)',
                        }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* 4. Context & Token Breakdown + Searchable Task/Log Viewer */}
          <section
            aria-label="Context and token breakdown"
            className="rounded-xl p-4 bg-[var(--bg-card)] border border-[var(--border)] space-y-4"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                📊 Context &amp; Token Breakdown
              </span>
              <span className="text-xs font-mono text-[var(--accent-warning)]">
                Total:{' '}
                {tokenBreakdown.usageKnown
                  ? formatTokens(tokenBreakdown.total)
                  : 'unknown'}
              </span>
            </div>

            {/* Input vs Output Split */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-[var(--accent-primary)]" data-testid="token-input-summary">
                  Input: {formatTokens(tokenBreakdown.input)} ({tokenBreakdown.inputPct}%)
                </span>
                <span className="text-[var(--accent-info)]" data-testid="token-output-summary">
                  Output: {formatTokens(tokenBreakdown.output)} ({tokenBreakdown.outputPct}%)
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden flex">
                <div
                  style={{
                    width: `${tokenBreakdown.inputPct}%`,
                    backgroundColor: 'var(--accent-primary)',
                  }}
                />
                <div
                  style={{
                    width: `${tokenBreakdown.outputPct}%`,
                    backgroundColor: 'var(--accent-info)',
                  }}
                />
              </div>
            </div>

            {/* Context Window Saturation Gauge */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-[var(--text-secondary)]">
                  Context Window Saturation{saturation.isEstimated ? ' (est.)' : ''}
                </span>
                <span
                  data-testid="context-saturation-label"
                  style={{ color: saturationColor }}
                >
                  {formatTokens(saturation.contextTokens)} /{' '}
                  {formatTokens(saturation.maxContextTokens)} ({saturation.percent}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={saturation.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Context saturation"
                className="w-full h-2.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden"
              >
                <div
                  data-testid="context-saturation-bar"
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${saturation.percent}%`,
                    backgroundColor: saturationColor,
                  }}
                />
              </div>
            </div>

            {/* Task History + Session Log Viewer with Search Filter */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'tasks', label: `Tasks (${filteredTasks.length})` },
                      { id: 'logs', label: `Logs (${filteredLogs.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHistoryTab(tab.id)}
                      className={`px-2.5 py-1 rounded text-xs font-mono transition-colors ${
                        historyTab === tab.id
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={logSearchQuery}
                  onChange={(e) => setLogSearchQuery(e.target.value)}
                  aria-label="Search tasks and session logs"
                  placeholder="Filter tasks & session logs..."
                  className="px-2.5 py-1 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] placeholder-[var(--text-secondary)] outline-none"
                />
              </div>

              {/* Filtered Tasks */}
              {(historyTab === 'all' || historyTab === 'tasks') && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto" data-testid="inspector-task-list">
                  {filteredTasks.length === 0 ? (
                    <p className="text-xs font-mono text-[var(--text-secondary)] py-1">
                      No matching tasks
                    </p>
                  ) : (
                    filteredTasks.map((task) => (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[var(--bg-secondary)] text-xs font-mono"
                      >
                        <span className="truncate text-[var(--text-primary)]">
                          {task.status === 'active'
                            ? '▶️'
                            : task.status === 'completed'
                              ? '✅'
                              : '❌'}{' '}
                          {task.title}
                        </span>
                        <span className="text-[10px] text-[var(--text-secondary)] whitespace-nowrap">
                          {task.tokenUsage != null ? `${formatTokens(task.tokenUsage)} · ` : ''}
                          {formatRelativeTime(task.startedAt)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Filtered Session Logs */}
              {(historyTab === 'all' || historyTab === 'logs') && (
                <div
                  data-testid="inspector-session-log"
                  className="rounded-lg bg-[#0d0d12] border border-[var(--border)] p-2.5 max-h-40 overflow-y-auto font-mono text-xs space-y-1"
                >
                  {filteredLogs.length === 0 ? (
                    <p className="text-[var(--text-secondary)]">No matching session log entries</p>
                  ) : (
                    filteredLogs.map((entry, idx) => (
                      <div key={`${idx}-${entry}`} className="text-[var(--text-secondary)] leading-5">
                        <span className="text-[var(--accent-primary)] mr-1.5">$</span>
                        {entry}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 5. Direct Operator Controls */}
          <section
            aria-label="Direct operator controls"
            className="rounded-xl p-4 bg-[var(--bg-card)] border border-[var(--border)] space-y-3"
          >
            <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)] block">
              🎛️ Direct Operator Controls
            </span>

            {/* Action Buttons Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => onOpenChat?.(currentAgent.id)}
                className="px-3 py-2 rounded-lg text-xs font-mono bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border border-[var(--accent-primary)]/40 hover:opacity-90 transition-opacity"
              >
                💬 Open Direct Chat
              </button>

              <button
                type="button"
                onClick={() => void onRestartSession?.(currentAgent.id)}
                className="px-3 py-2 rounded-lg text-xs font-mono bg-[var(--accent-danger)]/15 text-[var(--accent-danger)] border border-[var(--accent-danger)]/35 hover:opacity-90 transition-opacity"
              >
                🔄 Restart Session
              </button>

              <button
                type="button"
                disabled={!parentAgent}
                onClick={() => parentAgent && onSelectAgent?.(parentAgent.id)}
                className="px-3 py-2 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border)] disabled:opacity-40 hover:border-[var(--accent-primary)] transition-colors"
              >
                ⬆️ Jump to Parent
              </button>

              <button
                type="button"
                disabled={!firstChildAgent}
                onClick={() => firstChildAgent && onSelectAgent?.(firstChildAgent.id)}
                className="px-3 py-2 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border)] disabled:opacity-40 hover:border-[var(--accent-primary)] transition-colors"
              >
                ⬇️ Jump to Child
              </button>
            </div>

            {/* Quick Nudge Composer */}
            <div className="pt-2 border-t border-[var(--border)] space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                  Quick Nudge:
                </span>
                {QUICK_NUDGE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => handleSendQuickNudge(preset.directive)}
                    className="px-2 py-0.5 rounded text-[11px] font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)] transition-colors"
                  >
                    ⚡ {preset.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={nudgeText}
                  onChange={(e) => setNudgeText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSendQuickNudge(nudgeText);
                    }
                  }}
                  aria-label="Custom quick nudge directive"
                  placeholder="Send Quick Nudge or inline steering instruction..."
                  className="flex-1 px-3 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] placeholder-[var(--text-secondary)] outline-none"
                />
                <button
                  type="button"
                  disabled={!nudgeText.trim()}
                  onClick={() => handleSendQuickNudge(nudgeText)}
                  className="px-3 py-1.5 rounded-lg text-xs font-mono bg-[var(--accent-success)]/20 text-[var(--accent-success)] border border-[var(--accent-success)]/40 disabled:opacity-40 hover:opacity-90 transition-opacity whitespace-nowrap"
                >
                  Send Quick Nudge
                </button>
              </div>

              {lastNudgeSent && (
                <p
                  data-testid="nudge-confirmation"
                  className="text-[11px] font-mono text-[var(--accent-success)]"
                >
                  ✓ Nudge dispatched: &ldquo;{lastNudgeSent}&rdquo;
                </p>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}

export default AgentSubtreeDrawer;
