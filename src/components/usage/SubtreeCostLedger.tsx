'use client';

import React, { useMemo, useState } from 'react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  buildAgentTelemetryFromDashboard,
  buildSubtreeCostAttribution,
  formatCompactTokens,
  formatUsd,
  type AgentTelemetryInput,
  type CacheEstimationMode,
  type CustomPricingMap,
  type SubtreeAttributionResult,
  type SubtreeCostNode,
} from '@/lib/usage-economics';

export interface SubtreeCostLedgerProps {
  /** Precomputed subtree attribution result */
  subtree?: SubtreeAttributionResult;
  /** Or directly pass root nodes */
  roots?: SubtreeCostNode[];
  /** Or pass raw telemetry inputs */
  telemetryInputs?: AgentTelemetryInput[];
  /** Standard dashboard agent configs */
  agents?: AgentConfig[];
  /** Standard dashboard agent states */
  agentStates?: Record<string, AgentDashboardState>;
  /** Custom model rate overrides */
  customPricing?: CustomPricingMap;
  /** Cache estimation mode when computing from agents/telemetryInputs */
  cacheEstimationMode?: CacheEstimationMode;
  /** Whether coordinator trees start expanded (default true) */
  defaultExpanded?: boolean;
  /** Optional click callback for selecting an agent */
  onSelectAgent?: (agentId: string) => void;
  /** Optional CSS className */
  className?: string;
}

type SortKey = 'subtreeCost' | 'subtreeTokens' | 'selfCost';

function sortTreeNodes(nodes: SubtreeCostNode[], sortBy: SortKey): SubtreeCostNode[] {
  return [...nodes]
    .map((node) => ({
      ...node,
      children: sortTreeNodes(node.children, sortBy),
    }))
    .sort((a, b) => {
      if (sortBy === 'subtreeTokens') {
        return b.subtreeTotalTokens - a.subtreeTotalTokens || b.subtreeTotalCostUsd - a.subtreeTotalCostUsd;
      }
      if (sortBy === 'selfCost') {
        return b.selfCostUsd - a.selfCostUsd || b.selfTokens - a.selfTokens;
      }
      return b.subtreeTotalCostUsd - a.subtreeTotalCostUsd || b.subtreeTotalTokens - a.subtreeTotalTokens;
    });
}

