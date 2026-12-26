// ============================================================================
// Multi-Agent Workflow Playbooks & Studio — Unit + Component Tests
// ============================================================================

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  BUILT_IN_PLAYBOOKS,
  buildStageDispatchPlan,
  calculateStageTokenCeiling,
  clampGuardrailBudget,
  compileAutoworkDirective,
  compileStagePrompt,
  completePlaybookStage,
  createPlaybookRunState,
  evaluateLiveRunProgress,
  failPlaybookStage,
  getPlaybookById,
  launchPlaybookStage,
  listPlaybooks,
  recommendRoleAssignments,
} from '@/lib/workflow-playbooks';
import { WorkflowPlaybookStudio } from '@/components/playbooks/WorkflowPlaybookStudio';

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function createMockAgents(): AgentConfig[] {
  return [
    {
      id: 'lead-opus',
      name: 'Atlas',
      emoji: '🧭',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:atlas:main',
      isSubagent: false,
      sendPolicy: 'allow',
      reasoningLevel: 'high',
    },
    {
      id: 'reviewer-sonnet',
      name: 'Sentinel',
      emoji: '🛡️',
      color: '#AB47BC',
      avatar: 'suit',
      model: 'claude-sonnet-4-5',
      modelProvider: 'anthropic',
      sessionKey: 'agent:sentinel:main',
      isSubagent: false,
      sendPolicy: 'allow',
      thinkingLevel: 'high',
    },
    {
      id: 'worker-sub-1',
      name: 'Builder-A',
      emoji: '⚙️',
      color: '#66BB6A',
      avatar: 'robot',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:atlas:subagent:1',
      isSubagent: true,
      parentId: 'lead-opus',
      sendPolicy: 'allow',
    },
    {
      id: 'worker-sub-2',
      name: 'Builder-B',
      emoji: '🔧',
      color: '#FFCA28',
      avatar: 'hoodie',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:atlas:subagent:2',
      isSubagent: true,
      parentId: 'lead-opus',
      sendPolicy: 'allow',
    },
    {
      id: 'worker-sub-3',
      name: 'Builder-C',
      emoji: '🚀',
      color: '#FF7043',
      avatar: 'gamer',
      model: 'gemini-2.5-flash',
      modelProvider: 'google',
      sessionKey: 'agent:atlas:subagent:3',
      isSubagent: true,
      parentId: 'lead-opus',
      sendPolicy: 'allow',
    },
  ];
}

