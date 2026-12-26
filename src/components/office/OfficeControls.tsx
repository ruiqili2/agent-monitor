// ============================================================================
// OfficeControls — Bottom control bar & swarm roster for the office view
// ============================================================================

'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import type { AgentConfig, AgentBehavior, AgentDashboardState } from '@/lib/types';
import { BEHAVIOR_INFO } from '@/lib/state-mapper';
import {
  resolveAgentHierarchy,
  deriveAgentHudPill,
  type OfficeFilterMode,
} from '@/office/choreography';

export interface OfficeControlsProps {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  demoMode: boolean;
  onSetBehavior: (agentId: string, behavior: AgentBehavior) => void;
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string | null) => void;
  filterMode?: OfficeFilterMode;
  onFilterModeChange?: (mode: OfficeFilterMode) => void;
  showBeams?: boolean;
  onToggleBeams?: (show: boolean) => void;
  showHudLabels?: boolean;
  onToggleHudLabels?: (show: boolean) => void;
  onOpenChat?: (agentId: string) => void;
}

const QUICK_BEHAVIORS: AgentBehavior[] = [
  'working', 'thinking', 'researching', 'meeting', 'deploying',
  'debugging', 'receiving_task', 'reporting', 'idle', 'coffee',
  'sleeping', 'toilet', 'panicking', 'dead', 'overloaded', 'reviving',
];

