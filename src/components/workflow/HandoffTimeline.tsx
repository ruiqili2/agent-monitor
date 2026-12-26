'use client';

// ============================================================================
// HandoffTimeline — Live Parent <-> Child Spawn, Delegation, Barrier & Report Stream
// ============================================================================

import { useMemo, useState } from 'react';
import { formatRelativeTime, formatTokens } from '@/lib/state-mapper';
import type { HandoffEvent, HandoffKind } from '@/lib/workflow-graph';

export interface HandoffTimelineProps {
  handoffs: HandoffEvent[];
  selectedAgentId?: string | null;
  onSelectAgent?: (agentId: string) => void;
  maxHeight?: number;
  className?: string;
}

type TimelineFilter = 'all' | 'dispatch' | 'sync' | 'errors';

const HANDOFF_KIND_STYLE: Record<
  HandoffKind,
  { icon: string; label: string; cssColor: string }
> = {
  spawn: {
    icon: '🌱',
    label: 'Spawn',
    cssColor: 'var(--accent-primary)',
  },
  delegation: {
    icon: '📋',
    label: 'Delegate',
    cssColor: 'var(--accent-info)',
  },
  barrier_wait: {
    icon: '⏳',
    label: 'Barrier Wait',
    cssColor: 'var(--accent-warning)',
  },
  barrier_complete: {
    icon: '🏁',
    label: 'Barrier Join',
    cssColor: 'var(--accent-success)',
  },
  report_back: {
    icon: '✅',
    label: 'Report Back',
    cssColor: 'var(--accent-success)',
  },
  error_escalation: {
    icon: '🚨',
    label: 'Escalation',
    cssColor: 'var(--accent-danger)',
  },
};

const FILTER_TABS: readonly { id: TimelineFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'dispatch', label: 'Spawns & Tasks' },
  { id: 'sync', label: 'Reports & Barriers' },
  { id: 'errors', label: 'Errors' },
] as const;

export function HandoffTimeline({
  handoffs,
  selectedAgentId = null,
  onSelectAgent,
  maxHeight = 380,
  className = '',
}: HandoffTimelineProps) {
  const [filter, setFilter] = useState<TimelineFilter>('all');

  const filteredHandoffs = useMemo(() => {
    return handoffs.filter((item) => {
      if (filter === 'dispatch') {
        return item.kind === 'spawn' || item.kind === 'delegation';
      }
      if (filter === 'sync') {
        return (
          item.kind === 'report_back' ||
          item.kind === 'barrier_wait' ||
          item.kind === 'barrier_complete'
        );
      }
      if (filter === 'errors') {
        return item.kind === 'error_escalation';
      }
      return true;
    });
  }, [handoffs, filter]);

  return (
    <section
      data-testid="handoff-timeline"
      className={`rounded-xl border overflow-hidden ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
      }}
    >
      {/* Header + Filter Tabs */}
      <div
        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-b"
        style={{
          backgroundColor: 'var(--bg-secondary)',
          borderColor: 'var(--border)',
        }}
      >
        <div className="flex items-center gap-2">
          <h2
            className="font-pixel text-xs sm:text-sm flex items-center gap-2"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>🔀</span>
            <span>Handoff Timeline</span>
          </h2>
          <span
            data-testid="handoff-count-badge"
            className="text-[11px] font-mono px-2 py-0.5 rounded-full border"
            style={{
              backgroundColor: 'var(--bg-primary)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            {filteredHandoffs.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`handoff-filter-${tab.id}`}
                onClick={() => setFilter(tab.id)}
                className="rounded-lg px-2.5 py-1 text-[11px] font-mono border transition-colors cursor-pointer"
                style={
                  active
                    ? {
                        backgroundColor:
                          'color-mix(in srgb, var(--accent-primary) 18%, transparent)',
                        borderColor: 'var(--accent-primary)',
                        color: 'var(--text-primary)',
                      }
                    : {
                        backgroundColor: 'var(--bg-primary)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Chronological Stream */}
      <div
        className="overflow-y-auto p-3 space-y-2"
        style={{ maxHeight }}
      >
        {filteredHandoffs.length === 0 ? (
          <div className="py-10 text-center">
            <span className="text-2xl block mb-1.5">🔀</span>
            <p className="text-xs font-mono" style={{ color: 'var(--text-secondary)' }}>
              No parent↔child handoff events matching this filter yet.
            </p>
          </div>
        ) : (
          filteredHandoffs.map((item) => {
            const style = HANDOFF_KIND_STYLE[item.kind];
            const isHighlighted =
              Boolean(selectedAgentId) &&
              (item.fromAgentId === selectedAgentId || item.toAgentId === selectedAgentId);

            return (
              <div
                key={item.id}
                data-testid={`handoff-item-${item.id}`}
                data-kind={item.kind}
                className="rounded-lg border p-2.5 transition-colors"
                style={{
                  backgroundColor: isHighlighted
                    ? 'color-mix(in srgb, var(--accent-primary) 10%, var(--bg-primary))'
                    : 'var(--bg-primary)',
                  borderColor: isHighlighted ? 'var(--accent-primary)' : 'var(--border)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono">
                    <span
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${style.cssColor} 18%, transparent)`,
                        color: style.cssColor,
                      }}
                    >
                      <span>{style.icon}</span>
                      <span>{style.label}</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => onSelectAgent?.(item.fromAgentId)}
                      className="hover:underline cursor-pointer font-semibold"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.fromAgentEmoji} {item.fromAgentName}
                    </button>

                    <span style={{ color: 'var(--text-secondary)' }}>→</span>

                    <button
                      type="button"
                      onClick={() => onSelectAgent?.(item.toAgentId)}
                      className="hover:underline cursor-pointer font-semibold"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {item.toAgentEmoji} {item.toAgentName}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 text-[10px] font-mono">
                    {typeof item.tokensDelta === 'number' && item.tokensDelta > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--bg-secondary)',
                          color: 'var(--accent-success)',
                        }}
                      >
                        +{formatTokens(item.tokensDelta)} tok
                      </span>
                    )}
                    {item.toolName && (
                      <span
                        className="px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: 'var(--bg-secondary)',
                          color: 'var(--accent-warning)',
                        }}
                      >
                        🔧 {item.toolName}
                      </span>
                    )}
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {formatRelativeTime(item.timestamp)}
                    </span>
                  </div>
                </div>

                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                  {item.summary}
                </p>

                {item.promptPreview && (
                  <div
                    className="mt-1.5 rounded px-2 py-1 text-[11px] font-mono border-l-2"
                    style={{
                      backgroundColor: 'var(--bg-secondary)',
                      borderColor: style.cssColor,
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {item.promptPreview}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

export default HandoffTimeline;
