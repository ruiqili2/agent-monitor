'use client';

// ============================================================================
// WorkflowStageBar — Preset Switcher, Playback Controls, 5-Stage Pipeline & KPIs
// ============================================================================

import { useMemo } from 'react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import { formatTokens } from '@/lib/state-mapper';
import {
  buildWorkflowTopology,
  WORKFLOW_PATTERN_META,
  WORKFLOW_STAGE_META,
  type WorkflowTopology,
} from '@/lib/workflow-graph';
import {
  PLAYBACK_SPEEDS,
  SCENARIO_PRESETS,
  type PlaybackSpeed,
  type ScenarioPresetId,
  type ScenarioPresetMeta,
} from '@/lib/scenario-simulator';

export interface WorkflowStageBarProps {
  topology?: WorkflowTopology;
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  simulationMode?: boolean;
  activePresetId?: ScenarioPresetId;
  presets?: readonly ScenarioPresetMeta[];
  paused?: boolean;
  speed?: PlaybackSpeed;
  currentStep?: number;
  totalSteps?: number;
  stepTitle?: string;
  stepDescription?: string;
  onSelectPreset?: (presetId: ScenarioPresetId) => void;
  onTogglePause?: () => void;
  onStep?: () => void;
  onReset?: () => void;
  onSpeedChange?: (speed: PlaybackSpeed) => void;
  className?: string;
}