export default function OfficeControls({
  agents,
  agentStates,
  demoMode,
  onSetBehavior,
  selectedAgentId,
  onSelectAgent,
  filterMode,
  onFilterModeChange,
  showBeams,
  onToggleBeams,
  showHudLabels,
  onToggleHudLabels,
  onOpenChat,
}: OfficeControlsProps) {
  const [internalTargetAgent, setInternalTargetAgent] = useState<string>(agents[0]?.id ?? '');
  const [expanded, setExpanded] = useState(false);

  const activeAgentId = selectedAgentId || internalTargetAgent || agents[0]?.id || '';

  const hierarchy = useMemo(
    () => resolveAgentHierarchy(agents, agentStates),
    [agents, agentStates],
  );

  const swarmStats = useMemo(() => {
    const nodes = Object.values(hierarchy);
    return {
      coordinators: nodes.filter((n) => n.isCoordinator).length,
      subagents: nodes.filter((n) => n.isSubagent).length,
      activeLinks: nodes.reduce((sum, n) => sum + n.activeSubagentCount, 0),
    };
  }, [hierarchy]);

  const handlePickAgent = (id: string) => {
    setInternalTargetAgent(id);
    onSelectAgent?.(id);
  };

  return (
    <div
      className="p-3"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderTop: '1px solid var(--border)',
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/"
            className="text-xs font-mono px-2 py-0.5 rounded hover:bg-white/10 transition-colors"
            style={{ color: 'var(--accent-primary)' }}
          >
            ← Dashboard
          </Link>
          <span className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
            🎮 Swarm Controls
          </span>
          {demoMode && (
            <span
              className="text-[10px] px-1.5 py-0.5 rounded font-mono"
              style={{
                backgroundColor: 'rgba(255,202,40,0.12)',
                color: 'var(--accent-warning)',
              }}
            >
              DEMO
            </span>
          )}
          <span
            className="text-[10px] font-mono px-2 py-0.5 rounded"
            style={{
              backgroundColor: 'rgba(255,255,255,0.05)',
              color: 'var(--text-secondary)',
            }}
          >
            {agents.length} Agents · {swarmStats.coordinators} Lead · {swarmStats.subagents} Sub ·{' '}
            {swarmStats.activeLinks} Active Links
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {onFilterModeChange && (
            <div className="hidden md:flex items-center gap-1">
              {(['all', 'coordinators', 'active_subtree'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onFilterModeChange(mode)}
                  className="text-[10px] font-mono px-2 py-0.5 rounded transition-colors"
                  style={{
                    backgroundColor:
                      filterMode === mode ? 'var(--accent-primary)' : 'rgba(255,255,255,0.06)',
                    color: filterMode === mode ? '#000' : 'var(--text-secondary)',
                  }}
                >
                  {mode === 'all' ? 'All' : mode === 'coordinators' ? 'Leads' : 'Subtree'}
                </button>
              ))}
            </div>
          )}

          {onToggleBeams && (
            <button
              type="button"
              onClick={() => onToggleBeams(!showBeams)}
              className="text-[10px] font-mono px-2 py-0.5 rounded transition-colors"
              style={{
                backgroundColor: showBeams ? 'rgba(0,230,118,0.16)' : 'rgba(255,255,255,0.06)',
                color: showBeams ? '#69F0AE' : 'var(--text-secondary)',
              }}
            >
              Beams {showBeams ? 'ON' : 'OFF'}
            </button>
          )}

          {onToggleHudLabels && (
            <button
              type="button"
              onClick={() => onToggleHudLabels(!showHudLabels)}
              className="text-[10px] font-mono px-2 py-0.5 rounded transition-colors"
              style={{
                backgroundColor: showHudLabels ? 'rgba(255,202,40,0.18)' : 'rgba(255,255,255,0.06)',
                color: showHudLabels ? '#FFD54F' : 'var(--text-secondary)',
              }}
            >
              HUD {showHudLabels ? 'ON' : 'OFF'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="text-xs font-mono px-2 py-1 rounded hover:bg-white/10 transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            {expanded ? '▼ Collapse' : '▶ Expand'}
          </button>
        </div>
      </div>

      {/* Quick clickable agent roster strip (shows hierarchy & live micro-pills) */}
      {agents.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {agents.map((a) => {
            const node = hierarchy[a.id];
            const pill = deriveAgentHudPill(a, agentStates[a.id], node);
            const isSelected = selectedAgentId === a.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => handlePickAgent(a.id)}
                className="shrink-0 flex items-center gap-1.5 text-[10px] font-mono px-2 py-1 rounded-md transition-all"
                style={{
                  backgroundColor: isSelected ? `${a.color}26` : 'rgba(255,255,255,0.04)',
                  border: `1px solid ${isSelected ? a.color : 'var(--border)'}`,
                  color: 'var(--text-primary)',
                }}
              >
                <span>{node?.isCoordinator ? '👑' : node?.isSubagent ? '↳' : ''}{a.emoji}</span>
                <span className="font-semibold">{a.name}</span>
                <span style={{ color: pill.color }}>{pill.text}</span>
              </button>
            );
          })}
        </div>
      )}

      {expanded && (
        <div className="pt-3 mt-2" style={{ borderTop: '1px solid var(--border)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                Target Agent:
              </span>
              <select
                value={activeAgentId}
                onChange={(e) => handlePickAgent(e.target.value)}
                className="text-xs font-mono px-2 py-1 rounded border bg-transparent"
                style={{
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                  backgroundColor: 'var(--bg-primary)',
                }}
              >
                {agents.map((a) => {
                  const node = hierarchy[a.id];
                  const prefix = node?.isCoordinator
                    ? '👑 '
                    : node?.isSubagent
                      ? '  ↳ '
                      : '';
                  return (
                    <option key={a.id} value={a.id}>
                      {prefix}{a.emoji} {a.name}
                    </option>
                  );
                })}
              </select>
            </div>

            {onOpenChat && activeAgentId && (
              <button
                type="button"
                onClick={() => onOpenChat(activeAgentId)}
                className="text-[10px] font-mono px-2.5 py-1 rounded border hover:bg-white/10 transition-colors"
                style={{
                  borderColor: 'var(--border)',
                  color: 'var(--accent-primary)',
                }}
              >
                💬 Open Agent Chat
              </button>
            )}
          </div>

          {demoMode && (
            <div className="flex flex-wrap gap-1">
              {QUICK_BEHAVIORS.map((behavior) => {
                const info = BEHAVIOR_INFO[behavior];
                return (
                  <button
                    key={behavior}
                    type="button"
                    onClick={() => activeAgentId && onSetBehavior(activeAgentId, behavior)}
                    className="text-[10px] font-mono px-2 py-1 rounded-md hover:opacity-80 transition-opacity"
                    style={{
                      backgroundColor: `${info.neonColor}18`,
                      color: info.neonColor,
                      border: `1px solid ${info.neonColor}30`,
                    }}
                  >
                    {info.emoji} {info.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