function collectExpandableIds(nodes: SubtreeCostNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: SubtreeCostNode[]) => {
    for (const n of list) {
      if (n.children.length > 0) {
        ids.push(n.agentId);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

export function SubtreeCostLedger({
  subtree,
  roots,
  telemetryInputs,
  agents = [],
  agentStates = {},
  customPricing,
  cacheEstimationMode,
  defaultExpanded = true,
  onSelectAgent,
  className = '',
}: SubtreeCostLedgerProps) {
  const [sortBy, setSortBy] = useState<SortKey>('subtreeCost');
  const [toggledIds, setToggledIds] = useState<Record<string, boolean>>({});
  const [globalExpandOverride, setGlobalExpandOverride] = useState<boolean | null>(null);

  const attribution = useMemo<SubtreeAttributionResult>(() => {
    if (subtree) return subtree;
    if (roots) {
      const flatNodes: SubtreeCostNode[] = [];
      const nodesById: Record<string, SubtreeCostNode> = {};
      const walk = (n: SubtreeCostNode) => {
        flatNodes.push(n);
        nodesById[n.agentId] = n;
        n.children.forEach(walk);
      };
      roots.forEach(walk);
      const fleetTotalTokens = roots.reduce((s, r) => s + r.subtreeTotalTokens, 0);
      const fleetTotalCostUsd = roots.reduce((s, r) => s + r.subtreeTotalCostUsd, 0);
      const delegatedSubagentTokens = flatNodes
        .filter((n) => n.isSubagent)
        .reduce((s, n) => s + n.selfTokens, 0);
      const delegatedSubagentCostUsd = flatNodes
        .filter((n) => n.isSubagent)
        .reduce((s, n) => s + n.selfCostUsd, 0);
      return {
        roots,
        flatNodes,
        nodesById,
        fleetTotalTokens,
        fleetTotalCostUsd,
        delegatedSubagentTokens,
        delegatedSubagentCostUsd,
        delegatedCostSharePct:
          fleetTotalCostUsd > 0 ? (delegatedSubagentCostUsd / fleetTotalCostUsd) * 100 : 0,
      };
    }
    const inputs = telemetryInputs ?? buildAgentTelemetryFromDashboard(agents, agentStates);
    return buildSubtreeCostAttribution(inputs, { customPricing, cacheEstimationMode });
  }, [subtree, roots, telemetryInputs, agents, agentStates, customPricing, cacheEstimationMode]);

  const sortedRoots = useMemo(
    () => sortTreeNodes(attribution.roots, sortBy),
    [attribution.roots, sortBy],
  );

  const expandableIds = useMemo(() => collectExpandableIds(sortedRoots), [sortedRoots]);

  const isExpanded = (agentId: string): boolean => {
    if (agentId in toggledIds) {
      return toggledIds[agentId];
    }
    if (globalExpandOverride !== null) {
      return globalExpandOverride;
    }
    return defaultExpanded;
  };

  const toggleNode = (agentId: string) => {
    const current = isExpanded(agentId);
    setToggledIds((prev) => ({ ...prev, [agentId]: !current }));
  };

  const handleExpandAll = (expand: boolean) => {
    setToggledIds({});
    setGlobalExpandOverride(expand);
  };

  const visibleRows = useMemo(() => {
    const rows: SubtreeCostNode[] = [];
    const walk = (node: SubtreeCostNode) => {
      rows.push(node);
      if (node.children.length > 0 && isExpanded(node.agentId)) {
        for (const child of node.children) {
          walk(child);
        }
      }
    };
    for (const root of sortedRoots) {
      walk(root);
    }
    return rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedRoots, toggledIds, globalExpandOverride, defaultExpanded]);

  const subagentCount = attribution.flatNodes.filter((n) => n.isSubagent).length;
  const coordinatorCount = attribution.flatNodes.length - subagentCount;

  return (
    <section
      aria-label="Subtree Cost Ledger"
      className={`rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 sm:p-5 ${className}`}
    >
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
            🌳 Hierarchical Subtree Cost & Token Ledger
          </h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Coordinator swarms rolled up across {coordinatorCount} root{coordinatorCount === 1 ? '' : 's'} &{' '}
            {subagentCount} delegated subagent{subagentCount === 1 ? '' : 's'} (
            {formatUsd(attribution.delegatedSubagentCostUsd)} ·{' '}
            {attribution.delegatedCostSharePct.toFixed(1)}% delegated spend)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {expandableIds.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleExpandAll(true)}
                className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono text-[11px]"
              >
                Expand All
              </button>
              <button
                type="button"
                onClick={() => handleExpandAll(false)}
                className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-mono text-[11px]"
              >
                Collapse All
              </button>
            </div>
          )}

          <div className="flex items-center gap-1">
            {(
              [
                { id: 'subtreeCost', label: 'Subtree $' },
                { id: 'subtreeTokens', label: 'Tokens' },
                { id: 'selfCost', label: 'Self $' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className="px-2 py-1 rounded-md border font-mono text-[11px] transition-colors"
                style={
                  sortBy === opt.id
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
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {visibleRows.length === 0 ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] py-8 text-center text-xs text-[var(--text-secondary)]">
          No agent or subagent sessions recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr
                className="border-b border-[var(--border)] text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]"
                style={{ backgroundColor: 'var(--bg-secondary)' }}
              >
                <th className="py-2.5 px-3">Agent / Swarm Hierarchy</th>
                <th className="py-2.5 px-3">Model</th>
                <th className="py-2.5 px-3">Self vs Subtree Tokens</th>
                <th className="py-2.5 px-3">In / Out Split</th>
                <th className="py-2.5 px-3 text-right">Spend & Fleet Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)] text-xs">
              {visibleRows.map((node) => {
                const hasChildren = node.children.length > 0;
                const expanded = isExpanded(node.agentId);
                const selfTokenRatioPct =
                  node.subtreeTotalTokens > 0
                    ? (node.selfTokens / node.subtreeTotalTokens) * 100
                    : 100;
                const shareBarPct =
                  attribution.fleetTotalCostUsd > 0 ? node.costSharePct : node.tokenSharePct;

                return (
                  <tr
                    key={node.agentId}
                    data-testid={`ledger-row-${node.agentId}`}
                    onClick={onSelectAgent ? () => onSelectAgent(node.agentId) : undefined}
                    className={`transition-colors ${
                      node.depth === 0 ? 'bg-[var(--bg-secondary)]/50' : 'bg-transparent'
                    } ${onSelectAgent ? 'cursor-pointer hover:bg-[var(--bg-card-hover)]' : ''}`}
                  >
                    {/* Hierarchy Column */}
                    <td className="py-2.5 px-3">
                      <div
                        className="flex items-center gap-1.5"
                        style={{ paddingLeft: `${node.depth * 18}px` }}
                      >
                        {node.depth > 0 && (
                          <span
                            className="text-[var(--text-secondary)] font-mono text-xs select-none"
                            aria-hidden="true"
                          >
                            └─
                          </span>
                        )}
                        {hasChildren ? (
                          <button
                            type="button"
                            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.agentName} subagents`}
                            aria-expanded={expanded}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleNode(node.agentId);
                            }}
                            className="w-5 h-5 rounded flex items-center justify-center border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] font-mono text-[11px] hover:border-[var(--accent-primary)]"
                          >
                            {expanded ? '▾' : '▸'}
                          </button>
                        ) : (
                          <span className="w-5 inline-block" />
                        )}

                        <span className="text-sm" aria-hidden="true">
                          {node.agentEmoji}
                        </span>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {node.agentName}
                        </span>

                        <span
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded border"
                          style={
                            node.isSubagent
                              ? {
                                  borderColor: 'var(--border)',
                                  color: 'var(--text-secondary)',
                                }
                              : {
                                  borderColor: 'rgba(79, 195, 247, 0.35)',
                                  color: 'var(--accent-primary)',
                                  backgroundColor: 'rgba(79, 195, 247, 0.1)',
                                }
                          }
                        >
                          {node.isSubagent ? `SUB L${node.depth}` : 'ROOT'}
                        </span>

                        {node.descendantCount > 0 && (
                          <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                            (+{node.descendantCount} sub)
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Model Badge Column */}
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)]">
                          {node.resolvedModel.displayName}
                        </span>
                        {node.resolvedModel.isLocalZeroCost && (
                          <span
                            className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border"
                            style={{
                              color: 'var(--accent-success)',
                              borderColor: 'rgba(102, 187, 106, 0.4)',
                              backgroundColor: 'rgba(102, 187, 106, 0.12)',
                            }}
                          >
                            LOCAL $0
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Self vs Subtree Tokens Column */}
                    <td className="py-2.5 px-3 font-mono">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[var(--text-secondary)]">
                          Self:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatCompactTokens(node.selfTokens)}
                          </strong>
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          Subtree:{' '}
                          <strong className="text-[var(--accent-primary)]">
                            {formatCompactTokens(node.subtreeTotalTokens)}
                          </strong>
                        </span>
                      </div>
                      {node.delegatedSubagentTokens > 0 && (
                        <div className="mt-1 h-1.5 w-full rounded-full overflow-hidden flex bg-[var(--bg-primary)]">
                          <div
                            title={`Self: ${formatCompactTokens(node.selfTokens)}`}
                            style={{
                              width: `${selfTokenRatioPct}%`,
                              backgroundColor: 'var(--accent-primary)',
                            }}
                          />
                          <div
                            title={`Delegated Subagents: ${formatCompactTokens(
                              node.delegatedSubagentTokens,
                            )}`}
                            style={{
                              width: `${Math.max(0, 100 - selfTokenRatioPct)}%`,
                              backgroundColor: 'var(--accent-info)',
                            }}
                          />
                        </div>
                      )}
                    </td>

                    {/* Input / Output Split Column */}
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      <div className="text-[var(--text-secondary)]">
                        <span style={{ color: 'var(--accent-primary)' }}>
                          {formatCompactTokens(node.subtreeInputTokens)}
                        </span>{' '}
                        in /{' '}
                        <span style={{ color: 'var(--accent-success)' }}>
                          {formatCompactTokens(node.subtreeOutputTokens)}
                        </span>{' '}
                        out
                      </div>
                      {node.cacheHitRatioPct > 0 && (
                        <div className="text-[10px] text-[var(--accent-success)] mt-0.5">
                          ⚡ {node.cacheHitRatioPct.toFixed(0)}% cache hit
                        </div>
                      )}
                    </td>

                    {/* Spend & Fleet Share Column */}
                    <td className="py-2.5 px-3 text-right font-mono">
                      <div className="flex items-baseline justify-end gap-2">
                        {node.delegatedCostUsd > 0 && (
                          <span className="text-[10px] text-[var(--text-secondary)]">
                            self {formatUsd(node.selfCostUsd)}
                          </span>
                        )}
                        <span
                          className="text-xs font-bold"
                          style={{
                            color: node.resolvedModel.isLocalZeroCost
                              ? 'var(--accent-success)'
                              : 'var(--accent-warning)',
                          }}
                        >
                          {formatUsd(node.subtreeTotalCostUsd)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-end gap-2">
                        <div className="w-16 h-1.5 rounded-full overflow-hidden bg-[var(--bg-primary)]">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(0, shareBarPct))}%`,
                              backgroundColor:
                                attribution.fleetTotalCostUsd > 0
                                  ? 'var(--accent-warning)'
                                  : 'var(--accent-primary)',
                            }}
                          />
                        </div>
                        <span className="text-[10px] text-[var(--text-secondary)] w-11 text-right">
                          {attribution.fleetTotalCostUsd > 0
                            ? `${node.costSharePct.toFixed(1)}%`
                            : `${node.tokenSharePct.toFixed(1)}% tok`}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default SubtreeCostLedger;