function createAgentState(
  overrides: Partial<AgentDashboardState> = {},
): AgentDashboardState {
  return {
    behavior: 'idle',
    officeState: 'idle',
    currentTask: null,
    taskHistory: [],
    tokenUsage: [],
    totalTokens: 12_000,
    contextTokens: 20_000,
    maxContextTokens: 128_000,
    totalTasks: 2,
    lastActivity: Date.now(),
    sessionLog: [],
    uptime: 3600,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Curated Playbooks Registry
// ---------------------------------------------------------------------------

describe('Built-in Workflow Playbooks Registry', () => {
  it('exposes all 4 required curated playbooks', () => {
    const playbooks = listPlaybooks();
    expect(playbooks.map((p) => p.id)).toEqual([
      'feature-swarm',
      'bug-hunt',
      'red-team-audit',
      'context-hygiene',
    ]);

    for (const pb of BUILT_IN_PLAYBOOKS) {
      expect(getPlaybookById(pb.id)).toBe(pb);
      const pctSum = pb.stages.reduce((acc, s) => acc + s.tokenSharePct, 0);
      expect(pctSum).toBe(100);
      expect(pb.stages.length).toBeGreaterThanOrEqual(3);
      for (const stage of pb.stages) {
        expect(stage.expectedBehaviors.length).toBeGreaterThan(0);
        expect(stage.deliverables.length).toBeGreaterThan(0);
        expect(stage.exitCriteria.length).toBeGreaterThan(0);
      }
    }
  });

  it('defines Parallel Feature Swarm stages with 4 disjoint parallel subagent slots', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    expect(swarm.stages.map((s) => s.name)).toEqual([
      'Plan & Spec',
      'Parallel Implementation',
      'Test & Build Verification',
      'Code Review & Polish',
    ]);
    expect(swarm.stages[0].executionMode).toBe('sequential');
    expect(swarm.stages[1].executionMode).toBe('parallel_fanout');
    expect(swarm.stages[1].maxParallelism).toBe(4);
    expect(swarm.stages[1].workstreamSlots).toHaveLength(4);
    expect(swarm.stages[3].executionMode).toBe('review_gate');
  });

  it('defines Bug Hunt test-first triage pipeline', () => {
    const bugHunt = getPlaybookById('bug-hunt')!;
    expect(bugHunt.stages.map((s) => s.name)).toEqual([
      'Root-Cause Trace',
      'Failing Test Reproduction',
      'Minimal Patch',
      'Regression Check',
    ]);
    expect(bugHunt.stages[3].executionMode).toBe('review_gate');
  });

  it('defines Red-Team Audit parallel fan-out lenses and Deduplicated Findings Report', () => {
    const audit = getPlaybookById('red-team-audit')!;
    const fanoutStage = audit.stages.find((s) => s.executionMode === 'parallel_fanout')!;
    expect(fanoutStage).toBeDefined();
    expect(fanoutStage.workstreamSlots?.map((slot) => slot.label)).toEqual([
      'Attack Surface Scan',
      'Logic Bug Review',
      'Performance Bottleneck Check',
    ]);
    expect(audit.stages[audit.stages.length - 1].name).toBe(
      'Deduplicated Findings Report',
    );
  });

  it('defines Context Hygiene Sweep with strict token ceiling guardrails', () => {
    const hygiene = getPlaybookById('context-hygiene')!;
    expect(hygiene.defaultGuardrails.maxTokensBudget).toBeLessThanOrEqual(60_000);
    const sweepStage = hygiene.stages.find((s) => s.executionMode === 'parallel_fanout')!;
    expect(sweepStage.workstreamSlots?.map((slot) => slot.label)).toEqual([
      'Checkpoint Summaries',
      'Dead Branch Pruning',
      'Doc Sync',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 2. Guardrail Clamping & Stage Token Ceilings
// ---------------------------------------------------------------------------

describe('Guardrail Budgets & Token Ceiling Math', () => {
  it('clamps out-of-range and non-finite guardrail values safely', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    const clampedHigh = clampGuardrailBudget(swarm, {
      maxSubagents: 99,
      maxTokensBudget: 9_999_999,
      timeoutMinutes: 999,
    });
    expect(clampedHigh).toEqual({
      maxSubagents: swarm.guardrailBounds.maxSubagents[1],
      maxTokensBudget: swarm.guardrailBounds.maxTokensBudget[1],
      timeoutMinutes: swarm.guardrailBounds.timeoutMinutes[1],
    });

    const clampedLow = clampGuardrailBudget(swarm, {
      maxSubagents: -3,
      maxTokensBudget: Number.NaN,
      timeoutMinutes: 0,
    });
    expect(clampedLow).toEqual({
      maxSubagents: swarm.guardrailBounds.maxSubagents[0],
      maxTokensBudget: swarm.guardrailBounds.maxTokensBudget[0],
      timeoutMinutes: swarm.guardrailBounds.timeoutMinutes[0],
    });
  });

  it('allocates stage token ceilings proportionally to tokenSharePct and handles unknown stage IDs', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    const ceiling = calculateStageTokenCeiling(swarm, 'parallel-implementation', {
      maxTokensBudget: 200_000,
    });
    // parallel-implementation is 45% of 200k = 90k
    expect(ceiling).toBe(90_000);
    expect(
      calculateStageTokenCeiling(swarm, 'non-existent-stage', { maxTokensBudget: 75_000 }),
    ).toBe(75_000);
    expect(getPlaybookById('unknown-playbook')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 3. Smart Agent Role Assignment Engine
// ---------------------------------------------------------------------------

describe('recommendRoleAssignments', () => {
  it('returns empty slots when no agents are connected', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    expect(recommendRoleAssignments(swarm, [])).toEqual({
      lead: [],
      worker: [],
      reviewer: [],
    });
  });

  it('assigns primary frontier models to Lead/Reviewer and subagents to Workers', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    const agents = createMockAgents();
    const roles = recommendRoleAssignments(swarm, agents);

    expect(roles.lead).toEqual(['lead-opus']);
    expect(roles.reviewer).toEqual(['reviewer-sonnet']);
    expect(roles.lead[0]).not.toBe(roles.reviewer[0]);
    expect(roles.worker).toContain('worker-sub-1');
    expect(roles.worker).toContain('worker-sub-2');
    expect(roles.worker).toContain('worker-sub-3');
  });

  it('respects sendPolicy=deny, anomaly states, and maxSubagents caps', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    const agents: AgentConfig[] = [
      {
        id: 'denied-lead',
        name: 'Locked',
        emoji: '🔒',
        color: '#999999',
        avatar: 'suit',
        model: 'claude-opus-4-6',
        sendPolicy: 'deny',
      },
      {
        id: 'dead-agent',
        name: 'Crashed',
        emoji: '💀',
        color: '#EF5350',
        avatar: 'robot',
        model: 'claude-opus-4-6',
        sendPolicy: 'allow',
      },
      {
        id: 'healthy-agent',
        name: 'Healthy',
        emoji: '✨',
        color: '#66BB6A',
        avatar: 'glasses',
        model: 'claude-sonnet-4-5',
        sendPolicy: 'allow',
      },
      {
        id: 'worker-1',
        name: 'Sub1',
        emoji: '⚙️',
        color: '#4FC3F7',
        avatar: 'hoodie',
        isSubagent: true,
        sendPolicy: 'allow',
      },
      {
        id: 'worker-2',
        name: 'Sub2',
        emoji: '🔧',
        color: '#FFCA28',
        avatar: 'cat',
        isSubagent: true,
        sendPolicy: 'allow',
      },
    ];

    const states: Record<string, AgentDashboardState> = {
      'dead-agent': createAgentState({ behavior: 'dead', contextTokens: 125_000 }),
      'healthy-agent': createAgentState({ behavior: 'idle', contextTokens: 10_000 }),
    };

    const roles = recommendRoleAssignments(swarm, agents, states, { maxSubagents: 1 });
    expect(roles.lead).toEqual(['healthy-agent']);
    expect(roles.lead).not.toContain('denied-lead');
    expect(roles.worker).toHaveLength(1);
  });

  it('gracefully assigns a single solo agent across all roles', () => {
    const bugHunt = getPlaybookById('bug-hunt')!;
    const solo: AgentConfig[] = [
      {
        id: 'solo-1',
        name: 'Solo',
        emoji: '🦸',
        color: '#4FC3F7',
        avatar: 'superhero',
      },
    ];
    const roles = recommendRoleAssignments(bugHunt, solo);
    expect(roles).toEqual({
      lead: ['solo-1'],
      worker: ['solo-1'],
      reviewer: ['solo-1'],
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Stage Prompt Compiler & Dispatch Plan Builder
// ---------------------------------------------------------------------------

describe('compileStagePrompt & buildStageDispatchPlan', () => {
  it('compiles disjoint workstream scopes and splits token ceilings across parallel workers', () => {
    const swarm = getPlaybookById('feature-swarm')!;
    const agents = createMockAgents();
    const roles = recommendRoleAssignments(swarm, agents, undefined, { maxSubagents: 3 });

    const plan = buildStageDispatchPlan({
      playbook: swarm,
      stageId: 'parallel-implementation',
      taskBrief: 'Add subagent flamegraph view and CSV export',
      guardrails: { maxSubagents: 3, maxTokensBudget: 120_000, timeoutMinutes: 25 },
      roleAssignments: {
        ...roles,
        worker: ['worker-sub-1', 'worker-sub-2', 'worker-sub-3'],
      },
      agents,
      previousStageNotes: 'Shared contract exported from src/lib/flamegraph-contract.ts',
    });

    expect(plan.dispatches).toHaveLength(3);
    // 45% of 120k = 54k total stage ceiling -> 18k per worker
    expect(plan.stageTokenCeiling).toBe(54_000);
    expect(plan.perAgentTokenCeiling).toBe(18_000);

    expect(plan.dispatches[0].workstreamSlot?.label).toContain('Workstream A');
    expect(plan.dispatches[1].workstreamSlot?.label).toContain('Workstream B');
    expect(plan.dispatches[2].workstreamSlot?.label).toContain('Workstream C');

    expect(plan.dispatches[0].prompt).toContain(
      'Add subagent flamegraph view and CSV export',
    );
    expect(plan.dispatches[0].prompt).toContain(
      'Shared contract exported from src/lib/flamegraph-contract.ts',
    );
    expect(plan.dispatches[0].prompt).toContain('18,000 tokens');
    expect(plan.dispatches[0].prompt).toContain('Concurrent Peers:');
  });

  it('compiles broadcast kickoff prompts and autowork directives cleanly', () => {
    const audit = getPlaybookById('red-team-audit')!;
    const stage = audit.stages[1];
    const broadcastPrompt = compileStagePrompt({
      playbook: audit,
      stage,
      taskBrief: 'Audit gateway WebSocket token auth',
      mode: 'broadcast',
    });

    expect(broadcastPrompt).toContain('TEAM BROADCAST KICKOFF');
    expect(broadcastPrompt).toContain('Attack Surface Scan');
    expect(broadcastPrompt).toContain('Logic Bug Review');
    expect(broadcastPrompt).toContain('Performance Bottleneck Check');

    const directive = compileAutoworkDirective(
      audit,
      stage.id,
      'Audit gateway WebSocket token auth',
    );
    expect(directive).toContain('Parallel Codebase & Security Audit');
    expect(directive).toContain('Audit gateway WebSocket token auth');
  });
});

// ---------------------------------------------------------------------------
// 5. Playbook Run State Machine & Live Telemetry
// ---------------------------------------------------------------------------

describe('PlaybookRunState lifecycle & evaluateLiveRunProgress', () => {
  it('progresses cleanly across sequential, parallel_fanout, and review_gate stages to completion', () => {
    const audit = getPlaybookById('red-team-audit')!;
    const agents = createMockAgents();
    let run = createPlaybookRunState({
      playbook: audit,
      taskBrief: 'Security sweep',
      agents,
      now: 1_000,
    });

    expect(run.status).toBe('idle');
    expect(run.currentStageIndex).toBe(0);

    // Stage 0: sequential lead
    const step0 = launchPlaybookStage(run, audit, agents, { stageIndex: 0, now: 2_000 });
    run = step0.run;
    expect(run.status).toBe('running');
    expect(run.stageRuns[0].status).toBe('running');
    expect(run.stageRuns[0].dispatchedPrompts).toHaveLength(1);

    run = completePlaybookStage(run, audit, {
      stageIndex: 0,
      tokensUsed: 15_000,
      notes: 'Entry points mapped',
      now: 3_000,
    });
    expect(run.currentStageIndex).toBe(1);
    expect(run.totalTokensUsed).toBe(15_000);

    // Stage 1: parallel_fanout
    const step1 = launchPlaybookStage(run, audit, agents, { stageIndex: 1, now: 4_000 });
    run = step1.run;
    expect(step1.plan.dispatches.length).toBeGreaterThanOrEqual(2);
    expect(step1.plan.dispatches[0].prompt).toContain('Entry points mapped');

    run = completePlaybookStage(run, audit, {
      stageIndex: 1,
      tokensUsed: 45_000,
      now: 5_000,
    });
    expect(run.currentStageIndex).toBe(2);

    // Stage 2: review_gate -> status becomes awaiting_review on launch
    const step2 = launchPlaybookStage(run, audit, agents, { stageIndex: 2, now: 6_000 });
    run = step2.run;
    expect(run.status).toBe('awaiting_review');
    expect(run.stageRuns[2].status).toBe('awaiting_review');

    // Approve review gate -> run completed
    run = completePlaybookStage(run, audit, {
      stageIndex: 2,
      tokensUsed: 20_000,
      now: 7_000,
    });
    expect(run.status).toBe('completed');
    expect(run.totalTokensUsed).toBe(80_000);
    expect(run.completedAt).toBe(7_000);
  });

  it('tracks stage failures and flags over-budget / anomaly live telemetry', () => {
    const hygiene = getPlaybookById('context-hygiene')!;
    const agents = createMockAgents();
    const run = createPlaybookRunState({
      playbook: hygiene,
      agents,
      guardrails: { maxTokensBudget: 30_000 },
    });

    const leadId = run.roleAssignments.lead[0];
    const workerId = run.roleAssignments.worker[0];
    const liveStates: Record<string, AgentDashboardState> = {
      [leadId]: createAgentState({
        behavior: 'thinking',
        totalTokens: 22_000,
        contextTokens: 96_000,
        maxContextTokens: 100_000,
        toolName: 'grep',
      }),
      [workerId]: createAgentState({
        behavior: 'overloaded',
        totalTokens: 14_000,
      }),
    };

    const telemetry = evaluateLiveRunProgress(run, hygiene, agents, liveStates);
    expect(telemetry.matchingBehaviorCount).toBe(1);
    expect(telemetry.totalObservedTokens).toBe(36_000);
    expect(telemetry.isOverBudgetCeiling).toBe(true);
    expect(telemetry.agentSnapshots[0].contextUtilizationPct).toBe(96);
    expect(telemetry.agentSnapshots[0].toolName).toBe('grep');

    const failed = failPlaybookStage(run, { stageIndex: 0, reason: 'Token ceiling exceeded' });
    expect(failed.status).toBe('failed');
    expect(failed.stageRuns[0].status).toBe('failed');
    expect(failed.stageRuns[0].notes).toBe('Token ceiling exceeded');
  });
});

// ---------------------------------------------------------------------------
// 6. WorkflowPlaybookStudio Component Tests
// ---------------------------------------------------------------------------

describe('WorkflowPlaybookStudio component', () => {
  it('renders gallery of 4 playbooks and switches pipeline & mission brief on selection', () => {
    const agents = createMockAgents();
    render(React.createElement(WorkflowPlaybookStudio, { agents }));

    expect(screen.getByTestId('playbook-card-feature-swarm')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('stage-step-plan-and-spec')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('playbook-card-bug-hunt'));
    expect(screen.getByTestId('playbook-card-bug-hunt')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('stage-step-root-cause-trace')).toBeInTheDocument();
    expect(screen.getByTestId('stage-step-failing-test-repro')).toBeInTheDocument();
  });

  it('dispatches compiled parallel prompts via onDispatchPrompt and respects maxSubagents slider', () => {
    const agents = createMockAgents();
    const onDispatchPrompt = vi.fn();

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        onDispatchPrompt,
      }),
    );

    // Lower Max Subagents slider to 2
    fireEvent.change(screen.getByLabelText('Max Subagents'), {
      target: { value: '2' },
    });
    expect(screen.getByTestId('guardrail-subagents-value')).toHaveTextContent('2');

    // Select Stage 2: Parallel Implementation
    fireEvent.click(screen.getByTestId('stage-step-parallel-implementation'));

    // Customize mission brief
    fireEvent.change(screen.getByLabelText('Mission task brief'), {
      target: { value: 'Ship multi-agent trace timeline' },
    });

    // Click Launch Stage
    fireEvent.click(screen.getByTestId('launch-stage-btn'));

    expect(onDispatchPrompt).toHaveBeenCalledTimes(2);
    expect(onDispatchPrompt.mock.calls[0][1]).toContain('Ship multi-agent trace timeline');
    expect(onDispatchPrompt.mock.calls[0][1]).toContain('Workstream A');
    expect(onDispatchPrompt.mock.calls[1][1]).toContain('Workstream B');
    expect(screen.getByTestId('run-status-badge')).toHaveTextContent('running');
  });

  it('supports manual role mapping toggles and Auto-Match Roles reset', () => {
    const agents = createMockAgents();
    const onDispatchPrompt = vi.fn();

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        onDispatchPrompt,
      }),
    );

    // Reassign Lead from Atlas (lead-opus) to Sentinel (reviewer-sonnet)
    const leadSlot = screen.getByTestId('role-slot-lead');
    fireEvent.click(within(leadSlot).getByTestId('assign-lead-reviewer-sonnet'));
    expect(within(leadSlot).getByTestId('assign-lead-reviewer-sonnet')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Launch Stage 1 (Plan & Spec targets Lead) -> should dispatch to reviewer-sonnet
    fireEvent.click(screen.getByTestId('launch-stage-btn'));
    expect(onDispatchPrompt).toHaveBeenCalledWith(
      'reviewer-sonnet',
      expect.stringContaining('Sentinel'),
    );

    // Click Auto-Match Roles -> restores Atlas (lead-opus) as Lead
    fireEvent.click(screen.getByTestId('auto-match-roles-btn'));
    expect(within(leadSlot).getByTestId('assign-lead-lead-opus')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('updates token ceiling guardrails and broadcasts kickoff prompts via onBroadcast', () => {
    const agents = createMockAgents();
    const onBroadcast = vi.fn();

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        initialPlaybookId: 'red-team-audit',
        onBroadcast,
      }),
    );

    fireEvent.change(screen.getByLabelText('Max Token Budget'), {
      target: { value: '200000' },
    });
    expect(screen.getByTestId('guardrail-tokens-value')).toHaveTextContent('200,000 tok');

    fireEvent.change(screen.getByLabelText('Stage Timeout Minutes'), {
      target: { value: '45' },
    });
    expect(screen.getByTestId('guardrail-timeout-value')).toHaveTextContent('45m');

    fireEvent.click(screen.getByTestId('broadcast-stage-btn'));
    expect(onBroadcast).toHaveBeenCalledTimes(1);
    expect(onBroadcast.mock.calls[0][0]).toContain('TEAM BROADCAST KICKOFF');
    expect(onBroadcast.mock.calls[0][0]).toContain('200,000 tokens');
    expect(onBroadcast.mock.calls[0][0]).toContain('45 minutes');
  });

  it('propagates handoff notes via Complete & Launch Next and handles review gates', () => {
    const agents = createMockAgents();
    const onDispatchPrompt = vi.fn();

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        initialPlaybookId: 'context-hygiene',
        onDispatchPrompt,
      }),
    );

    // Launch Stage 1
    fireEvent.click(screen.getByTestId('launch-stage-btn'));
    expect(onDispatchPrompt).toHaveBeenCalledTimes(1);

    // Enter handoff notes and click Complete & Launch Next
    fireEvent.change(screen.getByLabelText('Stage handoff notes'), {
      target: { value: 'Prune candidate branch: old-spike-1' },
    });
    fireEvent.click(screen.getByTestId('advance-and-launch-btn'));

    // Stage 2 (parallel fan-out workers) should receive the upstream handoff notes
    const latestCallPrompt =
      onDispatchPrompt.mock.calls[onDispatchPrompt.mock.calls.length - 1][1];
    expect(latestCallPrompt).toContain('Prune candidate branch: old-spike-1');

    // Advance to final stage (review_gate) and approve it
    fireEvent.click(screen.getByTestId('advance-and-launch-btn'));
    expect(screen.getByTestId('run-status-badge')).toHaveTextContent('awaiting_review');
    expect(screen.getByTestId('complete-stage-btn')).toHaveTextContent(
      'Approve Review Gate',
    );

    fireEvent.click(screen.getByTestId('complete-stage-btn'));
    expect(screen.getByTestId('run-status-badge')).toHaveTextContent('completed');
  });

  it('handles empty agent fleet gracefully and supports autowork directive sync', () => {
    const onBroadcast = vi.fn();
    const onApplyAutoworkDirective = vi.fn();

    const { rerender } = render(
      React.createElement(WorkflowPlaybookStudio, {
        agents: [],
        onBroadcast,
      }),
    );

    expect(screen.getByTestId('empty-agents-banner')).toBeInTheDocument();
    // Launching stage with 0 agents falls back to onBroadcast cleanly
    fireEvent.click(screen.getByTestId('launch-stage-btn'));
    expect(onBroadcast).toHaveBeenCalledTimes(1);

    // Rerender with connected agents + autowork sync callback
    rerender(
      React.createElement(WorkflowPlaybookStudio, {
        agents: createMockAgents(),
        onBroadcast,
        onApplyAutoworkDirective,
      }),
    );

    fireEvent.click(screen.getByTestId('sync-autowork-btn'));
    expect(onApplyAutoworkDirective).toHaveBeenCalledWith(
      'agent:atlas:main',
      expect.stringContaining('Parallel Feature Swarm'),
    );
  });

  it('displays live agent behavior telemetry, supports blocking a stage, and resets run state', () => {
    const agents = createMockAgents();
    const onRunStateChange = vi.fn();
    const agentStates: Record<string, AgentDashboardState> = {
      'lead-opus': createAgentState({
        behavior: 'researching',
        totalTokens: 18_500,
        contextTokens: 64_000,
        maxContextTokens: 128_000,
        toolName: 'semantic_search',
      }),
    };

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        agentStates,
        onRunStateChange,
      }),
    );

    const leadTelemetry = screen.getByTestId('telemetry-agent-lead-opus');
    expect(leadTelemetry).toHaveTextContent('researching');
    expect(leadTelemetry).toHaveTextContent('semantic_search');
    expect(leadTelemetry).toHaveTextContent('ctx 50%');

    // Mark stage blocked
    fireEvent.change(screen.getByLabelText('Stage handoff notes'), {
      target: { value: 'Waiting on schema approval' },
    });
    fireEvent.click(screen.getByTestId('fail-stage-btn'));
    expect(screen.getByTestId('run-status-badge')).toHaveTextContent('failed');

    // Reset run back to idle
    fireEvent.click(screen.getByTestId('reset-run-btn'));
    expect(screen.getByTestId('run-status-badge')).toHaveTextContent('idle');
    expect(onRunStateChange).toHaveBeenCalled();
  });

  it('awaits async onDispatchPrompt callbacks sequentially without dropping prompts', async () => {
    const agents = createMockAgents();
    const callOrder: string[] = [];
    const onDispatchPrompt = vi.fn(async (agentId: string) => {
      await Promise.resolve();
      callOrder.push(agentId);
    });

    render(
      React.createElement(WorkflowPlaybookStudio, {
        agents,
        onDispatchPrompt,
      }),
    );

    fireEvent.click(screen.getByTestId('stage-step-parallel-implementation'));
    fireEvent.click(screen.getByTestId('launch-stage-btn'));

    await vi.waitFor(() => {
      expect(callOrder.length).toBe(4);
    });
    expect(onDispatchPrompt).toHaveBeenCalledTimes(4);
  });
});
