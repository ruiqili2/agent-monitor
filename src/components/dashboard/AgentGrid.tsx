// ============================================================================
// AgentGrid — Hierarchical Subtree & Flat Grid View for Multi-Agent Sessions
// ============================================================================

'use client';

import { useMemo, useState } from 'react';
import type { AgentBehavior, AgentConfig, AgentDashboardState } from '@/lib/types';
import { BEHAVIOR_INFO } from '@/lib/state-mapper';
import { evaluateContextHealth, formatCompactTokens } from '@/lib/usage-economics';
import AgentCard, { deriveCardExecutionIntent } from './AgentCard';

export type AgentGridLayoutMode = 'hierarchy' | 'flat';
export type AgentGridFilter = 'all' | 'coordinators' | 'subagents' | 'active' | 'attention';

export interface AgentGridProps {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  onChatClick: (agentId: string) => void;
  onRestart?: (agentId: string) => void;
  onUpdateAgent?: (agentId: string, patch: Partial<AgentConfig>) => void;
  onInspectAgent?: (agentId: string) => void;
  defaultLayoutMode?: AgentGridLayoutMode;
}

export interface AgentHierarchyNode {
  agent: AgentConfig;
  parent: AgentConfig | null;
  children: AgentHierarchyNode[];
  depth: number;
  directSubagentCount: number;
  descendantCount: number;
  activeSubagentCount: number;
  subtreeTokens: number;
}

export interface AgentHierarchyTree {
  coordinatorRoots: AgentHierarchyNode[];
  standaloneAgents: AgentHierarchyNode[];
  nodesById: Map<string, AgentHierarchyNode>;
  hasHierarchy: boolean;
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

export function isAgentActiveState(state: AgentDashboardState | undefined): boolean {
  if (!state) return false;
  if (state.behavior === 'dead' || state.behavior === 'panicking') return false;
  if (ACTIVE_BEHAVIORS.has(state.behavior)) return true;
  if (state.toolName) {
    const phase = (state.toolPhase ?? '').toLowerCase();
    return (
      phase !== 'error' &&
      phase !== 'failed' &&
      phase !== 'aborted' &&
      phase !== 'completed'
    );
  }
  return false;
}

export function isAgentAttentionState(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  activeSubagentCount = 0,
): boolean {
  if (!state) return false;
  const info = BEHAVIOR_INFO[state.behavior];
  if (info?.category === 'anomaly') return true;

  const intent = deriveCardExecutionIntent(agent, state, activeSubagentCount);
  if (
    intent.phase === 'error' ||
    intent.kind === 'loop_warning' ||
    intent.kind === 'rate_limited' ||
    intent.kind === 'blocked_error' ||
    intent.kind === 'awaiting_approval'
  ) {
    return true;
  }

  const health = evaluateContextHealth({
    agentId: agent.id,
    agentName: agent.name,
    model: agent.model,
    modelProvider: agent.modelProvider,
    contextTokens: state.contextTokens,
    maxContextTokens: state.maxContextTokens,
    totalTokens: state.totalTokens,
  });

  return (
    health.status === 'compaction_imminent' || health.status === 'critical_overflow'
  );
}

/**
 * Construct a cycle-safe hierarchy of Coordinator subtrees and Unattached / Standalone agents.
 */
export function buildAgentHierarchyTree(
  agents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState> = {},
): AgentHierarchyTree {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const bySessionKey = new Map(
    agents.filter((a) => a.sessionKey).map((a) => [a.sessionKey as string, a]),
  );

  const parentIdMap = new Map<string, string>();
  const childrenIdsMap = new Map<string, string[]>();

  const registerEdge = (parentId: string, childId: string) => {
    if (!byId.has(parentId) || !byId.has(childId) || parentId === childId) return;
    if (!parentIdMap.has(childId)) {
      parentIdMap.set(childId, parentId);
    }
    const assignedParent = parentIdMap.get(childId)!;
    if (assignedParent !== parentId) return;

    const list = childrenIdsMap.get(parentId) ?? [];
    if (!list.includes(childId)) {
      list.push(childId);
      childrenIdsMap.set(parentId, list);
    }
  };

  // 1. Explicit child -> parent pointers first
  for (const agent of agents) {
    if (agent.parentId && byId.has(agent.parentId)) {
      registerEdge(agent.parentId, agent.id);
    } else if (agent.parentSessionKey && bySessionKey.has(agent.parentSessionKey)) {
      registerEdge(bySessionKey.get(agent.parentSessionKey)!.id, agent.id);
    }
  }

  // 2. Parent -> subagentIds arrays
  for (const agent of agents) {
    for (const subId of agent.subagentIds ?? []) {
      registerEdge(agent.id, subId);
    }
  }

  // Break any accidental cycles when resolving top-level roots
  const hasCyclicAncestor = (id: string): boolean => {
    const seen = new Set<string>([id]);
    let cur = parentIdMap.get(id);
    while (cur) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      cur = parentIdMap.get(cur);
    }
    return false;
  };

