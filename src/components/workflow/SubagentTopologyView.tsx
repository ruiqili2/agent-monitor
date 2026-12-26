'use client';

// ============================================================================
// SubagentTopologyView — Interactive SVG + HTML Hybrid Workflow DAG Canvas
// Features: parent->child trees, animated stroke-dashoffset pulses, live tool
// badges, context/token mini-bars, subtree collapse/expand, zoom/fit, and
// click-to-select node inspector panel.
// ============================================================================

import { useCallback, useMemo, useRef, useState } from 'react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import { BEHAVIOR_INFO, formatTokens } from '@/lib/state-mapper';
import {
  buildWorkflowTopology,
  EDGE_STATUS_META,
  WORKFLOW_STAGE_META,
  type HandoffEvent,
  type WorkflowEdgeStatus,
  type WorkflowNode,
  type WorkflowTopology,
} from '@/lib/workflow-graph';

export interface SubagentTopologyViewProps {
  topology?: WorkflowTopology;
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  handoffs?: HandoffEvent[];
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string | null) => void;
  onChatClick?: (agentId: string) => void;
  onRestartAgent?: (agentId: string) => void;
  className?: string;
}

const MIN_ZOOM = 0.55;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.15;

const ROLE_LABELS: Record<WorkflowNode['role'], string> = {
  coordinator: 'COORDINATOR',
  subagent: 'SUBAGENT',
  verifier: 'VERIFIER',
  peer: 'PEER',
  orphan_subagent: 'ORPHAN',
};

const LEGEND_ITEMS: readonly { status: WorkflowEdgeStatus; label: string }[] = [
  { status: 'active_delegation', label: 'Delegating' },
  { status: 'streaming_result', label: 'Reporting' },
  { status: 'waiting_barrier', label: 'Barrier Wait' },
  { status: 'completed', label: 'Completed' },
  { status: 'error', label: 'Error' },
] as const;

