'use client';

import React, { useMemo, useState } from 'react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  BUILT_IN_PLAYBOOKS,
  buildStageDispatchPlan,
  calculateStageTokenCeiling,
  clampGuardrailBudget,
  compileAutoworkDirective,
  completePlaybookStage,
  createPlaybookRunState,
  evaluateLiveRunProgress,
  failPlaybookStage,
  launchPlaybookStage,
  recommendRoleAssignments,
  type PlaybookAgentRole,
  type PlaybookGuardrailBudget,
  type PlaybookRoleAssignments,
  type PlaybookRunState,
  type StageExecutionMode,
  type StageRunStatus,
  type WorkflowPlaybook,
} from '@/lib/workflow-playbooks';

export interface WorkflowPlaybookStudioProps {
  agents: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  playbooks?: readonly WorkflowPlaybook[];
  initialPlaybookId?: string;
  onDispatchPrompt?: (agentId: string, prompt: string) => void | Promise<void>;
  onBroadcast?: (prompt: string) => void | Promise<void>;
  onApplyAutoworkDirective?: (sessionKey: string, directive: string) => void | Promise<void>;
  onRunStateChange?: (run: PlaybookRunState) => void;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === 'function'
  );
}

function runCallbackChain(tasks: Array<() => void | Promise<void>>): void | Promise<void> {
  for (let i = 0; i < tasks.length; i += 1) {
    const result = tasks[i]();
    if (isPromiseLike(result)) {
      return result.then(async () => {
        for (let j = i + 1; j < tasks.length; j += 1) {
          await tasks[j]();
        }
      });
    }
  }
}

const ROLE_ORDER: readonly PlaybookAgentRole[] = ['lead', 'worker', 'reviewer'];

function formatTokenCompact(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return String(tokens);
}

function getExecutionModeBadge(mode: StageExecutionMode): {
  label: string;
  color: string;
} {
  switch (mode) {
    case 'parallel_fanout':
      return { label: 'Parallel Fan-Out', color: 'var(--accent-primary)' };
    case 'review_gate':
      return { label: 'Review Gate', color: 'var(--accent-warning)' };
    case 'sequential':
    default:
      return { label: 'Sequential', color: 'var(--accent-info)' };
  }
}

function getStageStatusStyle(status: StageRunStatus): {
  label: string;
  color: string;
} {
  switch (status) {
    case 'running':
      return { label: 'Running', color: 'var(--accent-primary)' };
    case 'awaiting_review':
      return { label: 'Review Gate', color: 'var(--accent-warning)' };
    case 'completed':
      return { label: 'Completed', color: 'var(--accent-success)' };
    case 'failed':
      return { label: 'Blocked', color: 'var(--accent-danger)' };
    case 'skipped':
      return { label: 'Skipped', color: 'var(--text-secondary)' };
    case 'pending':
    default:
      return { label: 'Pending', color: 'var(--text-secondary)' };
  }
}

function getCategoryLabel(category: WorkflowPlaybook['category']): string {
  switch (category) {
    case 'delivery':
      return 'Feature Delivery';
    case 'reliability':
      return 'Bug & Triage';
    case 'security':
      return 'Security & Audit';
    case 'hygiene':
      return 'Context Hygiene';
  }
}