  const nodesById = new Map<string, AgentHierarchyNode>();
  const builtSet = new Set<string>();

  const buildNode = (
    agent: AgentConfig,
    parent: AgentConfig | null,
    depth: number,
    ancestry: Set<string>,
  ): AgentHierarchyNode => {
    builtSet.add(agent.id);
    const nextAncestry = new Set(ancestry);
    nextAncestry.add(agent.id);

    const rawChildIds = childrenIdsMap.get(agent.id) ?? [];
    const children: AgentHierarchyNode[] = [];

    for (const childId of rawChildIds) {
      if (nextAncestry.has(childId)) continue;
      const childAgent = byId.get(childId);
      if (!childAgent) continue;
      children.push(
        buildNode(
          {
            ...childAgent,
            depth: childAgent.depth ?? depth + 1,
          },
          agent,
          depth + 1,
          nextAncestry,
        ),
      );
    }

    const selfTokens =
      agentStates[agent.id]?.usageKnown === false
        ? 0
        : Math.max(0, agentStates[agent.id]?.totalTokens ?? 0);

    const descendantCount = children.reduce(
      (sum, child) => sum + 1 + child.descendantCount,
      0,
    );
    const activeSubagentCount = children.reduce(
      (sum, child) =>
        sum +
        (isAgentActiveState(agentStates[child.agent.id]) ? 1 : 0) +
        child.activeSubagentCount,
      0,
    );
    const subtreeTokens =
      selfTokens + children.reduce((sum, child) => sum + child.subtreeTokens, 0);

    const node: AgentHierarchyNode = {
      agent,
      parent,
      children,
      depth,
      directSubagentCount: Math.max(children.length, agent.subagentIds?.length ?? 0),
      descendantCount,
      activeSubagentCount,
      subtreeTokens,
    };

    nodesById.set(agent.id, node);
    return node;
  };

  const topLevelNodes: AgentHierarchyNode[] = [];
  for (const agent of agents) {
    const parentId = parentIdMap.get(agent.id);
    if (!parentId || hasCyclicAncestor(agent.id)) {
      if (!builtSet.has(agent.id)) {
        topLevelNodes.push(buildNode(agent, null, 0, new Set()));
      }
    }
  }

  // Catch any remaining cycle-isolated nodes
  for (const agent of agents) {
    if (!builtSet.has(agent.id)) {
      topLevelNodes.push(buildNode(agent, null, 0, new Set()));
    }
  }

  const coordinatorRoots: AgentHierarchyNode[] = [];
  const standaloneAgents: AgentHierarchyNode[] = [];

  for (const rootNode of topLevelNodes) {
    const hasChildren =
      rootNode.children.length > 0 || (rootNode.agent.subagentIds?.length ?? 0) > 0;
    if (!rootNode.agent.isSubagent && hasChildren) {
      coordinatorRoots.push(rootNode);
    } else if (rootNode.children.length > 0) {
      coordinatorRoots.push(rootNode);
    } else {
      standaloneAgents.push(rootNode);
    }
  }

  const hasHierarchy =
    coordinatorRoots.length > 0 ||
    agents.some((a) => Boolean(a.isSubagent || a.parentId) || (a.subagentIds?.length ?? 0) > 0);

  return {
    coordinatorRoots,
    standaloneAgents,
    nodesById,
    hasHierarchy,
  };
}

