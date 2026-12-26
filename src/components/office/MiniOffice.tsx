// ============================================================================
// MiniOffice — Interactive pixel office preview for the main dashboard
// ============================================================================

'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import type { AgentConfig, AgentDashboardState, OwnerConfig, ThemeName } from '@/lib/types';
import { useOffice } from '@/hooks/useOffice';
import { resolveAgentHierarchy, type OfficeFilterMode } from '@/office/choreography';
import OfficeCanvasInner from './OfficeCanvas';

export interface MiniOfficeProps {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  ownerConfig: OwnerConfig;
  theme: ThemeName;
  /** Optional connection state badge */
  connected?: boolean;
  /** Optional demo mode indicator */
  demoMode?: boolean;
  /** Optional controlled selected agent ID */
  selectedAgentId?: string | null;
  /** Optional callback invoked when an agent is clicked/selected in MiniOffice */
  onSelectAgent?: (agentId: string | null) => void;
  /** Optional callback to open chat for the inspected agent */
  onOpenChat?: (agentId: string) => void;
  /** Initial filter mode (defaults to 'all') */
  defaultFilterMode?: OfficeFilterMode;
  /** Initial delegation beam visibility (defaults to true) */
  defaultShowBeams?: boolean;
  /** Initial floating tool HUD visibility (defaults to false) */
  defaultShowHudLabels?: boolean;
}

export default function MiniOffice({
  agents,
  agentStates,
  ownerConfig,
  theme,
  connected = false,
  demoMode = true,
  selectedAgentId: controlledSelectedId,
  onSelectAgent,
  onOpenChat,
  defaultFilterMode = 'all',
  defaultShowBeams = true,
  defaultShowHudLabels = false,
}: MiniOfficeProps) {
  const { officeState, tick } = useOffice(agents, agentStates);

  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<OfficeFilterMode>(defaultFilterMode);
  const [showBeams, setShowBeams] = useState<boolean>(defaultShowBeams);
  const [showHudLabels, setShowHudLabels] = useState<boolean>(defaultShowHudLabels);

  const selectedAgentId =
    controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId;

  const handleSelectAgent = (id: string | null) => {
    if (controlledSelectedId === undefined) {
      setInternalSelectedId(id);
    }
    onSelectAgent?.(id);
  };

  const hierarchySummary = useMemo(() => {
    const map = resolveAgentHierarchy(agents, agentStates, officeState.agents);
    const nodes = Object.values(map);
    return {
      coordinators: nodes.filter((n) => n.isCoordinator).length,
      subagents: nodes.filter((n) => n.isSubagent).length,
    };
  }, [agents, agentStates, officeState.agents]);

  return (
    <div data-theme={theme}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2.5">
          <h2
            className="font-pixel text-sm flex items-center gap-2"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>🏢</span>
            <span>Office</span>
          </h2>
          {hierarchySummary.subagents > 0 && (
            <span
              className="text-[10px] font-mono px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'rgba(0, 229, 255, 0.12)',
                color: 'var(--accent-primary)',
                border: '1px solid rgba(0, 229, 255, 0.28)',
              }}
            >
              👑 {hierarchySummary.coordinators} Lead · 🛰️ {hierarchySummary.subagents} Sub
            </span>
          )}
          <span className="text-[10px] font-mono opacity-60 hidden sm:inline" style={{ color: 'var(--text-secondary)' }}>
            Click any agent to inspect subtree
          </span>
        </div>

        <Link
          href="/office"
          className="text-xs font-mono px-2.5 py-1 rounded-md hover:bg-white/10 transition-colors"
          style={{ color: 'var(--accent-primary)' }}
        >
          Full View →
        </Link>
      </div>

      <div className="flex justify-center">
        <div
          className="relative rounded-xl overflow-hidden transition-all duration-300"
          style={{ border: '1px solid var(--border)', maxWidth: 900 }}
        >
          {/* Render at full resolution (1100x620) and display scaled down */}
          <OfficeCanvasInner
            officeState={officeState}
            agents={agents}
            agentStates={agentStates}
            owner={ownerConfig}
            onTick={tick}
            width={1100}
            height={620}
            displayWidth={900}
            displayHeight={510}
            connected={connected}
            demoMode={demoMode}
            filterMode={filterMode}
            onFilterModeChange={setFilterMode}
            selectedAgentId={selectedAgentId}
            onSelectAgent={handleSelectAgent}
            showBeams={showBeams}
            onToggleBeams={setShowBeams}
            showHudLabels={showHudLabels}
            onToggleHudLabels={setShowHudLabels}
            onOpenChat={onOpenChat}
          />
        </div>
      </div>
    </div>
  );
}