export function SubagentTopologyView({
  topology: topologyProp,
  agents,
  agentStates,
  events = [],
  handoffs,
  selectedAgentId: controlledSelectedId,
  onSelectAgent,
  onChatClick,
  onRestartAgent,
  className = '',
}: SubagentTopologyViewProps) {
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState<number>(1);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const selectedId =
    controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId;

  const handleSelectNode = useCallback(
    (nodeId: string | null) => {
      if (controlledSelectedId === undefined) {
        setInternalSelectedId(nodeId);
      }
      onSelectAgent?.(nodeId);
    },
    [controlledSelectedId, onSelectAgent],
  );

  // Compute effective topology supporting local subtree collapse even if caller
  // only passed `topology` prop.
  const effectiveTopology = useMemo<WorkflowTopology>(() => {
    if (topologyProp && collapsedIds.size === 0) {
      return topologyProp;
    }

    const derivedAgents: AgentConfig[] =
      agents ?? topologyProp?.allNodes.map((n) => n.agent) ?? [];

    const derivedStates: Record<string, AgentDashboardState> =
      agentStates ??
      Object.fromEntries(
        (topologyProp?.allNodes ?? [])
          .filter((n): n is WorkflowNode & { state: AgentDashboardState } => Boolean(n.state))
          .map((n) => [n.id, n.state]),
      );

    const derivedHandoffs = handoffs ?? topologyProp?.handoffs;

    return buildWorkflowTopology(derivedAgents, derivedStates, events, {
      handoffs: derivedHandoffs,
      collapsedNodeIds: collapsedIds,
    });
  }, [topologyProp, agents, agentStates, events, handoffs, collapsedIds]);

  const toggleCollapse = useCallback((nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const expandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + ZOOM_STEP).toFixed(2))));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => Math.max(MIN_ZOOM, Number((prev - ZOOM_STEP).toFixed(2))));
  }, []);

  const handleZoomFit = useCallback(() => {
    const viewportWidth = viewportRef.current?.clientWidth ?? 0;
    if (viewportWidth > 100 && effectiveTopology.canvasWidth > 0) {
      const ratio = (viewportWidth - 24) / effectiveTopology.canvasWidth;
      const clamped = Math.max(MIN_ZOOM, Math.min(1, Number(ratio.toFixed(2))));
      setZoom(clamped);
    } else {
      setZoom(1);
    }
  }, [effectiveTopology.canvasWidth]);

  const selectedNode: WorkflowNode | null = selectedId
    ? effectiveTopology.nodeMap[selectedId] ?? null
    : null;

  const selectedNodeHandoffs = useMemo(() => {
    if (!selectedNode) return [];
    return effectiveTopology.handoffs
      .filter(
        (h) => h.fromAgentId === selectedNode.id || h.toAgentId === selectedNode.id,
      )
      .slice(0, 6);
  }, [effectiveTopology.handoffs, selectedNode]);

  const scaledWidth = Math.round(effectiveTopology.canvasWidth * zoom);
  const scaledHeight = Math.round(effectiveTopology.canvasHeight * zoom);

  return (
    <section
      data-testid="subagent-topology-view"
      className={`rounded-xl border overflow-hidden ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
      }}
    >
      {/* Scoped keyframes for SVG stroke-dashoffset pulse animation */}
      <style>{`
        @keyframes wf-dash-forward {
          from { stroke-dashoffset: 28; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes wf-dash-reverse {
          from { stroke-dashoffset: 0; }
          to { stroke-dashoffset: 28; }
        }
        .wf-edge-delegating {
          stroke-dasharray: 8 6;
          animation: wf-dash-forward 0.9s linear infinite;
        }
        .wf-edge-reporting {
          stroke-dasharray: 8 6;
          animation: wf-dash-reverse 0.85s linear infinite;
        }
        .wf-edge-error {
          stroke-dasharray: 6 5;
          animation: wf-dash-forward 0.55s linear infinite;
        }
      `}</style>

      {/* Header & Controls Toolbar */}
      <div
        className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 px-4 py-3 border-b"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-secondary)' }}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            className="font-pixel text-xs sm:text-sm flex items-center gap-2"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>🕸️</span>
            <span>Subagent Topology</span>
          </h2>
          <span
            className="text-[11px] font-mono px-2 py-0.5 rounded-full border"
            style={{
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
              backgroundColor: 'var(--bg-primary)',
            }}
          >
            {effectiveTopology.totals.visibleAgents}/{effectiveTopology.totals.totalAgents} nodes ·{' '}
            {effectiveTopology.edges.length} edges
          </span>

          {/* Edge Status Legend */}
          <div className="hidden lg:flex items-center gap-3 ml-2">
            {LEGEND_ITEMS.map((item) => {
              const meta = EDGE_STATUS_META[item.status];
              return (
                <span
                  key={item.status}
                  className="inline-flex items-center gap-1 text-[10px] font-mono"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: meta.cssColor }}
                  />
                  <span>{item.label}</span>
                </span>
              );
            })}
          </div>
        </div>

        {/* Zoom / Fit / Expand Controls */}
        <div className="flex items-center gap-1.5">
          {collapsedIds.size > 0 && (
            <button
              type="button"
              data-testid="topology-expand-all"
              onClick={expandAll}
              className="rounded-lg border px-2.5 py-1 text-[11px] font-mono cursor-pointer transition-colors"
              style={{
                borderColor: 'var(--accent-warning)',
                color: 'var(--accent-warning)',
                backgroundColor:
                  'color-mix(in srgb, var(--accent-warning) 14%, transparent)',
              }}
            >
              Expand All ({collapsedIds.size})
            </button>
          )}

          <button
            type="button"
            data-testid="topology-zoom-out"
            onClick={handleZoomOut}
            aria-label="Zoom out"
            className="rounded-lg border px-2 py-1 text-xs font-mono cursor-pointer hover:opacity-80"
            style={{
              backgroundColor: 'var(--bg-primary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            −
          </button>

          <span
            data-testid="topology-zoom-value"
            className="min-w-[46px] text-center text-[11px] font-mono"
            style={{ color: 'var(--text-secondary)' }}
          >
            {Math.round(zoom * 100)}%
          </span>

          <button
            type="button"
            data-testid="topology-zoom-in"
            onClick={handleZoomIn}
            aria-label="Zoom in"
            className="rounded-lg border px-2 py-1 text-xs font-mono cursor-pointer hover:opacity-80"
            style={{
              backgroundColor: 'var(--bg-primary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            +
          </button>

          <button
            type="button"
            data-testid="topology-zoom-fit"
            onClick={handleZoomFit}
            className="rounded-lg border px-2.5 py-1 text-[11px] font-mono cursor-pointer hover:opacity-80"
            style={{
              backgroundColor: 'var(--bg-primary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            Fit
          </button>
        </div>
      </div>

      {/* Main Body: DAG Viewport + Optional Node Inspector */}
      <div className="flex flex-col xl:flex-row">
        {/* Scrollable DAG Canvas Viewport */}
        <div
          ref={viewportRef}
          className="flex-1 overflow-auto relative min-h-[300px]"
          style={{ backgroundColor: 'var(--bg-primary)' }}
          onClick={() => handleSelectNode(null)}
        >
          {effectiveTopology.nodes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
              <span className="text-3xl mb-2">🕸️</span>
              <p className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
                No active agent sessions in topology yet.
              </p>
            </div>
          ) : (
            <div
              style={{
                width: scaledWidth,
                height: scaledHeight,
                position: 'relative',
              }}
            >
              <div
                data-testid="topology-scaled-stage"
                style={{
                  width: effectiveTopology.canvasWidth,
                  height: effectiveTopology.canvasHeight,
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top left',
                  position: 'relative',
                }}
              >
                {/* SVG Edges & Grid Layer */}
                <svg
                  data-testid="topology-svg-layer"
                  width={effectiveTopology.canvasWidth}
                  height={effectiveTopology.canvasHeight}
                  className="absolute inset-0 pointer-events-none"
                >
                  <defs>
                    <pattern
                      id="wf-dot-grid"
                      width="24"
                      height="24"
                      patternUnits="userSpaceOnUse"
                    >
                      <circle cx="2" cy="2" r="1" fill="var(--border)" />
                    </pattern>
                  </defs>

                  <rect
                    width={effectiveTopology.canvasWidth}
                    height={effectiveTopology.canvasHeight}
                    fill="url(#wf-dot-grid)"
                  />

                  {effectiveTopology.edges.map((edge) => {
                    const edgeMeta = EDGE_STATUS_META[edge.status];
                    const midX = Math.round((edge.sourceX + edge.targetX) / 2);
                    const midY = Math.round((edge.sourceY + edge.targetY) / 2);

                    const animClass =
                      edge.status === 'active_delegation'
                        ? 'wf-edge-delegating'
                        : edge.status === 'streaming_result'
                          ? 'wf-edge-reporting'
                          : edge.status === 'error'
                            ? 'wf-edge-error'
                            : '';

                    const isHighlighted =
                      selectedId === edge.sourceId || selectedId === edge.targetId;

                    return (
                      <g key={edge.id} data-testid={`topology-edge-${edge.id}`} data-status={edge.status}>
                        {/* Base subtle rail */}
                        <path
                          d={edge.pathD}
                          fill="none"
                          stroke="var(--border)"
                          strokeWidth={isHighlighted ? 3.5 : 2.5}
                        />

                        {/* Foreground status path */}
                        <path
                          d={edge.pathD}
                          fill="none"
                          stroke={edgeMeta.cssColor}
                          strokeWidth={isHighlighted ? 3 : 2}
                          strokeDasharray={
                            edge.status === 'waiting_barrier' ? '4 5' : undefined
                          }
                          strokeOpacity={edge.status === 'completed' ? 0.65 : 0.95}
                          className={animClass}
                        />

                        {/* Target port dot */}
                        <circle
                          cx={edge.targetX}
                          cy={edge.targetY}
                          r={4}
                          fill={edgeMeta.cssColor}
                        />

                        {/* Source port dot */}
                        <circle
                          cx={edge.sourceX}
                          cy={edge.sourceY}
                          r={3.5}
                          fill={edgeMeta.cssColor}
                        />

                        {/* Midpoint Edge Label Pill */}
                        <g transform={`translate(${midX}, ${midY})`}>
                          <rect
                            x={-44}
                            y={-9}
                            width={88}
                            height={18}
                            rx={9}
                            fill="var(--bg-secondary)"
                            stroke={edgeMeta.cssColor}
                            strokeWidth={1}
                            opacity={0.94}
                          />
                          <text
                            x={0}
                            y={3}
                            textAnchor="middle"
                            fontSize={9}
                            fontFamily="JetBrains Mono, monospace"
                            fill="var(--text-primary)"
                          >
                            {edge.label.length > 13
                              ? `${edge.label.slice(0, 12)}…`
                              : edge.label}
                          </text>
                        </g>
                      </g>
                    );
                  })}
                </svg>

                {/* HTML Node Cards Layer */}
                {effectiveTopology.nodes.map((node) => {
                  const behaviorInfo = BEHAVIOR_INFO[node.behavior];
                  const isSelected = selectedId === node.id;
                  const ctxColor =
                    node.contextSaturationPct >= 80
                      ? 'var(--accent-danger)'
                      : node.contextSaturationPct >= 55
                        ? 'var(--accent-warning)'
                        : 'var(--accent-success)';

                  const borderColor = isSelected
                    ? 'var(--accent-primary)'
                    : node.isBlocked
                      ? 'var(--accent-danger)'
                      : node.isBottleneck
                        ? 'var(--accent-warning)'
                        : `${behaviorInfo.neonColor}55`;

                  return (
                    <div
                      key={node.id}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      data-testid={`topology-node-${node.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSelectNode(isSelected ? null : node.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelectNode(isSelected ? null : node.id);
                        }
                      }}
                      className="absolute rounded-xl p-2.5 transition-shadow cursor-pointer select-none flex flex-col justify-between"
                      style={{
                        left: node.x,
                        top: node.y,
                        width: node.width,
                        height: node.height,
                        backgroundColor: 'var(--bg-card)',
                        border: `${isSelected ? '2px' : '1px'} solid ${borderColor}`,
                        boxShadow: isSelected
                          ? '0 0 0 3px color-mix(in srgb, var(--accent-primary) 25%, transparent)'
                          : `0 4px 16px rgba(0, 0, 0, 0.28)`,
                      }}
                    >
                      {/* Top Row: Role Badge + Collapse Toggle */}
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded"
                            style={{
                              backgroundColor:
                                node.role === 'coordinator'
                                  ? 'color-mix(in srgb, var(--accent-primary) 20%, transparent)'
                                  : node.role === 'verifier'
                                    ? 'color-mix(in srgb, var(--accent-info) 20%, transparent)'
                                    : node.isOrphan
                                      ? 'color-mix(in srgb, var(--accent-warning) 22%, transparent)'
                                      : 'var(--bg-secondary)',
                              color:
                                node.role === 'coordinator'
                                  ? 'var(--accent-primary)'
                                  : node.role === 'verifier'
                                    ? 'var(--accent-info)'
                                    : node.isOrphan
                                      ? 'var(--accent-warning)'
                                      : 'var(--text-secondary)',
                            }}
                          >
                            {ROLE_LABELS[node.role]}
                            {node.depth > 0 ? `·D${node.depth}` : ''}
                          </span>

                          {node.isBlocked ? (
                            <span
                              className="text-[9px] font-mono px-1 rounded"
                              style={{
                                backgroundColor:
                                  'color-mix(in srgb, var(--accent-danger) 22%, transparent)',
                                color: 'var(--accent-danger)',
                              }}
                              title={node.bottleneckReason}
                            >
                              BLOCKED
                            </span>
                          ) : node.isBottleneck ? (
                            <span
                              className="text-[9px] font-mono px-1 rounded"
                              style={{
                                backgroundColor:
                                  'color-mix(in srgb, var(--accent-warning) 22%, transparent)',
                                color: 'var(--accent-warning)',
                              }}
                              title={node.bottleneckReason}
                            >
                              BOTTLENECK
                            </span>
                          ) : null}
                        </div>

                        {node.childIds.length > 0 && (
                          <button
                            type="button"
                            data-testid={`collapse-toggle-${node.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleCollapse(node.id);
                            }}
                            title={
                              node.isCollapsed
                                ? `Expand ${node.hiddenChildCount} hidden descendant(s)`
                                : `Collapse subtree (${node.childIds.length} direct children)`
                            }
                            className="rounded px-1.5 py-0.5 text-[10px] font-mono border cursor-pointer hover:opacity-90"
                            style={{
                              backgroundColor: 'var(--bg-secondary)',
                              borderColor: 'var(--border)',
                              color: node.isCollapsed
                                ? 'var(--accent-warning)'
                                : 'var(--text-secondary)',
                            }}
                          >
                            {node.isCollapsed
                              ? `▸ +${node.hiddenChildCount}`
                              : `▾ ${node.childIds.length}`}
                          </button>
                        )}
                      </div>

                      {/* Middle Row: Agent Name + Live Behavior & Tool */}
                      <div className="min-w-0 my-0.5">
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="text-sm flex-shrink-0">{node.agent.emoji}</span>
                            <span
                              className="text-xs font-semibold truncate"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {node.agent.name}
                            </span>
                          </div>
                          <span
                            className="text-[10px] font-mono px-1.5 py-0.5 rounded-full flex-shrink-0"
                            style={{
                              backgroundColor: `${behaviorInfo.neonColor}20`,
                              color: behaviorInfo.neonColor,
                            }}
                          >
                            {behaviorInfo.emoji} {behaviorInfo.label}
                          </span>
                        </div>

                        {node.toolName ? (
                          <div
                            className="text-[10px] font-mono truncate mt-0.5"
                            style={{ color: 'var(--accent-warning)' }}
                          >
                            🔧 {node.toolName}
                            {node.toolPhase ? ` (${node.toolPhase})` : ''}
                          </div>
                        ) : (
                          <div
                            className="text-[10px] truncate mt-0.5"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {node.statusSummary}
                          </div>
                        )}
                      </div>

                      {/* Bottom Row: Context Saturation Mini-Bar & Token Rollup */}
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="text-[9px] font-mono"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            ctx {node.contextSaturationPct}%
                          </span>
                          <div
                            className="flex-1 h-1.5 rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--bg-secondary)' }}
                          >
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${node.contextSaturationPct}%`,
                                backgroundColor: ctxColor,
                              }}
                            />
                          </div>
                          <span
                            className="text-[9px] font-mono"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {formatTokens(node.totalTokens)}
                          </span>
                        </div>

                        {node.childIds.length > 0 && (
                          <div
                            className="flex items-center justify-between text-[9px] font-mono"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <span>
                              ∑ Subtree: {formatTokens(node.subtree.totalTokens)}
                            </span>
                            <span>{node.subtree.progressPct}% complete</span>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Click-to-Select Node Inspector Drawer */}
        {selectedNode && (
          <aside
            data-testid="topology-node-inspector"
            className="w-full xl:w-88 border-t xl:border-t-0 xl:border-l p-4 space-y-4 flex-shrink-0"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
            }}
          >
            {/* Inspector Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xl">{selectedNode.agent.emoji}</span>
                  <h3
                    className="font-semibold text-sm truncate"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {selectedNode.agent.name}
                  </h3>
                </div>
                <div
                  className="text-[11px] font-mono mt-0.5 truncate"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {ROLE_LABELS[selectedNode.role]} · Depth {selectedNode.depth}
                  {selectedNode.agent.model
                    ? ` · ${selectedNode.agent.modelProvider ? `${selectedNode.agent.modelProvider}/` : ''}${selectedNode.agent.model}`
                    : ''}
                </div>
              </div>

              <button
                type="button"
                data-testid="close-inspector-btn"
                onClick={() => handleSelectNode(null)}
                aria-label="Close inspector"
                className="rounded-lg px-2 py-1 text-xs font-mono cursor-pointer hover:bg-white/10"
                style={{ color: 'var(--text-secondary)' }}
              >
                ✕
              </button>
            </div>

            {/* Bottleneck / Blocked Diagnostic Banner */}
            {(selectedNode.isBlocked || selectedNode.isBottleneck) && (
              <div
                className="rounded-lg border px-3 py-2 text-xs font-mono"
                style={{
                  borderColor: selectedNode.isBlocked
                    ? 'var(--accent-danger)'
                    : 'var(--accent-warning)',
                  backgroundColor: selectedNode.isBlocked
                    ? 'color-mix(in srgb, var(--accent-danger) 14%, transparent)'
                    : 'color-mix(in srgb, var(--accent-warning) 14%, transparent)',
                  color: selectedNode.isBlocked
                    ? 'var(--accent-danger)'
                    : 'var(--accent-warning)',
                }}
              >
                {selectedNode.isBlocked ? '🚨 ' : '⚠️ '}
                {selectedNode.bottleneckReason ?? 'Workflow bottleneck detected'}
              </div>
            )}

            {/* Live Execution Summary */}
            <div
              className="rounded-lg border p-3 space-y-1.5"
              style={{
                backgroundColor: 'var(--bg-primary)',
                borderColor: 'var(--border)',
              }}
            >
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span style={{ color: 'var(--text-secondary)' }}>Stage</span>
                <span style={{ color: 'var(--accent-primary)' }}>
                  {WORKFLOW_STAGE_META[selectedNode.stage].emoji}{' '}
                  {WORKFLOW_STAGE_META[selectedNode.stage].label}
                </span>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-primary)' }}>
                {selectedNode.statusSummary}
              </p>
              {selectedNode.toolName && (
                <div
                  className="text-[11px] font-mono"
                  style={{ color: 'var(--accent-warning)' }}
                >
                  Tool: {selectedNode.toolName}
                  {selectedNode.toolPhase ? ` (${selectedNode.toolPhase})` : ''}
                </div>
              )}
              {selectedNode.state?.currentTask?.title && (
                <div
                  className="text-[11px] font-mono truncate"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Task: {selectedNode.state.currentTask.title}
                </div>
              )}
            </div>

            {/* Token & Context Window Breakdown */}
            <div
              className="rounded-lg border p-3 space-y-2"
              style={{
                backgroundColor: 'var(--bg-primary)',
                borderColor: 'var(--border)',
              }}
            >
              <div
                className="text-[10px] font-mono uppercase tracking-wider"
                style={{ color: 'var(--text-secondary)' }}
              >
                Token & Context Telemetry
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded p-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                  <div className="text-[9px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Input
                  </div>
                  <div className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {formatTokens(selectedNode.inputTokens)}
                  </div>
                </div>
                <div className="rounded p-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                  <div className="text-[9px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Output
                  </div>
                  <div className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {formatTokens(selectedNode.outputTokens)}
                  </div>
                </div>
                <div className="rounded p-1.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                  <div className="text-[9px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                    Total
                  </div>
                  <div className="text-xs font-mono font-semibold" style={{ color: 'var(--accent-primary)' }}>
                    {formatTokens(selectedNode.totalTokens)}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[10px] font-mono mb-1">
                  <span style={{ color: 'var(--text-secondary)' }}>Context Window</span>
                  <span style={{ color: 'var(--text-primary)' }}>
                    {formatTokens(selectedNode.contextTokens)} /{' '}
                    {formatTokens(selectedNode.maxContextTokens)} ({selectedNode.contextSaturationPct}
                    %)
                  </span>
                </div>
                <div
                  className="h-2 rounded-full overflow-hidden"
                  style={{ backgroundColor: 'var(--bg-secondary)' }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${selectedNode.contextSaturationPct}%`,
                      backgroundColor:
                        selectedNode.contextSaturationPct >= 80
                          ? 'var(--accent-danger)'
                          : 'var(--accent-primary)',
                    }}
                  />
                </div>
              </div>

              {selectedNode.subtree.descendantCount > 0 && (
                <div
                  className="pt-2 border-t text-[11px] font-mono flex items-center justify-between"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <span>
                    Subtree ({selectedNode.subtree.descendantCount} subagent
                    {selectedNode.subtree.descendantCount === 1 ? '' : 's'})
                  </span>
                  <span style={{ color: 'var(--accent-success)' }}>
                    {formatTokens(selectedNode.subtree.totalTokens)} ·{' '}
                    {selectedNode.subtree.progressPct}%
                  </span>
                </div>
              )}
            </div>

            {/* Parent / Child Lineage Navigation */}
            {(selectedNode.parentId || selectedNode.childIds.length > 0) && (
              <div className="space-y-2">
                <div
                  className="text-[10px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Hierarchy Lineage
                </div>
                {selectedNode.parentId && effectiveTopology.nodeMap[selectedNode.parentId] && (
                  <div>
                    <span
                      className="text-[10px] font-mono mr-1.5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Parent:
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectNode(selectedNode.parentId)}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-mono cursor-pointer hover:opacity-85"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        borderColor: 'var(--border)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      <span>
                        {effectiveTopology.nodeMap[selectedNode.parentId].agent.emoji}
                      </span>
                      <span>
                        {effectiveTopology.nodeMap[selectedNode.parentId].agent.name}
                      </span>
                    </button>
                  </div>
                )}

                {selectedNode.childIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedNode.childIds.map((childId) => {
                      const child = effectiveTopology.nodeMap[childId];
                      if (!child) return null;
                      return (
                        <button
                          key={childId}
                          type="button"
                          onClick={() => handleSelectNode(childId)}
                          className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-mono cursor-pointer hover:opacity-85"
                          style={{
                            backgroundColor: 'var(--bg-primary)',
                            borderColor: 'var(--border)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          <span>{child.agent.emoji}</span>
                          <span>{child.agent.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Recent Handoffs Involving Selected Node */}
            {selectedNodeHandoffs.length > 0 && (
              <div className="space-y-1.5">
                <div
                  className="text-[10px] font-mono uppercase tracking-wider"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Recent Handoffs ({selectedNodeHandoffs.length})
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {selectedNodeHandoffs.map((ho) => (
                    <div
                      key={ho.id}
                      className="rounded border px-2 py-1.5 text-[11px]"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        borderColor: 'var(--border)',
                      }}
                    >
                      <div
                        className="font-mono text-[10px]"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        {ho.fromAgentEmoji} {ho.fromAgentName} → {ho.toAgentEmoji}{' '}
                        {ho.toAgentName}
                      </div>
                      <div
                        className="truncate mt-0.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {ho.summary}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Optional Operator Actions */}
            {(onChatClick || onRestartAgent) && (
              <div className="flex items-center gap-2 pt-1">
                {onChatClick && (
                  <button
                    type="button"
                    onClick={() => onChatClick(selectedNode.id)}
                    className="flex-1 rounded-lg border px-3 py-1.5 text-xs font-mono cursor-pointer hover:opacity-90"
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--accent-primary) 16%, transparent)',
                      borderColor: 'var(--accent-primary)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    💬 Direct Chat
                  </button>
                )}
                {onRestartAgent && (
                  <button
                    type="button"
                    onClick={() => onRestartAgent(selectedNode.id)}
                    className="rounded-lg border px-3 py-1.5 text-xs font-mono cursor-pointer hover:opacity-90"
                    style={{
                      backgroundColor: 'var(--bg-primary)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    🔄 Reset
                  </button>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}

export default SubagentTopologyView;