export function AgentGrid({
  agents,
  agentStates,
  onChatClick,
  onRestart,
  onUpdateAgent,
  onInspectAgent,
  defaultLayoutMode,
}: AgentGridProps) {
  const [layoutOverride, setLayoutOverride] = useState<AgentGridLayoutMode | null>(
    defaultLayoutMode ?? null,
  );
  const [activeFilter, setActiveFilter] = useState<AgentGridFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const tree = useMemo(
    () => buildAgentHierarchyTree(agents, agentStates),
    [agents, agentStates],
  );

  const layoutMode: AgentGridLayoutMode =
    layoutOverride ?? (tree.hasHierarchy ? 'hierarchy' : 'flat');

  const mainCount = useMemo(
    () => agents.filter((a) => !a.isSubagent && !a.parentId).length,
    [agents],
  );
  const subCount = useMemo(
    () => agents.filter((a) => Boolean(a.isSubagent || a.parentId)).length,
    [agents],
  );

  // Per-agent classification helpers for filter pills & search
  const matchesFilterPill = useMemo(() => {
    return (agent: AgentConfig, filter: AgentGridFilter): boolean => {
      const node = tree.nodesById.get(agent.id);
      const isSub = Boolean(agent.isSubagent || agent.parentId);
      const isCoord =
        !isSub && ((node?.children.length ?? 0) > 0 || (agent.subagentIds?.length ?? 0) > 0);
      const state = agentStates[agent.id];
      const activeSubs = node?.activeSubagentCount ?? 0;

      switch (filter) {
        case 'all':
          return true;
        case 'coordinators':
          return isCoord;
        case 'subagents':
          return isSub;
        case 'active':
          return isAgentActiveState(state) || activeSubs > 0;
        case 'attention':
          return isAgentAttentionState(agent, state, activeSubs);
      }
    };
  }, [tree.nodesById, agentStates]);

  const matchesSearch = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return () => true;

    return (agent: AgentConfig): boolean => {
      const node = tree.nodesById.get(agent.id);
      const state = agentStates[agent.id];
      const intent = deriveCardExecutionIntent(
        agent,
        state,
        node?.activeSubagentCount ?? 0,
      );
      const fields = [
        agent.name,
        agent.id,
        agent.model,
        agent.modelProvider,
        agent.parentId,
        node?.parent?.name,
        state?.toolName,
        state?.statusSummary,
        state?.currentTask?.title,
        agent.lastMessagePreview,
        intent.headline,
        intent.target,
        intent.mcpServer,
      ];
      return fields.some((val) => val && val.toLowerCase().includes(q));
    };
  }, [searchQuery, tree.nodesById, agentStates]);

  const filterCounts = useMemo(() => {
    const counts: Record<AgentGridFilter, number> = {
      all: agents.length,
      coordinators: 0,
      subagents: 0,
      active: 0,
      attention: 0,
    };
    for (const agent of agents) {
      if (matchesFilterPill(agent, 'coordinators')) counts.coordinators += 1;
      if (matchesFilterPill(agent, 'subagents')) counts.subagents += 1;
      if (matchesFilterPill(agent, 'active')) counts.active += 1;
      if (matchesFilterPill(agent, 'attention')) counts.attention += 1;
    }
    return counts;
  }, [agents, matchesFilterPill]);

  const matchingAgentIds = useMemo(() => {
    const matched = new Set<string>();
    for (const agent of agents) {
      if (matchesFilterPill(agent, activeFilter) && matchesSearch(agent)) {
        matched.add(agent.id);
      }
    }
    return matched;
  }, [agents, activeFilter, matchesFilterPill, matchesSearch]);

  const isFiltered = activeFilter !== 'all' || searchQuery.trim().length > 0;

  const toggleSubtreeCollapse = (agentId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(agentId)) {
        next.delete(agentId);
      } else {
        next.add(agentId);
      }
      return next;
    });
  };

  const collapsibleIds = useMemo(() => {
    const ids: string[] = [];
    for (const node of tree.nodesById.values()) {
      if (node.children.length > 0) {
        ids.push(node.agent.id);
      }
    }
    return ids;
  }, [tree.nodesById]);

  const allCollapsed =
    collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedIds.has(id));

  const handleToggleAllSubtrees = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set());
    } else {
      setCollapsedIds(new Set(collapsibleIds));
    }
  };

  if (agents.length === 0) {
    return (
      <div
        className="rounded-xl p-8 text-center"
        style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
      >
        <span className="text-3xl mb-3 block">🤖</span>
        <p className="font-mono text-sm" style={{ color: 'var(--text-secondary)' }}>
          No agents configured
        </p>
        <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
          Connect to an OpenClaw Gateway or launch a scenario to see agents
        </p>
      </div>
    );
  }

  const filterOptions: { id: AgentGridFilter; label: string }[] = [
    { id: 'all', label: `All (${filterCounts.all})` },
    { id: 'coordinators', label: `Coordinators (${filterCounts.coordinators})` },
    { id: 'subagents', label: `Subagents (${filterCounts.subagents})` },
    { id: 'active', label: `Active (${filterCounts.active})` },
    { id: 'attention', label: `Attention / Errors (${filterCounts.attention})` },
  ];

  // Recursive subtree renderer for Hierarchy Mode
  const renderHierarchyBranch = (
    node: AgentHierarchyNode,
    isNestedChild = false,
  ): React.ReactNode => {
    const selfMatches = matchingAgentIds.has(node.agent.id);

    const renderedChildren = node.children
      .map((child) => renderHierarchyBranch(child, true))
      .filter((el): el is NonNullable<React.ReactNode> => el !== null && el !== false);

    if (!selfMatches && renderedChildren.length === 0) {
      return null;
    }

    // When filtering (e.g., Subagents only or search), promote matching descendants cleanly
    // without rendering non-matching ancestor cards so filter results remain exact.
    if (!selfMatches) {
      return (
        <div key={`promoted-${node.agent.id}`} className="space-y-3">
          {renderedChildren}
        </div>
      );
    }

    const isCollapsed = !isFiltered && collapsedIds.has(node.agent.id);
    const hasVisibleChildren =
      node.children.length > 0 && (!isFiltered || renderedChildren.length > 0);

    return (
      <div
        key={node.agent.id}
        data-testid={`hierarchy-node-${node.agent.id}`}
        className={isNestedChild ? 'relative pl-5 sm:pl-7' : ''}
      >
        {/* Horizontal connector elbow for nested child subagents */}
        {isNestedChild && (
          <span
            aria-hidden="true"
            data-testid={`tree-connector-${node.agent.id}`}
            className="pointer-events-none absolute left-0 top-7 w-4 sm:w-5 border-t-2 rounded-bl"
            style={{ borderColor: 'color-mix(in srgb, var(--accent-primary) 45%, var(--border))' }}
          />
        )}

        {/* Coordinator / Parent Subtree Header Strip when node owns child subagents */}
        {node.children.length > 0 && (
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 px-1">
            <button
              type="button"
              data-testid={`toggle-subtree-${node.agent.id}`}
              aria-expanded={!isCollapsed}
              onClick={() => toggleSubtreeCollapse(node.agent.id)}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-mono border transition-colors hover:brightness-110 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <span>{isCollapsed ? '▸' : '▾'}</span>
              <span>
                {node.descendantCount} subagent{node.descendantCount === 1 ? '' : 's'}
              </span>
              {node.activeSubagentCount > 0 && (
                <span style={{ color: 'var(--accent-success)' }}>
                  · {node.activeSubagentCount} active
                </span>
              )}
            </button>

            <span
              className="text-[10px] font-mono"
              style={{ color: 'var(--text-secondary)' }}
            >
              Subtree tokens: {formatCompactTokens(node.subtreeTokens)}
            </span>
          </div>
        )}

        <AgentCard
          agent={node.agent}
          state={agentStates[node.agent.id]}
          activeSubagentCount={node.activeSubagentCount}
          subagentCount={node.directSubagentCount}
          parentAgent={node.parent}
          compact={isNestedChild}
          onChatClick={onChatClick}
          onRestart={onRestart}
          onUpdateAgent={onUpdateAgent}
          onInspectAgent={onInspectAgent}
        />

        {/* Nested Collapsible Children with Vertical Tree Rail */}
        {hasVisibleChildren && !isCollapsed && (
          <div
            data-testid={`subtree-children-${node.agent.id}`}
            className="relative mt-3 ml-3 sm:ml-5 space-y-3 border-l-2 py-1"
            style={{
              borderColor: 'color-mix(in srgb, var(--accent-primary) 40%, var(--border))',
            }}
          >
            {renderedChildren}
          </div>
        )}
      </div>
    );
  };

  const visibleStandalone = tree.standaloneAgents.filter((node) =>
    matchingAgentIds.has(node.agent.id),
  );
  const flatFilteredAgents = agents.filter((agent) => matchingAgentIds.has(agent.id));

  return (
    <div data-testid="agent-grid" className="space-y-4">
      {/* Top Header + Layout Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          className="font-pixel text-sm flex flex-wrap items-center gap-2"
          style={{ color: 'var(--text-primary)' }}
        >
          <span>🤖</span>
          <span>Sessions</span>
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            ({agents.length})
          </span>
          <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            {mainCount} primary / {subCount} subagent{subCount === 1 ? '' : 's'}
          </span>
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {layoutMode === 'hierarchy' && collapsibleIds.length > 0 && !isFiltered && (
            <button
              type="button"
              data-testid="toggle-all-subtrees-btn"
              onClick={handleToggleAllSubtrees}
              className="px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors hover:brightness-110 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </button>
          )}

          {/* Layout Mode Toggle: Subtree Hierarchy vs Flat Grid */}
          <div
            role="group"
            aria-label="Agent grid layout mode"
            className="inline-flex rounded-lg p-0.5 border"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
            }}
          >
            <button
              type="button"
              data-testid="layout-toggle-hierarchy"
              aria-pressed={layoutMode === 'hierarchy'}
              onClick={() => setLayoutOverride('hierarchy')}
              className="px-2.5 py-1 rounded-md text-xs font-mono transition-colors cursor-pointer"
              style={
                layoutMode === 'hierarchy'
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--accent-primary) 20%, transparent)',
                      color: 'var(--accent-primary)',
                    }
                  : { color: 'var(--text-secondary)' }
              }
            >
              🌳 Subtree Hierarchy
            </button>
            <button
              type="button"
              data-testid="layout-toggle-flat"
              aria-pressed={layoutMode === 'flat'}
              onClick={() => setLayoutOverride('flat')}
              className="px-2.5 py-1 rounded-md text-xs font-mono transition-colors cursor-pointer"
              style={
                layoutMode === 'flat'
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--accent-primary) 20%, transparent)',
                      color: 'var(--accent-primary)',
                    }
                  : { color: 'var(--text-secondary)' }
              }
            >
              ⊞ Flat Grid
            </button>
          </div>
        </div>
      </div>

      {/* Filter Pills + Search Input Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter sessions">
          {filterOptions.map((pill) => {
            const active = activeFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                data-testid={`grid-filter-${pill.id}`}
                aria-pressed={active}
                onClick={() => setActiveFilter(pill.id)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer"
                style={
                  active
                    ? {
                        backgroundColor: 'color-mix(in srgb, var(--accent-primary) 18%, transparent)',
                        borderColor: 'var(--accent-primary)',
                        color: 'var(--accent-primary)',
                      }
                    : {
                        backgroundColor: 'var(--bg-secondary)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {pill.label}
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[220px] sm:w-64">
          <input
            type="search"
            data-testid="agent-grid-search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search agents, tools, models…"
            aria-label="Search agents"
            className="w-full rounded-lg border px-3 py-1.5 pr-7 text-xs font-mono outline-none transition-colors"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              data-testid="agent-grid-search-clear"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-xs hover:opacity-80 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Empty Filter State */}
      {matchingAgentIds.size === 0 ? (
        <div
          data-testid="agent-grid-empty-filter"
          className="rounded-xl p-6 text-center space-y-2"
          style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
        >
          <p className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            No agents match the active filter or search query.
          </p>
          <button
            type="button"
            onClick={() => {
              setActiveFilter('all');
              setSearchQuery('');
            }}
            className="px-3 py-1 rounded-lg text-xs font-mono border cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--accent-primary)',
              color: 'var(--accent-primary)',
            }}
          >
            Reset filters
          </button>
        </div>
      ) : layoutMode === 'flat' ? (
        /* Flat Grid Mode */
        <div
          data-testid="agent-grid-flat"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
        >
          {flatFilteredAgents.map((agent) => {
            const node = tree.nodesById.get(agent.id);
            return (
              <AgentCard
                key={agent.id}
                agent={agent}
                state={agentStates[agent.id]}
                activeSubagentCount={node?.activeSubagentCount ?? 0}
                subagentCount={node?.directSubagentCount ?? 0}
                parentAgent={node?.parent ?? null}
                onChatClick={onChatClick}
                onRestart={onRestart}
                onUpdateAgent={onUpdateAgent}
                onInspectAgent={onInspectAgent}
              />
            );
          })}
        </div>
      ) : (
        /* Subtree Hierarchy Mode */
        <div data-testid="agent-grid-hierarchy" className="space-y-5">
          {tree.coordinatorRoots.length > 0 && (
            <div className="space-y-5">
              {tree.coordinatorRoots.map((rootNode) => renderHierarchyBranch(rootNode, false))}
            </div>
          )}

          {visibleStandalone.length > 0 && (
            <section
              data-testid="standalone-agents-section"
              className="space-y-3 pt-1"
            >
              {tree.coordinatorRoots.length > 0 && (
                <div className="flex items-center gap-2">
                  <h3
                    className="text-xs font-mono uppercase tracking-wider"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Unattached / Standalone Agents ({visibleStandalone.length})
                  </h3>
                  <div className="flex-1 h-px" style={{ backgroundColor: 'var(--border)' }} />
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {visibleStandalone.map((node) => (
                  <AgentCard
                    key={node.agent.id}
                    agent={node.agent}
                    state={agentStates[node.agent.id]}
                    activeSubagentCount={node.activeSubagentCount}
                    subagentCount={node.directSubagentCount}
                    parentAgent={node.parent}
                    onChatClick={onChatClick}
                    onRestart={onRestart}
                    onUpdateAgent={onUpdateAgent}
                    onInspectAgent={onInspectAgent}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

export default AgentGrid;
