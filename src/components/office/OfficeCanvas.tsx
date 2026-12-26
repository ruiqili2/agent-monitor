// ============================================================================
// OfficeCanvas — Main canvas rendering the full office scene + Swarm HUD Overlay
// ============================================================================

'use client';

import { useRef, useEffect, useState, useMemo, useCallback, type MouseEvent } from 'react';
import type {
  OfficeState,
  AgentConfig,
  AgentDashboardState,
  OwnerConfig,
} from '@/lib/types';
import { BEHAVIOR_INFO, formatTokens } from '@/lib/state-mapper';
import { renderFrame } from '@/engine/canvas';
import {
  buildOfficeChoreography,
  findAgentAtScreenPos,
  isSubagentActiveForBeam,
  type ChoreographedAgent,
  type OfficeFilterMode,
} from '@/office/choreography';

export interface OfficeCanvasProps {
  officeState: OfficeState;
  agents: AgentConfig[];
  owner: OwnerConfig;
  onTick: () => void;
  /** Internal canvas resolution width */
  width?: number;
  /** Internal canvas resolution height */
  height?: number;
  /** CSS display width (if different from canvas resolution) */
  displayWidth?: number;
  /** CSS display height (if different from canvas resolution) */
  displayHeight?: number;
  className?: string;
  scale?: number;
  demoMode?: boolean;
  connected?: boolean;
  /** Live agent dashboard states for rich tool/token/behavior choreography */
  agentStates?: Record<string, AgentDashboardState>;
  /** Optional controlled filter mode ('all' | 'coordinators' | 'active_subtree') */
  filterMode?: OfficeFilterMode;
  onFilterModeChange?: (mode: OfficeFilterMode) => void;
  /** Optional controlled selected agent ID */
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string | null) => void;
  /** Optional controlled hovered agent ID */
  hoveredAgentId?: string | null;
  onHoverAgent?: (agentId: string | null) => void;
  /** Optional controlled toggle for Coordinator ↔ Subagent delegation beams */
  showBeams?: boolean;
  onToggleBeams?: (show: boolean) => void;
  /** Optional controlled toggle for floating Live Tool Labels */
  showHudLabels?: boolean;
  onToggleHudLabels?: (show: boolean) => void;
  /** Show top overlay filter & toggle bar (default true) */
  showOverlayControls?: boolean;
  /** Show inline Agent & Subtree HUD Card when an agent is clicked (default true) */
  showInlineInspector?: boolean;
  /** Optional callback to open chat window for an inspected agent */
  onOpenChat?: (agentId: string) => void;
}