export function WorkflowStageBar({
  topology: topologyProp,
  agents = [],
  agentStates = {},
  events = [],
  simulationMode = false,
  activePresetId = 'pr-swarm',
  presets = SCENARIO_PRESETS,
  paused = false,
  speed = 1,
  currentStep = 0,
  totalSteps = 7,
  stepTitle,
  stepDescription,
  onSelectPreset,
  onTogglePause,
  onStep,
  onReset,
  onSpeedChange,
  className = '',
}: WorkflowStageBarProps) {
  const topology = useMemo(
    () => topologyProp ?? buildWorkflowTopology(agents, agentStates, events),
    [topologyProp, agents, agentStates, events],
  );

  const patternMeta = WORKFLOW_PATTERN_META[topology.pattern];
  const stageMeta = WORKFLOW_STAGE_META[topology.currentStage];
  const isBlocked = topology.currentStage === 'blocked';

  return (
    <section
      data-testid="workflow-stage-bar"
      className={`rounded-xl border p-4 space-y-4 ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: isBlocked ? 'var(--accent-danger)' : 'var(--border)',
      }}
    >
      {/* Simulation Preset Switcher & Playback Bar */}
      {simulationMode && (
        <div
          data-testid="scenario-simulator-controls"
          className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b"
          style={{ borderColor: 'var(--border)' }}
        >
          {/* Preset Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="text-[10px] font-mono uppercase tracking-wider mr-1"
              style={{ color: 'var(--text-secondary)' }}
            >
              Scenario:
            </span>
            {presets.map((preset) => {
              const isSelected = preset.id === activePresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`preset-btn-${preset.id}`}
                  onClick={() => onSelectPreset?.(preset.id)}
                  title={preset.description}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-mono transition-all cursor-pointer border"
                  style={
                    isSelected
                      ? {
                          backgroundColor:
                            'color-mix(in srgb, var(--accent-primary) 18%, transparent)',
                          borderColor: 'var(--accent-primary)',
                          color: 'var(--text-primary)',
                        }
                      : {
                          backgroundColor: 'var(--bg-secondary)',
                          borderColor: 'var(--border)',
                          color: 'var(--text-secondary)',
                        }
                  }
                >
                  <span>{preset.emoji}</span>
                  <span>{preset.shortName}</span>
                </button>
              );
            })}
          </div>

          {/* Playback Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="playback-toggle-btn"
              onClick={onTogglePause}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-mono border transition-colors cursor-pointer"
              style={{
                backgroundColor: paused
                  ? 'color-mix(in srgb, var(--accent-success) 16%, transparent)'
                  : 'var(--bg-secondary)',
                borderColor: paused ? 'var(--accent-success)' : 'var(--border)',
                color: paused ? 'var(--accent-success)' : 'var(--text-primary)',
              }}
            >
              <span>{paused ? '▶' : '⏸'}</span>
              <span>{paused ? 'Play' : 'Pause'}</span>
            </button>

            <button
              type="button"
              data-testid="playback-step-btn"
              onClick={onStep}
              title="Advance one deterministic tick"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-mono border transition-colors cursor-pointer hover:opacity-90"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <span>⏭</span>
              <span>Step</span>
            </button>

            <button
              type="button"
              data-testid="playback-reset-btn"
              onClick={onReset}
              title="Reset scenario to step 1"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-mono border transition-colors cursor-pointer hover:opacity-90"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <span>↺</span>
              <span>Reset</span>
            </button>

            <div
              className="inline-flex items-center rounded-lg border p-0.5"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                borderColor: 'var(--border)',
              }}
            >
              {PLAYBACK_SPEEDS.map((spd) => {
                const active = spd === speed;
                return (
                  <button
                    key={spd}
                    type="button"
                    data-testid={`playback-speed-${spd}`}
                    onClick={() => onSpeedChange?.(spd)}
                    className="rounded-md px-2 py-0.5 text-[11px] font-mono transition-colors cursor-pointer"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--accent-primary)',
                            color: '#000000',
                            fontWeight: 700,
                          }
                        : {
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {spd}x
                  </button>
                );
              })}
            </div>

            <span
              data-testid="scenario-step-indicator"
              className="text-[11px] font-mono px-2 py-1 rounded-md border"
              style={{
                backgroundColor: 'var(--bg-primary)',
                borderColor: 'var(--border)',
                color: 'var(--accent-primary)',
              }}
            >
              Step {Math.min(totalSteps, currentStep + 1)}/{Math.max(1, totalSteps)}
              {stepTitle ? ` · ${stepTitle}` : ''}
            </span>
          </div>
        </div>
      )}

      {simulationMode && stepDescription && (
        <p
          className="text-xs font-mono leading-relaxed -mt-1"
          style={{ color: 'var(--text-secondary)' }}
        >
          {stepDescription}
        </p>
      )}

      {/* Workflow Pattern Header + Live KPI Strip */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="workflow-pattern-badge"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-mono font-semibold border"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--accent-info) 16%, transparent)',
              borderColor: 'var(--accent-info)',
              color: 'var(--text-primary)',
            }}
            title={patternMeta.description}
          >
            <span>{patternMeta.emoji}</span>
            <span>{patternMeta.label}</span>
          </span>

          <span
            data-testid="workflow-current-stage-badge"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-mono border"
            style={
              isBlocked
                ? {
                    backgroundColor:
                      'color-mix(in srgb, var(--accent-danger) 20%, transparent)',
                    borderColor: 'var(--accent-danger)',
                    color: 'var(--accent-danger)',
                  }
                : {
                    backgroundColor:
                      'color-mix(in srgb, var(--accent-primary) 16%, transparent)',
                    borderColor: 'var(--accent-primary)',
                    color: 'var(--accent-primary)',
                  }
            }
          >
            <span>{stageMeta.emoji}</span>
            <span>Stage: {stageMeta.label}</span>
          </span>

          <span
            className="text-xs font-mono hidden sm:inline"
            style={{ color: 'var(--text-secondary)' }}
          >
            {stageMeta.description}
          </span>
        </div>

        {/* Concurrency & Fan-Out KPIs */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <div
            data-testid="kpi-concurrency"
            className="rounded-lg px-2.5 py-1 border"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            ⚡ <span style={{ color: 'var(--accent-success)' }}>{topology.activeConcurrency}</span>
            /{topology.totals.totalAgents} Active
          </div>

          <div
            data-testid="kpi-fanout"
            className="rounded-lg px-2.5 py-1 border"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            🌿 <span style={{ color: 'var(--accent-primary)' }}>{topology.fanOutWidth}×</span> Fan-Out
          </div>

          <div
            data-testid="kpi-depth"
            className="rounded-lg px-2.5 py-1 border"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            📐 Depth {topology.maxDepth}
          </div>

          <div
            data-testid="kpi-tokens"
            className="rounded-lg px-2.5 py-1 border"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            🪙 {formatTokens(topology.totals.totalTokens)}
          </div>

          {topology.blockedNodeIds.length > 0 ? (
            <div
              data-testid="kpi-health"
              className="rounded-lg px-2.5 py-1 border font-semibold"
              style={{
                backgroundColor:
                  'color-mix(in srgb, var(--accent-danger) 18%, transparent)',
                borderColor: 'var(--accent-danger)',
                color: 'var(--accent-danger)',
              }}
            >
              🚨 {topology.blockedNodeIds.length} Blocked
            </div>
          ) : topology.bottleneckNodeIds.length > 0 ? (
            <div
              data-testid="kpi-health"
              className="rounded-lg px-2.5 py-1 border"
              style={{
                backgroundColor:
                  'color-mix(in srgb, var(--accent-warning) 18%, transparent)',
                borderColor: 'var(--accent-warning)',
                color: 'var(--accent-warning)',
              }}
            >
              ⚠️ {topology.bottleneckNodeIds.length} Bottleneck
            </div>
          ) : (
            <div
              data-testid="kpi-health"
              className="rounded-lg px-2.5 py-1 border"
              style={{
                backgroundColor:
                  'color-mix(in srgb, var(--accent-success) 14%, transparent)',
                borderColor: 'var(--accent-success)',
                color: 'var(--accent-success)',
              }}
            >
              ✓ Flow Nominal
            </div>
          )}
        </div>
      </div>

      {/* 5-Stage Workflow Progress Pipeline */}
      <div
        data-testid="workflow-stage-pipeline"
        className="grid grid-cols-2 sm:grid-cols-5 gap-2"
      >
        {topology.stagePipeline.map((item, idx) => {
          const isCompleted = item.status === 'completed';
          const isActive = item.status === 'active';
          const isStageBlocked = item.status === 'blocked';

          let borderColor = 'var(--border)';
          let bgColor = 'var(--bg-secondary)';
          let textColor = 'var(--text-secondary)';
          let indicator = `${idx + 1}`;

          if (isCompleted) {
            borderColor = 'var(--accent-success)';
            bgColor = 'color-mix(in srgb, var(--accent-success) 12%, var(--bg-secondary))';
            textColor = 'var(--accent-success)';
            indicator = '✓';
          } else if (isStageBlocked) {
            borderColor = 'var(--accent-danger)';
            bgColor = 'color-mix(in srgb, var(--accent-danger) 18%, var(--bg-secondary))';
            textColor = 'var(--accent-danger)';
            indicator = '!';
          } else if (isActive) {
            borderColor = 'var(--accent-primary)';
            bgColor = 'color-mix(in srgb, var(--accent-primary) 16%, var(--bg-secondary))';
            textColor = 'var(--text-primary)';
            indicator = '●';
          }

          return (
            <div
              key={item.stage}
              data-testid={`workflow-stage-${item.stage}`}
              data-status={item.status}
              className="relative flex items-center justify-between rounded-lg border px-3 py-2 transition-all"
              style={{
                backgroundColor: bgColor,
                borderColor,
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-mono font-bold flex-shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    color: textColor,
                    border: `1px solid ${borderColor}`,
                  }}
                >
                  {indicator}
                </span>
                <div className="min-w-0">
                  <div
                    className="text-xs font-mono font-semibold truncate flex items-center gap-1"
                    style={{ color: textColor }}
                  >
                    <span>{item.emoji}</span>
                    <span>{item.label}</span>
                  </div>
                </div>
              </div>

              {item.agentIds.length > 0 && (
                <span
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded-full flex-shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    color: textColor,
                  }}
                  title={`${item.agentIds.length} agent(s) in ${item.label}`}
                >
                  {item.agentIds.length}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default WorkflowStageBar;