export function WorkflowPlaybookStudio({
  agents,
  agentStates,
  playbooks = BUILT_IN_PLAYBOOKS,
  initialPlaybookId,
  onDispatchPrompt,
  onBroadcast,
  onApplyAutoworkDirective,
  onRunStateChange,
}: WorkflowPlaybookStudioProps) {
  const safePlaybooks = playbooks.length > 0 ? playbooks : BUILT_IN_PLAYBOOKS;

  const [selectedPlaybookId, setSelectedPlaybookId] = useState<string>(() => {
    if (initialPlaybookId && safePlaybooks.some((item) => item.id === initialPlaybookId)) {
      return initialPlaybookId;
    }
    return safePlaybooks[0].id;
  });
  const [selectedStageIndex, setSelectedStageIndex] = useState<number>(0);
  const [taskBriefByPlaybook, setTaskBriefByPlaybook] = useState<Record<string, string>>({});
  const [guardrailsByPlaybook, setGuardrailsByPlaybook] = useState<
    Record<string, PlaybookGuardrailBudget>
  >({});
  const [roleOverridesByPlaybook, setRoleOverridesByPlaybook] = useState<
    Record<string, PlaybookRoleAssignments>
  >({});
  const [runsByPlaybook, setRunsByPlaybook] = useState<Record<string, PlaybookRunState>>({});
  const [showPromptPreview, setShowPromptPreview] = useState<boolean>(true);
  const [stageNoteDraft, setStageNoteDraft] = useState<string>('');
  const [dispatchNotice, setDispatchNotice] = useState<string | null>(null);

  const selectedPlaybook = useMemo(
    () =>
      safePlaybooks.find((item) => item.id === selectedPlaybookId) ?? safePlaybooks[0],
    [safePlaybooks, selectedPlaybookId],
  );

  const clampedStageIndex = Math.min(
    Math.max(0, selectedStageIndex),
    Math.max(0, selectedPlaybook.stages.length - 1),
  );
  const selectedStage = selectedPlaybook.stages[clampedStageIndex];

  const guardrails = useMemo(
    () =>
      clampGuardrailBudget(
        selectedPlaybook,
        guardrailsByPlaybook[selectedPlaybook.id] ?? selectedPlaybook.defaultGuardrails,
      ),
    [guardrailsByPlaybook, selectedPlaybook],
  );

  const taskBrief =
    taskBriefByPlaybook[selectedPlaybook.id] ?? selectedPlaybook.defaultTaskBrief;

  const recommendedRoles = useMemo(
    () => recommendRoleAssignments(selectedPlaybook, agents, agentStates, guardrails),
    [agentStates, agents, guardrails, selectedPlaybook],
  );

  const roleAssignments = useMemo<PlaybookRoleAssignments>(() => {
    const manual = roleOverridesByPlaybook[selectedPlaybook.id];
    if (!manual) return recommendedRoles;
    return {
      lead: manual.lead.slice(0, 1),
      worker: manual.worker.slice(0, guardrails.maxSubagents),
      reviewer: manual.reviewer.slice(0, 1),
    };
  }, [guardrails.maxSubagents, recommendedRoles, roleOverridesByPlaybook, selectedPlaybook.id]);

  const activeRun = useMemo<PlaybookRunState>(() => {
    const stored = runsByPlaybook[selectedPlaybook.id];
    if (stored) {
      return {
        ...stored,
        taskBrief,
        guardrails,
        roleAssignments,
      };
    }
    return createPlaybookRunState({
      playbook: selectedPlaybook,
      taskBrief,
      agents,
      agentStates,
      guardrails,
      roleAssignments,
    });
  }, [
    agentStates,
    agents,
    guardrails,
    roleAssignments,
    runsByPlaybook,
    selectedPlaybook,
    taskBrief,
  ]);

  const previousStageNotes =
    clampedStageIndex > 0
      ? activeRun.stageRuns[clampedStageIndex - 1]?.notes
      : undefined;

  const currentDispatchPlan = useMemo(
    () =>
      buildStageDispatchPlan({
        playbook: selectedPlaybook,
        stageId: selectedStage.id,
        taskBrief,
        guardrails,
        roleAssignments,
        agents,
        previousStageNotes,
      }),
    [
      agents,
      guardrails,
      previousStageNotes,
      roleAssignments,
      selectedPlaybook,
      selectedStage.id,
      taskBrief,
    ],
  );

  const liveTelemetry = useMemo(
    () => evaluateLiveRunProgress(activeRun, selectedPlaybook, agents, agentStates),
    [activeRun, agentStates, agents, selectedPlaybook],
  );

  const completedStagesCount = activeRun.stageRuns.filter(
    (item) => item.status === 'completed' || item.status === 'skipped',
  ).length;
  const stageCompletionPct = Math.round(
    (completedStagesCount / Math.max(1, selectedPlaybook.stages.length)) * 100,
  );

  const primaryCount = agents.filter((a) => !a.isSubagent).length;
  const subagentCount = agents.filter((a) => a.isSubagent).length;

  const updateRun = (nextRun: PlaybookRunState) => {
    setRunsByPlaybook((prev) => ({
      ...prev,
      [selectedPlaybook.id]: nextRun,
    }));
    onRunStateChange?.(nextRun);
  };

  const handleSelectPlaybook = (playbookId: string) => {
    setSelectedPlaybookId(playbookId);
    const existingRun = runsByPlaybook[playbookId];
    setSelectedStageIndex(existingRun ? existingRun.currentStageIndex : 0);
    setStageNoteDraft('');
    setDispatchNotice(null);
  };

  const handleGuardrailChange = (patch: Partial<PlaybookGuardrailBudget>) => {
    const next = clampGuardrailBudget(selectedPlaybook, {
      ...guardrails,
      ...patch,
    });
    setGuardrailsByPlaybook((prev) => ({
      ...prev,
      [selectedPlaybook.id]: next,
    }));

    if (typeof patch.maxSubagents === 'number') {
      setRoleOverridesByPlaybook((prev) => {
        const current = prev[selectedPlaybook.id];
        if (!current || current.worker.length <= next.maxSubagents) return prev;
        return {
          ...prev,
          [selectedPlaybook.id]: {
            ...current,
            worker: current.worker.slice(0, next.maxSubagents),
          },
        };
      });
    }
  };

  const handleToggleRoleAgent = (role: PlaybookAgentRole, agentId: string) => {
    const current = roleAssignments[role];
    const isSelected = current.includes(agentId);

    let nextIds: string[];
    if (role === 'worker') {
      const cap = Math.max(
        1,
        Math.min(selectedPlaybook.roleRules.worker.maxCount, guardrails.maxSubagents),
      );
      if (isSelected) {
        nextIds = current.filter((id) => id !== agentId);
      } else if (current.length >= cap) {
        nextIds = [...current.slice(1), agentId];
      } else {
        nextIds = [...current, agentId];
      }
    } else {
      nextIds = isSelected ? [] : [agentId];
    }

    setRoleOverridesByPlaybook((prev) => ({
      ...prev,
      [selectedPlaybook.id]: {
        ...roleAssignments,
        [role]: nextIds,
      },
    }));
  };

  const handleAutoMatchRoles = () => {
    setRoleOverridesByPlaybook((prev) => {
      const copy = { ...prev };
      delete copy[selectedPlaybook.id];
      return copy;
    });
    setDispatchNotice('Auto-matched live agents to Lead, Worker, and Reviewer slots.');
  };

  const handleLaunchStage = (targetIndex = clampedStageIndex): void | Promise<void> => {
    const { run: nextRun, plan } = launchPlaybookStage(
      activeRun,
      selectedPlaybook,
      agents,
      { stageIndex: targetIndex, dispatchMode: 'direct' },
    );
    updateRun(nextRun);
    setSelectedStageIndex(targetIndex);

    if (plan.dispatches.length > 0 && onDispatchPrompt) {
      setDispatchNotice(
        `Dispatched "${selectedPlaybook.stages[targetIndex].name}" to ${plan.dispatches.length} agent(s).`,
      );
      return runCallbackChain(
        plan.dispatches.map((item) => () => onDispatchPrompt(item.agentId, item.prompt)),
      );
    }

    if (onBroadcast) {
      setDispatchNotice(
        `Broadcasted "${selectedPlaybook.stages[targetIndex].name}" kickoff to Global Chat.`,
      );
      return onBroadcast(plan.broadcastPrompt);
    }

    setDispatchNotice(
      `Stage "${selectedPlaybook.stages[targetIndex].name}" launched (${plan.dispatches.length} prompt(s) staged).`,
    );
  };

  const handleBroadcastStage = (): void | Promise<void> => {
    const { run: nextRun, plan } = launchPlaybookStage(
      activeRun,
      selectedPlaybook,
      agents,
      { stageIndex: clampedStageIndex, dispatchMode: 'broadcast' },
    );
    updateRun(nextRun);
    setDispatchNotice(
      `Broadcasted "${selectedStage.name}" coordination prompt to Global Chat.`,
    );

    if (onBroadcast) {
      return onBroadcast(plan.broadcastPrompt);
    }
  };

  const handleSyncAutowork = (): void | Promise<void> => {
    if (!onApplyAutoworkDirective) return;
    const directive = compileAutoworkDirective(
      selectedPlaybook,
      selectedStage.id,
      taskBrief,
      guardrails,
    );
    const targetIds = roleAssignments[selectedStage.targetRole];
    const targetAgents = agents.filter(
      (a) => targetIds.includes(a.id) && Boolean(a.sessionKey),
    );
    setDispatchNotice(
      `Synced "${selectedStage.name}" directive to ${targetAgents.length} autowork policy slot(s).`,
    );
    return runCallbackChain(
      targetAgents
        .filter((target): target is AgentConfig & { sessionKey: string } => Boolean(target.sessionKey))
        .map((target) => () => onApplyAutoworkDirective(target.sessionKey, directive)),
    );
  };

  const handleCompleteStage = () => {
    const observed = liveTelemetry.observedStageTokens;
    const nextRun = completePlaybookStage(activeRun, selectedPlaybook, {
      stageIndex: clampedStageIndex,
      tokensUsed: observed > 0 ? observed : undefined,
      notes: stageNoteDraft.trim() || undefined,
    });
    updateRun(nextRun);
    setSelectedStageIndex(nextRun.currentStageIndex);
    setStageNoteDraft('');
    setDispatchNotice(
      nextRun.status === 'completed'
        ? `Playbook "${selectedPlaybook.name}" completed all ${selectedPlaybook.stages.length} stages!`
        : `Completed "${selectedStage.name}" — ready for Stage ${nextRun.currentStageIndex + 1}.`,
    );
  };

  const handleAdvanceAndLaunchNext = (): void | Promise<void> => {
    const observed = liveTelemetry.observedStageTokens;
    const completedRun = completePlaybookStage(activeRun, selectedPlaybook, {
      stageIndex: clampedStageIndex,
      tokensUsed: observed > 0 ? observed : undefined,
      notes: stageNoteDraft.trim() || undefined,
    });
    setStageNoteDraft('');

    if (completedRun.status === 'completed') {
      updateRun(completedRun);
      setDispatchNotice(
        `Playbook "${selectedPlaybook.name}" completed all ${selectedPlaybook.stages.length} stages!`,
      );
      return;
    }

    const nextIdx = completedRun.currentStageIndex;
    const { run: launchedRun, plan } = launchPlaybookStage(
      completedRun,
      selectedPlaybook,
      agents,
      { stageIndex: nextIdx, dispatchMode: 'direct' },
    );
    updateRun(launchedRun);
    setSelectedStageIndex(nextIdx);
    setDispatchNotice(
      `Completed "${selectedStage.name}" and launched "${selectedPlaybook.stages[nextIdx].name}".`,
    );

    if (plan.dispatches.length > 0 && onDispatchPrompt) {
      return runCallbackChain(
        plan.dispatches.map((item) => () => onDispatchPrompt(item.agentId, item.prompt)),
      );
    }
    if (onBroadcast) {
      return onBroadcast(plan.broadcastPrompt);
    }
  };

  const handleFailStage = () => {
    const failedRun = failPlaybookStage(activeRun, {
      stageIndex: clampedStageIndex,
      reason: stageNoteDraft.trim() || 'Stage marked blocked by operator.',
    });
    updateRun(failedRun);
    setDispatchNotice(`Marked "${selectedStage.name}" as blocked.`);
  };

  const handleResetRun = () => {
    const fresh = createPlaybookRunState({
      playbook: selectedPlaybook,
      taskBrief,
      agents,
      agentStates,
      guardrails,
      roleAssignments,
    });
    updateRun(fresh);
    setSelectedStageIndex(0);
    setStageNoteDraft('');
    setDispatchNotice(`Reset "${selectedPlaybook.name}" execution state.`);
  };

  const selectedStageRun = activeRun.stageRuns[clampedStageIndex];
  const allDispatchedRecords = useMemo(
    () =>
      activeRun.stageRuns.flatMap((sr) =>
        sr.dispatchedPrompts.map((rec) => ({
          ...rec,
          stageName: sr.stageName,
          stageId: sr.stageId,
        })),
      ),
    [activeRun.stageRuns],
  );

  const previewPrompt =
    currentDispatchPlan.dispatches[0]?.prompt ?? currentDispatchPlan.broadcastPrompt;

  return (
    <section
      aria-label="Workflow Playbook Studio"
      className="rounded-xl p-4 sm:p-5 space-y-5"
      style={{
        backgroundColor: 'var(--bg-card)',
        border: '1px solid var(--border)',
      }}
    >
      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            className="font-pixel text-sm sm:text-base flex items-center gap-2"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>🎬</span>
            <span>Workflow Playbook Studio</span>
          </h2>
          <p className="text-xs mt-1" style={{ color: 'var(--text-secondary)' }}>
            Multi-stage agent orchestration, disjoint fan-out scopes, role mapping &amp; token guardrails
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono">
          <span
            className="px-2.5 py-1 rounded-md"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            🤖 {primaryCount} main · 🧩 {subagentCount} sub
          </span>
          <button
            type="button"
            data-testid="auto-match-roles-btn"
            onClick={handleAutoMatchRoles}
            className="px-2.5 py-1 rounded-md transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
          >
            ⚡ Auto-Match Roles
          </button>
        </div>
      </div>

      {/* STATUS NOTICE */}
      {dispatchNotice && (
        <div
          role="status"
          data-testid="dispatch-notice"
          className="rounded-lg px-3 py-2 text-xs font-mono flex items-center justify-between gap-2"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            color: 'var(--accent-success)',
            border: '1px solid var(--border)',
          }}
        >
          <span>✓ {dispatchNotice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setDispatchNotice(null)}
            className="text-[10px] opacity-75 hover:opacity-100"
            style={{ color: 'var(--text-secondary)' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* 1. PLAYBOOK GALLERY */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {safePlaybooks.map((pb) => {
          const isSelected = pb.id === selectedPlaybook.id;
          const runForPb = runsByPlaybook[pb.id];
          return (
            <button
              key={pb.id}
              type="button"
              data-testid={`playbook-card-${pb.id}`}
              aria-pressed={isSelected}
              onClick={() => handleSelectPlaybook(pb.id)}
              className="text-left rounded-xl p-3.5 transition-all space-y-2"
              style={{
                backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'var(--bg-secondary)',
                border: `1px solid ${isSelected ? 'var(--accent-primary)' : 'var(--border)'}`,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-base">{pb.emoji}</span>
                <span
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    color: isSelected ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {getCategoryLabel(pb.category)}
                </span>
              </div>
              <div
                className="text-xs sm:text-sm font-semibold leading-snug"
                style={{ color: 'var(--text-primary)' }}
              >
                {pb.name}
              </div>
              <p
                className="text-[11px] leading-relaxed line-clamp-2"
                style={{ color: 'var(--text-secondary)' }}
              >
                {pb.tagline}
              </p>
              <div
                className="flex items-center justify-between pt-1 text-[10px] font-mono"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>{pb.stages.length} stages</span>
                <span>≤ {formatTokenCompact(pb.defaultGuardrails.maxTokensBudget)} tok</span>
                {runForPb && runForPb.status !== 'idle' && (
                  <span style={{ color: 'var(--accent-success)' }}>● {runForPb.status}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* 2. MISSION BRIEF INPUT */}
      <div
        className="rounded-xl p-3.5 space-y-2"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="playbook-mission-brief"
            className="text-xs font-mono font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            🎯 Mission / Task Brief ({selectedPlaybook.shortLabel})
          </label>
          <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            Injected into every compiled stage prompt
          </span>
        </div>
        <textarea
          id="playbook-mission-brief"
          aria-label="Mission task brief"
          value={taskBrief}
          onChange={(e) =>
            setTaskBriefByPlaybook((prev) => ({
              ...prev,
              [selectedPlaybook.id]: e.target.value,
            }))
          }
          rows={2}
          className="w-full rounded-lg px-3 py-2 text-xs resize-none focus:outline-none"
          style={{
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
          }}
        />
      </div>

      {/* 3. VISUAL STAGE PIPELINE */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-mono uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Stage Pipeline ({selectedPlaybook.stages.length} Stages)
          </h3>
          <span className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            Click a stage to inspect or launch
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
          {selectedPlaybook.stages.map((stage, idx) => {
            const stageRun = activeRun.stageRuns[idx];
            const isSelected = idx === clampedStageIndex;
            const modeBadge = getExecutionModeBadge(stage.executionMode);
            const statusStyle = getStageStatusStyle(stageRun?.status ?? 'pending');
            const stageTokens = calculateStageTokenCeiling(
              selectedPlaybook,
              stage.id,
              guardrails,
            );

            return (
              <button
                key={stage.id}
                type="button"
                data-testid={`stage-step-${stage.id}`}
                aria-current={isSelected ? 'step' : undefined}
                onClick={() => setSelectedStageIndex(idx)}
                className="text-left rounded-xl p-3 transition-all space-y-2"
                style={{
                  backgroundColor: isSelected ? 'var(--bg-card-hover)' : 'var(--bg-secondary)',
                  border: `1px solid ${isSelected ? 'var(--accent-primary)' : 'var(--border)'}`,
                }}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span style={{ color: modeBadge.color }}>{modeBadge.label}</span>
                  <span style={{ color: statusStyle.color }}>● {statusStyle.label}</span>
                </div>
                <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
                  <span>
                    {idx + 1}. {stage.emoji}
                  </span>
                  <span className="truncate">{stage.name}</span>
                </div>
                <div
                  className="flex items-center justify-between text-[10px] font-mono"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>Role: {stage.targetRole}</span>
                  <span>
                    {stage.tokenSharePct}% · {formatTokenCompact(stageTokens)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. ROLE MAPPER + GUARDRAIL BUDGET SLIDERS */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* AGENT ROLE MAPPER */}
        <div
          className="lg:col-span-2 rounded-xl p-3.5 space-y-3"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
              👥 Agent Role Mapper (Lead / Worker / Reviewer)
            </h3>
            <span className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              Tap agents to assign slots
            </span>
          </div>

          {agents.length === 0 ? (
            <div
              data-testid="empty-agents-banner"
              className="rounded-lg p-3 text-xs font-mono"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              No live agent sessions connected yet. You can still configure guardrails, preview
              compiled stage prompts, or broadcast kickoffs to Global Chat.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {ROLE_ORDER.map((role) => {
                const rule = selectedPlaybook.roleRules[role];
                const assignedIds = roleAssignments[role];
                const slotCap =
                  role === 'worker'
                    ? Math.max(1, Math.min(rule.maxCount, guardrails.maxSubagents))
                    : rule.maxCount;

                return (
                  <div
                    key={role}
                    data-testid={`role-slot-${role}`}
                    className="rounded-lg p-2.5 space-y-2"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: `1px solid ${
                        selectedStage.targetRole === role
                          ? 'var(--accent-primary)'
                          : 'var(--border)'
                      }`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="text-xs font-semibold capitalize"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {rule.label}
                      </span>
                      <span
                        className="text-[10px] font-mono"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {assignedIds.length}/{slotCap}
                      </span>
                    </div>
                    <p
                      className="text-[10px] leading-snug"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {rule.description}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {agents.map((agent) => {
                        const isAssigned = assignedIds.includes(agent.id);
                        const liveBehavior = agentStates?.[agent.id]?.behavior;
                        return (
                          <button
                            key={agent.id}
                            type="button"
                            data-testid={`assign-${role}-${agent.id}`}
                            aria-pressed={isAssigned}
                            onClick={() => handleToggleRoleAgent(role, agent.id)}
                            className="text-[11px] font-mono px-2 py-1 rounded-md transition-all flex items-center gap-1"
                            style={{
                              backgroundColor: isAssigned
                                ? 'var(--accent-primary)'
                                : 'var(--bg-secondary)',
                              color: isAssigned ? '#000' : 'var(--text-primary)',
                              border: `1px solid ${
                                isAssigned ? 'var(--accent-primary)' : 'var(--border)'
                              }`,
                            }}
                            title={`${agent.name} (${agent.model ?? 'unknown'})${
                              liveBehavior ? ` · ${liveBehavior}` : ''
                            }`}
                          >
                            <span>{agent.emoji}</span>
                            <span className="truncate max-w-[90px]">{agent.name}</span>
                            {agent.isSubagent && <span className="text-[9px]">[sub]</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* GUARDRAIL BUDGET SLIDERS */}
        <div
          className="rounded-xl p-3.5 space-y-3.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <h3 className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
            🛡️ Guardrail Budgets
          </h3>

          {/* Max Subagents Slider */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono">
              <label htmlFor="slider-max-subagents" style={{ color: 'var(--text-secondary)' }}>
                Max Subagents
              </label>
              <span data-testid="guardrail-subagents-value" style={{ color: 'var(--accent-primary)' }}>
                {guardrails.maxSubagents}
              </span>
            </div>
            <input
              id="slider-max-subagents"
              aria-label="Max Subagents"
              type="range"
              min={selectedPlaybook.guardrailBounds.maxSubagents[0]}
              max={selectedPlaybook.guardrailBounds.maxSubagents[1]}
              step={1}
              value={guardrails.maxSubagents}
              onChange={(e) =>
                handleGuardrailChange({ maxSubagents: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent-primary)] cursor-pointer"
            />
          </div>

          {/* Max Tokens Budget Slider */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono">
              <label htmlFor="slider-max-tokens" style={{ color: 'var(--text-secondary)' }}>
                Max Token Budget
              </label>
              <span data-testid="guardrail-tokens-value" style={{ color: 'var(--accent-primary)' }}>
                {guardrails.maxTokensBudget.toLocaleString('en-US')} tok
              </span>
            </div>
            <input
              id="slider-max-tokens"
              aria-label="Max Token Budget"
              type="range"
              min={selectedPlaybook.guardrailBounds.maxTokensBudget[0]}
              max={selectedPlaybook.guardrailBounds.maxTokensBudget[1]}
              step={4_000}
              value={guardrails.maxTokensBudget}
              onChange={(e) =>
                handleGuardrailChange({ maxTokensBudget: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent-primary)] cursor-pointer"
            />
          </div>

          {/* Timeout Minutes Slider */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono">
              <label htmlFor="slider-timeout-mins" style={{ color: 'var(--text-secondary)' }}>
                Stage Timeout
              </label>
              <span data-testid="guardrail-timeout-value" style={{ color: 'var(--accent-primary)' }}>
                {guardrails.timeoutMinutes}m
              </span>
            </div>
            <input
              id="slider-timeout-mins"
              aria-label="Stage Timeout Minutes"
              type="range"
              min={selectedPlaybook.guardrailBounds.timeoutMinutes[0]}
              max={selectedPlaybook.guardrailBounds.timeoutMinutes[1]}
              step={5}
              value={guardrails.timeoutMinutes}
              onChange={(e) =>
                handleGuardrailChange({ timeoutMinutes: Number(e.target.value) })
              }
              className="w-full accent-[var(--accent-primary)] cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* 5. STAGE INSPECTOR + 1-CLICK DISPATCH CONTROLS */}
      <div
        className="rounded-xl p-4 space-y-3.5"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <span>
                Stage {clampedStageIndex + 1}/{selectedPlaybook.stages.length}: {selectedStage.emoji}{' '}
                {selectedStage.name}
              </span>
              <span
                className="text-[10px] font-mono px-2 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: getExecutionModeBadge(selectedStage.executionMode).color,
                  border: '1px solid var(--border)',
                }}
              >
                {getExecutionModeBadge(selectedStage.executionMode).label}
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {selectedStage.objective}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="launch-stage-btn"
              onClick={() => void handleLaunchStage(clampedStageIndex)}
              className="px-3.5 py-2 rounded-lg text-xs font-mono font-semibold transition-opacity hover:opacity-90"
              style={{ backgroundColor: 'var(--accent-primary)', color: '#000' }}
            >
              🚀 Launch Stage ({currentDispatchPlan.dispatches.length || 1})
            </button>
            <button
              type="button"
              data-testid="broadcast-stage-btn"
              onClick={() => void handleBroadcastStage()}
              className="px-3 py-2 rounded-lg text-xs font-mono transition-opacity hover:opacity-90"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border)',
              }}
            >
              📡 Broadcast Kickoff
            </button>
            {onApplyAutoworkDirective && (
              <button
                type="button"
                data-testid="sync-autowork-btn"
                onClick={() => void handleSyncAutowork()}
                className="px-3 py-2 rounded-lg text-xs font-mono transition-opacity hover:opacity-90"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--accent-info)',
                  border: '1px solid var(--border)',
                }}
              >
                ⚡ Sync Autowork
              </button>
            )}
          </div>
        </div>

        {/* PARALLEL WORKSTREAM TRACKS PREVIEW */}
        {selectedStage.workstreamSlots && selectedStage.workstreamSlots.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {selectedStage.workstreamSlots
              .slice(0, guardrails.maxSubagents)
              .map((slot, idx) => {
                const assigned = currentDispatchPlan.dispatches[idx];
                return (
                  <div
                    key={slot.slotId}
                    className="rounded-lg p-2.5 text-xs space-y-1"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {slot.label}
                      </span>
                      <span className="text-[10px]" style={{ color: 'var(--accent-primary)' }}>
                        {assigned ? `${assigned.agentEmoji} ${assigned.agentName}` : 'Unassigned'}
                      </span>
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {slot.focus}
                    </div>
                    <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
                      Scope: {slot.scopeHint}
                    </div>
                  </div>
                );
              })}
          </div>
        )}

        {/* EXPECTED BEHAVIORS & PROMPT PREVIEW */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-1.5">
            <span style={{ color: 'var(--text-secondary)' }}>Expected states:</span>
            {selectedStage.expectedBehaviors.map((b) => (
              <span
                key={b}
                className="px-2 py-0.5 rounded"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              >
                {b}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowPromptPreview((prev) => !prev)}
            className="underline"
            style={{ color: 'var(--accent-primary)' }}
          >
            {showPromptPreview ? 'Hide Prompt Preview' : 'Show Prompt Preview'}
          </button>
        </div>

        {showPromptPreview && (
          <pre
            data-testid="compiled-prompt-preview"
            className="rounded-lg p-3 text-[11px] font-mono overflow-x-auto max-h-56 overflow-y-auto whitespace-pre-wrap"
            style={{
              backgroundColor: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {previewPrompt}
          </pre>
        )}
      </div>

      {/* 6. LIVE STAGE EXECUTION TRACKER */}
      <div
        data-testid="live-execution-tracker"
        className="rounded-xl p-4 space-y-3.5"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
              📡 Live Stage Execution Tracker
            </h3>
            <span
              data-testid="run-status-badge"
              className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-card)',
                color:
                  activeRun.status === 'completed'
                    ? 'var(--accent-success)'
                    : activeRun.status === 'failed'
                      ? 'var(--accent-danger)'
                      : activeRun.status === 'awaiting_review'
                        ? 'var(--accent-warning)'
                        : 'var(--accent-primary)',
                border: '1px solid var(--border)',
              }}
            >
              {activeRun.status}
            </span>
          </div>

          <div className="text-[11px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            {completedStagesCount}/{selectedPlaybook.stages.length} stages ({stageCompletionPct}%) ·
            Tokens: {liveTelemetry.totalObservedTokens.toLocaleString('en-US')} /{' '}
            {guardrails.maxTokensBudget.toLocaleString('en-US')} ({liveTelemetry.budgetUtilizationPct}
            %)
          </div>
        </div>

        {/* PROGRESS & TOKEN BUDGET BAR */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              Pipeline Completion
            </div>
            <div
              className="h-2 rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-primary)' }}
            >
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.min(100, stageCompletionPct)}%`,
                  backgroundColor: 'var(--accent-success)',
                }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[10px] font-mono flex justify-between" style={{ color: 'var(--text-secondary)' }}>
              <span>Token Guardrail Utilization</span>
              {liveTelemetry.isOverBudgetCeiling && (
                <span style={{ color: 'var(--accent-danger)' }}>OVER CEILING</span>
              )}
            </div>
            <div
              className="h-2 rounded-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-primary)' }}
            >
              <div
                className="h-full transition-all"
                style={{
                  width: `${Math.min(100, liveTelemetry.budgetUtilizationPct)}%`,
                  backgroundColor: liveTelemetry.isOverBudgetCeiling
                    ? 'var(--accent-danger)'
                    : liveTelemetry.isNearBudgetCeiling
                      ? 'var(--accent-warning)'
                      : 'var(--accent-primary)',
                }}
              />
            </div>
          </div>
        </div>

        {/* LIVE ASSIGNED AGENT TELEMETRY */}
        {liveTelemetry.agentSnapshots.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {liveTelemetry.agentSnapshots.map((snap) => (
              <div
                key={snap.agentId}
                data-testid={`telemetry-agent-${snap.agentId}`}
                className="rounded-lg px-2.5 py-1.5 text-[11px] font-mono flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  border: `1px solid ${
                    snap.isAnomaly
                      ? 'var(--accent-danger)'
                      : snap.isMatchingExpectedBehavior
                        ? 'var(--accent-success)'
                        : 'var(--border)'
                  }`,
                }}
              >
                <span>
                  {snap.agentEmoji} {snap.agentName}
                </span>
                <span style={{ color: 'var(--accent-primary)' }}>{snap.behavior}</span>
                {snap.toolName && (
                  <span style={{ color: 'var(--text-secondary)' }}>⚙ {snap.toolName}</span>
                )}
                {snap.contextUtilizationPct !== null && (
                  <span style={{ color: 'var(--text-secondary)' }}>
                    ctx {snap.contextUtilizationPct}%
                  </span>
                )}
              </div>
            ))}
          </div>
        )}

        {/* HANDOFF NOTE + LIFECYCLE ACTIONS */}
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            aria-label="Stage handoff notes"
            placeholder="Optional handoff summary or review gate notes for the next stage..."
            value={stageNoteDraft}
            onChange={(e) => setStageNoteDraft(e.target.value)}
            className="flex-1 rounded-lg px-3 py-1.5 text-xs focus:outline-none"
            style={{
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="complete-stage-btn"
              onClick={handleCompleteStage}
              className="px-3 py-1.5 rounded-lg text-xs font-mono"
              style={{
                backgroundColor: 'var(--accent-success)',
                color: '#000',
              }}
            >
              {selectedStageRun?.status === 'awaiting_review' ||
              selectedStage.executionMode === 'review_gate'
                ? '✅ Approve Review Gate'
                : '✅ Complete Stage'}
            </button>
            {clampedStageIndex < selectedPlaybook.stages.length - 1 && (
              <button
                type="button"
                data-testid="advance-and-launch-btn"
                onClick={() => void handleAdvanceAndLaunchNext()}
                className="px-3 py-1.5 rounded-lg text-xs font-mono"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--accent-primary)',
                  border: '1px solid var(--border)',
                }}
              >
                ⏭️ Complete &amp; Launch Next
              </button>
            )}
            <button
              type="button"
              data-testid="fail-stage-btn"
              onClick={handleFailStage}
              className="px-2.5 py-1.5 rounded-lg text-xs font-mono"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--accent-danger)',
                border: '1px solid var(--border)',
              }}
            >
              ⚠️ Block
            </button>
            <button
              type="button"
              data-testid="reset-run-btn"
              onClick={handleResetRun}
              className="px-2.5 py-1.5 rounded-lg text-xs font-mono"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              🔄 Reset
            </button>
          </div>
        </div>

        {/* DISPATCH LOG */}
        {allDispatchedRecords.length > 0 && (
          <div
            data-testid="dispatch-log"
            className="space-y-1.5 pt-2 border-t"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
              Dispatched Stage Prompts ({allDispatchedRecords.length})
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {allDispatchedRecords.map((rec, idx) => (
                <div
                  key={`${rec.stageId}-${rec.agentId}-${idx}`}
                  className="rounded px-2.5 py-1.5 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span>
                    [{rec.stageName}] → <strong>{rec.agentName}</strong>
                    {rec.workstreamLabel ? ` (${rec.workstreamLabel})` : ''}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {rec.mode.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export default WorkflowPlaybookStudio;