export default function OfficeCanvasInner({
  officeState,
  agents,
  owner,
  onTick,
  width = 1100,
  height = 620,
  displayWidth,
  displayHeight,
  className = '',
  scale = 1,
  demoMode = true,
  connected = false,
  agentStates,
  filterMode: controlledFilterMode,
  onFilterModeChange,
  selectedAgentId: controlledSelectedId,
  onSelectAgent,
  hoveredAgentId: controlledHoveredId,
  onHoverAgent,
  showBeams: controlledShowBeams,
  onToggleBeams,
  showHudLabels: controlledShowHudLabels,
  onToggleHudLabels,
  showOverlayControls = true,
  showInlineInspector = true,
  onOpenChat,
}: OfficeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  // Uncontrolled internal states when props are omitted
  const [internalFilterMode, setInternalFilterMode] = useState<OfficeFilterMode>('all');
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [internalHoveredId, setInternalHoveredId] = useState<string | null>(null);
  const [internalShowBeams, setInternalShowBeams] = useState<boolean>(true);
  const [internalShowHudLabels, setInternalShowHudLabels] = useState<boolean>(false);

  const effectiveFilterMode = controlledFilterMode ?? internalFilterMode;
  const effectiveSelectedId =
    controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId;
  const effectiveHoveredId =
    controlledHoveredId !== undefined ? controlledHoveredId : internalHoveredId;
  const effectiveShowBeams = controlledShowBeams ?? internalShowBeams;
  const effectiveShowHudLabels = controlledShowHudLabels ?? internalShowHudLabels;

  const setFilterMode = useCallback(
    (mode: OfficeFilterMode) => {
      if (controlledFilterMode === undefined) setInternalFilterMode(mode);
      onFilterModeChange?.(mode);
    },
    [controlledFilterMode, onFilterModeChange],
  );

  const selectAgent = useCallback(
    (id: string | null) => {
      if (controlledSelectedId === undefined) setInternalSelectedId(id);
      onSelectAgent?.(id);
    },
    [controlledSelectedId, onSelectAgent],
  );

  const hoverAgent = useCallback(
    (id: string | null) => {
      if (controlledHoveredId === undefined) setInternalHoveredId(id);
      onHoverAgent?.(id);
    },
    [controlledHoveredId, onHoverAgent],
  );

  const toggleBeams = useCallback(
    (next: boolean) => {
      if (controlledShowBeams === undefined) setInternalShowBeams(next);
      onToggleBeams?.(next);
    },
    [controlledShowBeams, onToggleBeams],
  );

  const toggleHudLabels = useCallback(
    (next: boolean) => {
      if (controlledShowHudLabels === undefined) setInternalShowHudLabels(next);
      onToggleHudLabels?.(next);
    },
    [controlledShowHudLabels, onToggleHudLabels],
  );

  const choreographyPlan = useMemo(
    () =>
      buildOfficeChoreography(officeState, agents, agentStates, {
        filterMode: effectiveFilterMode,
        selectedAgentId: effectiveSelectedId,
        hoveredAgentId: effectiveHoveredId,
        showBeams: effectiveShowBeams,
        showHudLabels: effectiveShowHudLabels,
      }),
    [
      officeState,
      agents,
      agentStates,
      effectiveFilterMode,
      effectiveSelectedId,
      effectiveHoveredId,
      effectiveShowBeams,
      effectiveShowHudLabels,
    ],
  );

  const latestAgentsRef = useRef<ChoreographedAgent[]>(choreographyPlan.agents);
  useEffect(() => {
    latestAgentsRef.current = choreographyPlan.agents;
  }, [choreographyPlan.agents]);

  // Store latest props in refs so the animation loop always sees current values
  const propsRef = useRef({
    officeState,
    agents,
    agentStates,
    owner,
    connected,
    demoMode,
    onTick,
    width,
    height,
    scale,
    effectiveFilterMode,
    effectiveSelectedId,
    effectiveHoveredId,
    effectiveShowBeams,
    effectiveShowHudLabels,
  });
  useEffect(() => {
    propsRef.current = {
      officeState,
      agents,
      agentStates,
      owner,
      connected,
      demoMode,
      onTick,
      width,
      height,
      scale,
      effectiveFilterMode,
      effectiveSelectedId,
      effectiveHoveredId,
      effectiveShowBeams,
      effectiveShowHudLabels,
    };
  });

  useEffect(() => {
    const render = (timestamp: number) => {
      const {
        officeState: os,
        agents: ag,
        agentStates: ast,
        owner: ow,
        connected: cn,
        demoMode: dm,
        onTick: ot,
        width: w,
        height: h,
        scale: sc,
        effectiveFilterMode: fm,
        effectiveSelectedId: selId,
        effectiveHoveredId: hovId,
        effectiveShowBeams: sb,
        effectiveShowHudLabels: shl,
      } = propsRef.current;

      if (timestamp - lastTimeRef.current >= 1000 / 30) {
        lastTimeRef.current = timestamp;
        ot();

        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.save();
            if (sc !== 1) {
              ctx.scale(sc, sc);
            }

            const plan = renderFrame(ctx, w, h, os, {
              agents: ag,
              agentStates: ast,
              owner: ow,
              connected: cn,
              demoMode: dm,
              filterMode: fm,
              selectedAgentId: selId,
              hoveredAgentId: hovId,
              showBeams: sb,
              showHudLabels: shl,
            });
            latestAgentsRef.current = plan.agents;

            ctx.restore();
          }
        }
      }

      animRef.current = requestAnimationFrame(render);
    };

    animRef.current = requestAnimationFrame(render);
    return () => {
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
      }
    };
  }, []);

  const cssWidth = displayWidth ?? width;
  const cssHeight = displayHeight ?? height;

  const toCanvasCoords = useCallback(
    (e: MouseEvent<HTMLCanvasElement>): { x: number; y: number } => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      const effectiveW = rect.width > 0 ? rect.width : cssWidth;
      const effectiveH = rect.height > 0 ? rect.height : cssHeight;
      return {
        x: ((e.clientX - rect.left) / effectiveW) * width,
        y: ((e.clientY - rect.top) / effectiveH) * height,
      };
    },
    [cssWidth, cssHeight, width, height],
  );

  const handleCanvasMouseMove = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      const { x, y } = toCanvasCoords(e);
      const hit = findAgentAtScreenPos(latestAgentsRef.current, x, y);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== effectiveHoveredId) {
        hoverAgent(nextHover);
      }
    },
    [toCanvasCoords, effectiveHoveredId, hoverAgent],
  );

  const handleCanvasMouseLeave = useCallback(() => {
    if (effectiveHoveredId !== null) {
      hoverAgent(null);
    }
  }, [effectiveHoveredId, hoverAgent]);

  const handleCanvasClick = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      const { x, y } = toCanvasCoords(e);
      const hit = findAgentAtScreenPos(latestAgentsRef.current, x, y);
      if (hit) {
        selectAgent(hit.id === effectiveSelectedId ? null : hit.id);
      } else if (effectiveSelectedId !== null) {
        selectAgent(null);
      }
    },
    [toCanvasCoords, effectiveSelectedId, selectAgent],
  );

  const selectedChoreographed = useMemo(
    () =>
      effectiveSelectedId
        ? choreographyPlan.agents.find((a) => a.id === effectiveSelectedId) ?? null
        : null,
    [choreographyPlan.agents, effectiveSelectedId],
  );

  const selectedDashState = selectedChoreographed
    ? agentStates?.[selectedChoreographed.id]
    : undefined;

  const parentChoreographed = useMemo(() => {
    const pid = selectedChoreographed?.hierarchy.parentId;
    if (!pid) return null;
    return choreographyPlan.agents.find((a) => a.id === pid) ?? null;
  }, [choreographyPlan.agents, selectedChoreographed]);

  const childChoreographedList = useMemo(() => {
    if (!selectedChoreographed) return [];
    const childSet = new Set(selectedChoreographed.hierarchy.subagentIds);
    return choreographyPlan.agents.filter((a) => childSet.has(a.id));
  }, [choreographyPlan.agents, selectedChoreographed]);

  // Context / token bar calculation
  const tokenMetrics = useMemo(() => {
    const totalTokens = selectedDashState?.totalTokens ?? 0;
    const contextTokens = selectedDashState?.contextTokens;
    const maxContextTokens = selectedDashState?.maxContextTokens;
    const hasExactContext =
      typeof contextTokens === 'number' &&
      typeof maxContextTokens === 'number' &&
      maxContextTokens > 0;

    const used = hasExactContext ? contextTokens : totalTokens;
    const cap = hasExactContext ? maxContextTokens : 128_000;
    const pct = Math.min(100, Math.max(0, Math.round((used / cap) * 100)));

    return {
      totalTokens,
      inputTokens: selectedDashState?.inputTokens,
      outputTokens: selectedDashState?.outputTokens,
      hasExactContext,
      used,
      cap,
      pct,
    };
  }, [selectedDashState]);

  return (
    <div
      className="relative inline-flex items-center justify-center max-w-full select-none"
      data-testid="office-canvas-container"
    >
      <canvas
        ref={canvasRef}
        data-testid="office-canvas"
        width={Math.round(width * scale)}
        height={Math.round(height * scale)}
        onMouseMove={handleCanvasMouseMove}
        onMouseLeave={handleCanvasMouseLeave}
        onClick={handleCanvasClick}
        className={`rounded-xl ${effectiveHoveredId ? 'cursor-pointer' : 'cursor-default'} ${className}`}
        style={{
          width: cssWidth,
          height: cssHeight,
          maxWidth: '100%',
          imageRendering: 'pixelated',
          backgroundColor: '#0a0a0f',
        }}
      />

      {/* Top Overlay Filter & Visual Choreography Toggles */}
      {showOverlayControls && (
        <div
          className="absolute top-2.5 left-3 right-3 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none z-10"
          data-testid="office-overlay-controls"
        >
          <div className="flex flex-wrap items-center gap-1 pointer-events-auto rounded-lg px-2 py-1 backdrop-blur-md bg-black/65 border border-white/15">
            {(
              [
                { id: 'all', label: 'All Agents', count: choreographyPlan.summary.totalCount },
                { id: 'coordinators', label: 'Coordinators Only', count: choreographyPlan.summary.coordinatorCount },
                { id: 'active_subtree', label: 'Active Subtree', count: null },
              ] as const
            ).map((tab) => {
              const active = effectiveFilterMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  aria-pressed={active}
                  className={`text-[10px] font-mono px-2 py-0.5 rounded transition-colors ${
                    active
                      ? 'bg-cyan-400/25 text-cyan-200 border border-cyan-400/60'
                      : 'text-slate-300 hover:bg-white/10 border border-transparent'
                  }`}
                >
                  {tab.label}
                  {tab.count !== null ? ` (${tab.count})` : ''}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1 pointer-events-auto rounded-lg px-2 py-1 backdrop-blur-md bg-black/65 border border-white/15">
            <button
              type="button"
              onClick={() => toggleBeams(!effectiveShowBeams)}
              aria-pressed={effectiveShowBeams}
              className={`text-[10px] font-mono px-2 py-0.5 rounded transition-colors ${
                effectiveShowBeams
                  ? 'bg-emerald-400/20 text-emerald-200 border border-emerald-400/50'
                  : 'text-slate-400 hover:bg-white/10 border border-transparent'
              }`}
            >
              🛰️ Delegation Beams
              {effectiveShowBeams && choreographyPlan.summary.activeBeamCount > 0
                ? ` (${choreographyPlan.summary.activeBeamCount})`
                : ''}
            </button>

            <button
              type="button"
              onClick={() => toggleHudLabels(!effectiveShowHudLabels)}
              aria-pressed={effectiveShowHudLabels}
              className={`text-[10px] font-mono px-2 py-0.5 rounded transition-colors ${
                effectiveShowHudLabels
                  ? 'bg-amber-400/20 text-amber-200 border border-amber-400/50'
                  : 'text-slate-400 hover:bg-white/10 border border-transparent'
              }`}
            >
              🏷️ Live Tool Labels
            </button>
          </div>
        </div>
      )}

      {/* Inline Agent & Subtree HUD Card */}
      {showInlineInspector && selectedChoreographed && (
        <div
          data-testid="agent-subtree-hud-card"
          className="absolute bottom-3 right-3 w-72 sm:w-80 max-h-[82%] overflow-y-auto rounded-xl p-3 font-mono text-xs backdrop-blur-md bg-slate-950/90 border border-cyan-400/40 shadow-2xl z-20 text-slate-100"
        >
          {/* Card Header */}
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-white/10">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm">{selectedChoreographed.agent.emoji}</span>
                <span
                  className="font-bold truncate text-sm"
                  style={{ color: selectedChoreographed.agent.color }}
                >
                  {selectedChoreographed.agent.name}
                </span>
                {selectedChoreographed.hierarchy.isCoordinator && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40">
                    👑 Lead ×{selectedChoreographed.hierarchy.totalSubagentCount}
                  </span>
                )}
                {selectedChoreographed.hierarchy.isSubagent && (
                  <span
                    className="text-[9px] px-1.5 py-0.5 rounded border"
                    style={{
                      backgroundColor: `${selectedChoreographed.hierarchy.parentColor ?? '#4FC3F7'}22`,
                      color: selectedChoreographed.hierarchy.parentColor ?? '#4FC3F7',
                      borderColor: `${selectedChoreographed.hierarchy.parentColor ?? '#4FC3F7'}55`,
                    }}
                  >
                    🛰️ Sub · L{selectedChoreographed.hierarchy.depth}
                  </span>
                )}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                <span>
                  {selectedChoreographed.workstation.emoji}{' '}
                  {selectedChoreographed.workstation.label}
                </span>
                {selectedChoreographed.agent.model && (
                  <span className="truncate opacity-75">· {selectedChoreographed.agent.model}</span>
                )}
              </div>
            </div>

            <button
              type="button"
              aria-label="Close agent inspector"
              onClick={() => selectAgent(null)}
              className="text-slate-400 hover:text-white px-1.5 py-0.5 rounded hover:bg-white/10"
            >
              ✕
            </button>
          </div>

          {/* Behavior + Live Tool/Status Summary */}
          <div className="py-2 space-y-1.5 border-b border-white/10">
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-[10px] px-2 py-0.5 rounded-full border"
                style={{
                  color: BEHAVIOR_INFO[selectedChoreographed.behavior].neonColor,
                  backgroundColor: `${BEHAVIOR_INFO[selectedChoreographed.behavior].neonColor}18`,
                  borderColor: `${BEHAVIOR_INFO[selectedChoreographed.behavior].neonColor}44`,
                }}
              >
                {BEHAVIOR_INFO[selectedChoreographed.behavior].emoji}{' '}
                {BEHAVIOR_INFO[selectedChoreographed.behavior].label}
              </span>

              <span
                className="text-[10px] px-2 py-0.5 rounded border"
                style={{
                  color: selectedChoreographed.hudPill.color,
                  backgroundColor: selectedChoreographed.hudPill.bgColor,
                  borderColor: `${selectedChoreographed.hudPill.color}55`,
                }}
              >
                {selectedChoreographed.hudPill.text}
                {selectedDashState?.toolPhase ? ` · ${selectedDashState.toolPhase}` : ''}
              </span>
            </div>

            {(selectedDashState?.statusSummary ||
              selectedDashState?.currentTask?.title ||
              selectedChoreographed.agent.lastMessagePreview) && (
              <div className="text-[11px] text-slate-300 leading-snug bg-white/5 rounded px-2 py-1">
                {selectedDashState?.statusSummary ||
                  selectedDashState?.currentTask?.title ||
                  selectedChoreographed.agent.lastMessagePreview}
              </div>
            )}
          </div>

          {/* Parent Coordinator or Child Subagents Hierarchy */}
          {(parentChoreographed || childChoreographedList.length > 0) && (
            <div className="py-2 space-y-1.5 border-b border-white/10">
              {parentChoreographed && (
                <div>
                  <div className="text-[9px] uppercase tracking-wider text-slate-400 mb-1">
                    Parent Coordinator
                  </div>
                  <button
                    type="button"
                    onClick={() => selectAgent(parentChoreographed.id)}
                    className="w-full flex items-center justify-between px-2 py-1 rounded bg-white/5 hover:bg-white/10 transition-colors text-left"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: parentChoreographed.agent.color }}
                      />
                      <span>{parentChoreographed.agent.emoji}</span>
                      <span className="truncate font-semibold">
                        {parentChoreographed.agent.name}
                      </span>
                    </span>
                    <span className="text-[10px] text-cyan-300 shrink-0">
                      {parentChoreographed.hudPill.text} →
                    </span>
                  </button>
                </div>
              )}

              {childChoreographedList.length > 0 && (
                <div>
                  <div className="text-[9px] uppercase tracking-wider text-slate-400 mb-1">
                    Subagents ({selectedChoreographed.hierarchy.activeSubagentCount}/
                    {childChoreographedList.length} active)
                  </div>
                  <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
                    {childChoreographedList.map((sub) => {
                      const beamActive = isSubagentActiveForBeam(sub.behavior);
                      const isReporting = sub.behavior === 'reporting';
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => selectAgent(sub.id)}
                          className="w-full flex items-center justify-between px-2 py-1 rounded bg-white/5 hover:bg-white/10 transition-colors text-left"
                        >
                          <span className="flex items-center gap-1.5 truncate">
                            <span>{sub.agent.emoji}</span>
                            <span className="truncate text-[11px]">{sub.agent.name}</span>
                          </span>
                          <span className="flex items-center gap-1.5 shrink-0 text-[10px]">
                            <span style={{ color: sub.hudPill.color }}>{sub.hudPill.text}</span>
                            <span
                              className={
                                isReporting
                                  ? 'text-emerald-400'
                                  : beamActive
                                    ? 'text-cyan-400'
                                    : 'text-slate-500'
                              }
                            >
                              {isReporting ? '↙' : beamActive ? '↗' : '○'}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Context & Token Progress Bar */}
          <div className="py-2 space-y-1 border-b border-white/10">
            <div className="flex items-center justify-between text-[10px]">
              <span className="text-slate-400">
                {tokenMetrics.hasExactContext ? 'Context Window' : 'Token Volume'}
              </span>
              <span className="text-slate-200">
                {tokenMetrics.hasExactContext
                  ? `${formatTokens(tokenMetrics.used)} / ${formatTokens(tokenMetrics.cap)} (${tokenMetrics.pct}%)`
                  : `${formatTokens(tokenMetrics.totalTokens)} tok`}
              </span>
            </div>
            <div
              className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden"
              role="progressbar"
              aria-valuenow={tokenMetrics.pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(4, tokenMetrics.pct)}%`,
                  backgroundColor:
                    tokenMetrics.pct >= 85
                      ? '#FF5252'
                      : tokenMetrics.pct >= 65
                        ? '#FFCA28'
                        : '#00E5FF',
                }}
              />
            </div>
            {(typeof tokenMetrics.inputTokens === 'number' ||
              typeof tokenMetrics.outputTokens === 'number') && (
              <div className="flex justify-between text-[9px] text-slate-400">
                <span>In: {formatTokens(tokenMetrics.inputTokens ?? 0)}</span>
                <span>Out: {formatTokens(tokenMetrics.outputTokens ?? 0)}</span>
              </div>
            )}
          </div>

          {/* Quick Inspector Actions */}
          <div className="pt-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setFilterMode(
                  effectiveFilterMode === 'active_subtree' ? 'all' : 'active_subtree',
                )
              }
              className="flex-1 text-[10px] py-1 px-2 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/30 transition-colors"
            >
              {effectiveFilterMode === 'active_subtree' ? 'Show All Agents' : 'Focus Subtree'}
            </button>

            {onOpenChat && (
              <button
                type="button"
                onClick={() => onOpenChat(selectedChoreographed.id)}
                className="text-[10px] py-1 px-2.5 rounded bg-white/10 hover:bg-white/20 text-white border border-white/15 transition-colors"
              >
                💬 Chat
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

