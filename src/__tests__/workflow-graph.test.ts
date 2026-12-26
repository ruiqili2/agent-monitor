// ============================================================================
// Workflow Graph, Scenario Simulator & Workflow UI Components — Test Suite
// ============================================================================

import { createElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
} from '@/lib/types';
import { behaviorToOfficeState } from '@/lib/state-mapper';
import {
  buildWorkflowTopology,
  WORKFLOW_STAGE_ORDER,
} from '@/lib/workflow-graph';
import {
  SCENARIO_PRESETS,
  createScenarioState,
  advanceScenarioTick,
  stepScenario,
  resetScenario,
  setScenarioPaused,
  setScenarioSpeed,
  switchScenarioPreset,
  controlScenarioPlayback,
  getScenarioIntervalMs,
  type ScenarioPresetId,
} from '@/lib/scenario-simulator';
import WorkflowStageBar from '@/components/workflow/WorkflowStageBar';
import SubagentTopologyView from '@/components/workflow/SubagentTopologyView';
import HandoffTimeline from '@/components/workflow/HandoffTimeline';

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function makeAgent(
  id: string,
  overrides: Partial<AgentConfig> = {},
): AgentConfig {
  return {
    id,
    name: overrides.name ?? id,
    emoji: overrides.emoji ?? '🤖',
    color: overrides.color ?? '#4FC3F7',
    avatar: overrides.avatar ?? 'glasses',
    model: overrides.model ?? 'gpt-5.3-codex',
    modelProvider: overrides.modelProvider ?? 'openai',
    ...overrides,
  };
}

function makeState(
  behavior: AgentBehavior = 'working',
  overrides: Partial<AgentDashboardState> = {},
): AgentDashboardState {
  const inputTokens = overrides.inputTokens ?? 4000;
  const outputTokens = overrides.outputTokens ?? 1500;
  const totalTokens = overrides.totalTokens ?? inputTokens + outputTokens;
  return {
    behavior,
    officeState: behaviorToOfficeState(behavior),
    currentTask:
      overrides.currentTask !== undefined
        ? overrides.currentTask
        : behavior === 'idle'
          ? null
          : {
              id: `task-${Math.random()}`,
              title: 'Executing task',
              status: 'active',
              startedAt: 1700000000000,
            },
    taskHistory: overrides.taskHistory ?? [],
    tokenUsage: overrides.tokenUsage ?? [],
    inputTokens,
    outputTokens,
    totalTokens,
    usageKnown: true,
    contextTokens: overrides.contextTokens ?? 16000,
    maxContextTokens: overrides.maxContextTokens ?? 128000,
    totalTasks: overrides.totalTasks ?? 1,
    lastActivity: overrides.lastActivity ?? 1700000005000,
    sessionLog: overrides.sessionLog ?? [],
    toolName: overrides.toolName ?? null,
    toolPhase: overrides.toolPhase ?? null,
    statusSummary: overrides.statusSummary,
    uptime: overrides.uptime ?? 120,
  };
}

// ---------------------------------------------------------------------------
// 1. Hierarchy Reconstruction, Orphans & Cycle Safety
// ---------------------------------------------------------------------------

describe('buildWorkflowTopology — hierarchy, orphans & cycle safety', () => {
  it('handles empty agent list cleanly with safe defaults', () => {
    const topo = buildWorkflowTopology([], {}, []);
    expect(topo.nodes).toHaveLength(0);
    expect(topo.edges).toHaveLength(0);
    expect(topo.pattern).toBe('single');
    expect(topo.currentStage).toBe('plan');
    expect(topo.stagePipeline).toHaveLength(WORKFLOW_STAGE_ORDER.length);
    expect(topo.activeConcurrency).toBe(0);
    expect(topo.fanOutWidth).toBe(0);
  });

  it('classifies standalone peers without subagents as single pattern', () => {
    const agents = [
      makeAgent('peer-1', { name: 'Atlas' }),
      makeAgent('peer-2', { name: 'Nova' }),
    ];
    const states = {
      'peer-1': makeState('working'),
      'peer-2': makeState('idle', { inputTokens: 0, outputTokens: 0, totalTokens: 0 }),
    };

    const topo = buildWorkflowTopology(agents, states);
    expect(topo.pattern).toBe('single');
    expect(topo.coordinatorIds).toEqual([]);
    expect(topo.standalonePeerIds).toEqual(['peer-1', 'peer-2']);
    expect(topo.nodeMap['peer-1'].role).toBe('peer');
    expect(topo.activeConcurrency).toBe(1);
  });

  it('reconstructs multi-depth trees via parentId and rolls up subtree tokens', () => {
    const agents = [
      makeAgent('root', { name: 'Root Lead', depth: 0 }),
      makeAgent('mid-a', { name: 'Mid Lead A', isSubagent: true, parentId: 'root', depth: 1 }),
      makeAgent('mid-b', { name: 'Mid Worker B', isSubagent: true, parentId: 'root', depth: 1 }),
      makeAgent('leaf-1', { name: 'Leaf 1', isSubagent: true, parentId: 'mid-a', depth: 2 }),
      makeAgent('leaf-2', { name: 'Leaf 2', isSubagent: true, parentId: 'mid-a', depth: 2 }),
    ];
    const states = {
      root: makeState('working', { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 }),
      'mid-a': makeState('meeting', { inputTokens: 2000, outputTokens: 1000, totalTokens: 3000 }),
      'mid-b': makeState('working', { inputTokens: 3000, outputTokens: 1000, totalTokens: 4000 }),
      'leaf-1': makeState('working', { inputTokens: 4000, outputTokens: 2000, totalTokens: 6000 }),
      'leaf-2': makeState('reporting', { inputTokens: 5000, outputTokens: 2500, totalTokens: 7500 }),
    };

    const topo = buildWorkflowTopology(agents, states);
    expect(topo.maxDepth).toBe(2);
    expect(topo.pattern).toBe('hierarchical_swarm');
    expect(topo.coordinatorIds).toEqual(['root']);
    expect(topo.nodeMap['root'].subtree.descendantCount).toBe(4);
    expect(topo.nodeMap['root'].subtree.totalTokens).toBe(1500 + 3000 + 4000 + 6000 + 7500);
    expect(topo.nodeMap['mid-a'].subtree.descendantCount).toBe(2);
    expect(topo.nodeMap['mid-a'].subtree.totalTokens).toBe(3000 + 6000 + 7500);
    expect(topo.nodeMap['leaf-1'].rootId).toBe('root');
    expect(topo.nodeMap['leaf-1'].depth).toBe(2);
  });

  it('infers parent-child links from OpenClaw sessionKey hierarchy and subagentIds', () => {
    const agents = [
      makeAgent('main-sess', {
        name: 'Main Agent',
        sessionKey: 'agent:main:main',
        subagentIds: ['sub-explicit'],
      }),
      makeAgent('sub-explicit', {
        name: 'Explicit Child',
        isSubagent: true,
      }),
      makeAgent('sub-by-key', {
        name: 'Key Child',
        isSubagent: true,
        sessionKey: 'agent:main:main:subagent:key-1',
      }),
      makeAgent('nested-by-key', {
        name: 'Nested Key Child',
        isSubagent: true,
        sessionKey: 'agent:main:main:subagent:key-1:subagent:deep-2',
      }),
    ];

    const topo = buildWorkflowTopology(agents, {});
    expect(topo.nodeMap['sub-explicit'].parentId).toBe('main-sess');
    expect(topo.nodeMap['sub-by-key'].parentId).toBe('main-sess');
    expect(topo.nodeMap['nested-by-key'].parentId).toBe('sub-by-key');
    expect(topo.nodeMap['nested-by-key'].depth).toBe(2);
    expect(topo.maxDepth).toBe(2);
  });

  it('recovers orphan subagents via rootId or namespace root and preserves unattached orphans', () => {
    const agents = [
      makeAgent('coord', {
        name: 'Coordinator',
        sessionKey: 'agent:alpha:main',
      }),
      makeAgent('orphan-with-root', {
        name: 'Recovered Via RootId',
        isSubagent: true,
        parentId: 'deleted-mid-node',
        rootId: 'coord',
      }),
      makeAgent('orphan-with-ns', {
        name: 'Recovered Via Namespace',
        isSubagent: true,
        parentSessionKey: 'agent:alpha:subagent:gone',
        sessionKey: 'agent:alpha:subagent:gone:subagent:leaf',
      }),
      makeAgent('true-orphan', {
        name: 'Unattached Orphan',
        isSubagent: true,
        parentId: 'ghost-coordinator',
      }),
    ];

    const topo = buildWorkflowTopology(agents, {});
    expect(topo.orphanIds).toEqual(
      expect.arrayContaining(['orphan-with-root', 'orphan-with-ns', 'true-orphan']),
    );
    // Recovered orphans reattach under coord
    expect(topo.nodeMap['orphan-with-root'].parentId).toBe('coord');
    expect(topo.nodeMap['orphan-with-root'].isOrphan).toBe(true);
    expect(topo.nodeMap['orphan-with-ns'].parentId).toBe('coord');
    // Unattached orphan remains visible as top-level orphan_subagent
    expect(topo.nodeMap['true-orphan'].parentId).toBeNull();
    expect(topo.nodeMap['true-orphan'].role).toBe('orphan_subagent');
    expect(topo.nodes).toHaveLength(4);
  });

  it('safely breaks self-loops, 2-cycles, and 3-cycles without infinite recursion', () => {
    const agents = [
      makeAgent('self', { parentId: 'self' }),
      makeAgent('cyc-a', { parentId: 'cyc-c', depth: 0, isSubagent: false }),
      makeAgent('cyc-b', { parentId: 'cyc-a', depth: 1, isSubagent: true }),
      makeAgent('cyc-c', { parentId: 'cyc-b', depth: 2, isSubagent: true }),
    ];
    const states = {
      self: makeState('working'),
      'cyc-a': makeState('working'),
      'cyc-b': makeState('working'),
      'cyc-c': makeState('working'),
    };

    const topo = buildWorkflowTopology(agents, states);
    expect(topo.nodes).toHaveLength(4);
    expect(topo.nodeMap['self'].parentId).toBeNull();
    // cyc-a has lowest declared depth & !isSubagent, so cycle breaks before cyc-a
    expect(topo.nodeMap['cyc-a'].parentId).toBeNull();
    expect(topo.nodeMap['cyc-b'].parentId).toBe('cyc-a');
    expect(topo.nodeMap['cyc-c'].parentId).toBe('cyc-b');
    expect(topo.maxDepth).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// 2. Pattern, Stage, Edge Status, Layout & Bottleneck Inference
// ---------------------------------------------------------------------------

describe('buildWorkflowTopology — pattern, stage, layout & bottlenecks', () => {
  it('infers parallel_fanout and execute stage when multiple subagents work concurrently', () => {
    const agents = [
      makeAgent('lead', { name: 'Lead' }),
      makeAgent('w1', { name: 'Worker 1', isSubagent: true, parentId: 'lead' }),
      makeAgent('w2', { name: 'Worker 2', isSubagent: true, parentId: 'lead' }),
      makeAgent('w3', { name: 'Worker 3', isSubagent: true, parentId: 'lead' }),
    ];
    const states = {
      lead: makeState('working'),
      w1: makeState('working', { toolName: 'edit_file', toolPhase: 'applying' }),
      w2: makeState('researching', { toolName: 'web_search', toolPhase: 'fetching' }),
      w3: makeState('working', { toolName: 'write_tests', toolPhase: 'running' }),
    };

    const topo = buildWorkflowTopology(agents, states);
    expect(topo.pattern).toBe('parallel_fanout');
    expect(topo.currentStage).toBe('execute');
    expect(topo.fanOutWidth).toBe(3);
    expect(topo.activeConcurrency).toBe(4);
    expect(topo.edges.every((e) => e.status === 'active_delegation')).toBe(true);
  });

  it('infers sequential_pipeline for linear chains and staged 1-by-1 handoffs', () => {
    const linearAgents = [
      makeAgent('step-1', { name: 'Planner' }),
      makeAgent('step-2', { name: 'Builder', isSubagent: true, parentId: 'step-1' }),
      makeAgent('step-3', { name: 'Publisher', isSubagent: true, parentId: 'step-2' }),
    ];
    const linearTopo = buildWorkflowTopology(linearAgents, {
      'step-1': makeState('working'),
      'step-2': makeState('working'),
      'step-3': makeState('deploying'),
    });
    expect(linearTopo.pattern).toBe('sequential_pipeline');

    // Staged siblings under 1 coordinator: 1 done, 1 active, 1 not started
    const stagedAgents = [
      makeAgent('coord', { name: 'Coordinator' }),
      makeAgent('s1', { name: 'Stage 1', isSubagent: true, parentId: 'coord' }),
      makeAgent('s2', { name: 'Stage 2', isSubagent: true, parentId: 'coord' }),
      makeAgent('s3', { name: 'Stage 3', isSubagent: true, parentId: 'coord' }),
    ];
    const stagedTopo = buildWorkflowTopology(stagedAgents, {
      coord: makeState('working'),
      s1: makeState('idle', { inputTokens: 8000, outputTokens: 2000, totalTokens: 10000 }),
      s2: makeState('working', { inputTokens: 3000, outputTokens: 900, totalTokens: 3900 }),
      s3: makeState('idle', { inputTokens: 0, outputTokens: 0, totalTokens: 0, totalTasks: 0 }),
    });
    expect(stagedTopo.pattern).toBe('sequential_pipeline');
  });

  it('infers review_loop and verify stage when verifier critiques and debugs', () => {
    const agents = [
      makeAgent('lead', { name: 'Lead' }),
      makeAgent('impl', { name: 'Implementer', isSubagent: true, parentId: 'lead' }),
      makeAgent('qa', { name: 'Security Reviewer', isSubagent: true, parentId: 'lead' }),
    ];
    const states = {
      lead: makeState('thinking'),
      impl: makeState('idle', { inputTokens: 12000, outputTokens: 4000, totalTokens: 16000 }),
      qa: makeState('debugging', {
        toolName: 'semgrep_scan',
        statusSummary: 'Subagent running revision re-check after audit finding',
      }),
    };
    const events: ActivityEvent[] = [
      {
        id: 'ev-1',
        agentId: 'qa',
        agentName: 'Security Reviewer',
        agentEmoji: '🛡️',
        type: 'message',
        message: 'Changes requested: sanitize query param; running revision check',
        timestamp: 1700000006000,
      },
    ];

    const topo = buildWorkflowTopology(agents, states, events);
    expect(topo.pattern).toBe('review_loop');
    expect(topo.currentStage).toBe('verify');
    expect(topo.nodeMap['qa'].role).toBe('verifier');
  });

  it('infers plan, delegate, blocked, and synthesize stages accurately', () => {
    const baseAgents = [
      makeAgent('lead', { name: 'Lead' }),
      makeAgent('sub1', { name: 'Worker 1', isSubagent: true, parentId: 'lead' }),
      makeAgent('sub2', { name: 'Worker 2', isSubagent: true, parentId: 'lead' }),
    ];

    // Plan: single coordinator thinking before subagents start
    const planTopo = buildWorkflowTopology(
      [baseAgents[0]],
      { lead: makeState('thinking', { inputTokens: 500, outputTokens: 200, totalTokens: 700 }) },
    );
    expect(planTopo.currentStage).toBe('plan');

    // Delegate: coordinator meeting & subagents receiving_task with 0 tokens
    const delegateTopo = buildWorkflowTopology(baseAgents, {
      lead: makeState('meeting'),
      sub1: makeState('receiving_task', { inputTokens: 0, outputTokens: 0, totalTokens: 0 }),
      sub2: makeState('receiving_task', { inputTokens: 0, outputTokens: 0, totalTokens: 0 }),
    });
    expect(delegateTopo.currentStage).toBe('delegate');

    // Blocked: subagent panicking
    const blockedTopo = buildWorkflowTopology(baseAgents, {
      lead: makeState('thinking'),
      sub1: makeState('panicking', { statusSummary: 'Hit fatal error' }),
      sub2: makeState('idle', { inputTokens: 4000, outputTokens: 1000, totalTokens: 5000 }),
    });
    expect(blockedTopo.currentStage).toBe('blocked');
    expect(blockedTopo.blockedNodeIds).toContain('sub1');
    expect(blockedTopo.edges.find((e) => e.targetId === 'sub1')?.status).toBe('error');

    // Synthesize: subagents done, lead reporting final synthesis
    const synthTopo = buildWorkflowTopology(baseAgents, {
      lead: makeState('reporting', { statusSummary: 'Synthesizing final summary' }),
      sub1: makeState('idle', { inputTokens: 9000, outputTokens: 3000, totalTokens: 12000 }),
      sub2: makeState('idle', { inputTokens: 8000, outputTokens: 2500, totalTokens: 10500 }),
    });
    expect(synthTopo.currentStage).toBe('synthesize');
    expect(synthTopo.edges.every((e) => e.status === 'completed')).toBe(true);
  });

  it('detects waiting_barrier edges, straggler bottlenecks, and context saturation bottlenecks', () => {
    const agents = [
      makeAgent('lead', { name: 'Lead' }),
      makeAgent('fast-1', { name: 'Fast 1', isSubagent: true, parentId: 'lead' }),
      makeAgent('fast-2', { name: 'Fast 2', isSubagent: true, parentId: 'lead' }),
      makeAgent('slow-3', { name: 'Slow Straggler', isSubagent: true, parentId: 'lead' }),
    ];
    const states = {
      lead: makeState('thinking', { contextTokens: 112000, maxContextTokens: 128000 }), // 88% ctx
      'fast-1': makeState('idle', { inputTokens: 6000, outputTokens: 2000, totalTokens: 8000 }),
      'fast-2': makeState('reporting', { inputTokens: 7000, outputTokens: 2500, totalTokens: 9500 }),
      'slow-3': makeState('working', { inputTokens: 9000, outputTokens: 3000, totalTokens: 12000 }),
    };

    const topo = buildWorkflowTopology(agents, states);
    expect(topo.edges.find((e) => e.targetId === 'fast-1')?.status).toBe('waiting_barrier');
    expect(topo.edges.find((e) => e.targetId === 'fast-2')?.status).toBe('streaming_result');
    expect(topo.edges.find((e) => e.targetId === 'slow-3')?.status).toBe('active_delegation');

    // Lead has 88% context saturation -> bottleneck; slow-3 is barrier straggler -> bottleneck
    expect(topo.bottleneckNodeIds).toContain('lead');
    expect(topo.bottleneckNodeIds).toContain('slow-3');
    expect(topo.nodeMap['slow-3'].bottleneckReason).toContain('straggler');
  });

  it('computes deterministic non-overlapping 2D layout and supports subtree collapsing', () => {
    const agents = [
      makeAgent('root', { name: 'Coordinator' }),
      makeAgent('c1', { name: 'Child 1', isSubagent: true, parentId: 'root' }),
      makeAgent('c2', { name: 'Child 2', isSubagent: true, parentId: 'root' }),
      makeAgent('gc1', { name: 'Grandchild 1', isSubagent: true, parentId: 'c1' }),
    ];

    const first = buildWorkflowTopology(agents, {});
    const second = buildWorkflowTopology(agents, {});

    // Deterministic coordinates
    expect(first.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y }))).toEqual(
      second.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y })),
    );

    // Column strictly increases with depth
    expect(first.nodeMap['root'].x).toBeLessThan(first.nodeMap['c1'].x);
    expect(first.nodeMap['c1'].x).toBeLessThan(first.nodeMap['gc1'].x);
    // Siblings in same column do not overlap vertically
    expect(
      Math.abs(first.nodeMap['c1'].y - first.nodeMap['c2'].y),
    ).toBeGreaterThanOrEqual(first.nodeMap['c1'].height);

    // Collapsing c1 hides gc1 from visible nodes/edges while preserving allNodes
    const collapsed = buildWorkflowTopology(agents, {}, [], {
      collapsedNodeIds: ['c1'],
    });
    expect(collapsed.allNodes).toHaveLength(4);
    expect(collapsed.nodes).toHaveLength(3);
    expect(collapsed.nodes.some((n) => n.id === 'gc1')).toBe(false);
    expect(collapsed.nodeMap['c1'].isCollapsed).toBe(true);
    expect(collapsed.nodeMap['c1'].hiddenChildCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. Multi-Agent Scenario Simulator (All 4 Presets & Playback Controls)
// ---------------------------------------------------------------------------

describe('scenario-simulator — presets, multi-tick progression & playback', () => {
  it('exposes all 4 switchable presets with valid metadata', () => {
    const ids = SCENARIO_PRESETS.map((p) => p.id);
    expect(ids).toEqual([
      'pr-swarm',
      'deep-research',
      'incident-warroom',
      'hybrid-fleet',
    ]);
  });

  it.each<ScenarioPresetId>([
    'pr-swarm',
    'deep-research',
    'incident-warroom',
    'hybrid-fleet',
  ])('advances preset "%s" deterministically across 16 ticks with monotonic cumulative tokens', (presetId) => {
    let state = createScenarioState(presetId, { now: 1760000000000 });
    expect(state.tick).toBe(0);
    expect(state.agents.length).toBeGreaterThanOrEqual(1);

    let previousCycleEndTokens = 0;

    for (let t = 1; t <= 16; t++) {
      state = advanceScenarioTick(state);
      expect(state.tick).toBe(t);
      expect(state.topology.nodes.length).toBe(state.agents.length);
      expect(state.systemStats.totalAgents).toBe(state.agents.length);

      // Every agent state has realistic token & context fields
      for (const agent of state.agents) {
        const st = state.agentStates[agent.id];
        expect(st).toBeDefined();
        expect(st.usageKnown).toBe(true);
        expect(st.totalTokens).toBe((st.inputTokens ?? 0) + (st.outputTokens ?? 0));
        expect(st.maxContextTokens).toBeGreaterThan(0);
        expect(st.statusSummary).toBeTruthy();
      }

      if (state.stepIndex === state.totalSteps - 1) {
        expect(state.topology.totals.totalTokens).toBeGreaterThan(previousCycleEndTokens);
        previousCycleEndTokens = state.topology.totals.totalTokens;
      }
    }

    expect(state.loopCount).toBeGreaterThanOrEqual(2);
    expect(state.events.length).toBeGreaterThan(0);
    expect(state.handoffs.length).toBeGreaterThan(0);
  });

  it('simulates error escalation & retry recovery in incident-warroom', () => {
    let state = createScenarioState('incident-warroom');
    // Step 3 is Debugger Sandbox Crash & Error Escalation
    state = advanceScenarioTick(state, { steps: 3 });
    expect(state.stepIndex).toBe(3);
    expect(state.agentStates['root-debugger'].behavior).toBe('panicking');
    expect(state.topology.currentStage).toBe('blocked');
    expect(state.handoffs.some((h) => h.kind === 'error_escalation')).toBe(true);

    // Step 4 recovers via retry
    state = advanceScenarioTick(state, { steps: 1 });
    expect(state.stepIndex).toBe(4);
    expect(state.agentStates['root-debugger'].behavior).toBe('reviving');
    expect(state.topology.currentStage).not.toBe('blocked');
  });

  it('simulates depth-2 cloud + local Ollama fleet in hybrid-fleet', () => {
    let state = createScenarioState('hybrid-fleet');
    state = advanceScenarioTick(state, { steps: 2 });
    expect(state.topology.maxDepth).toBe(2);
    expect(state.topology.pattern).toBe('hierarchical_swarm');

    const providers = new Set(state.agents.map((a) => a.modelProvider));
    expect(providers.has('anthropic')).toBe(true);
    expect(providers.has('openai')).toBe(true);
    expect(providers.has('ollama')).toBe(true);
  });

  it('respects pause, manual step, speed scaling, preset switching, and reset controls', () => {
    let state = createScenarioState('pr-swarm', { paused: true, speed: 1 });
    // Regular timer tick is a no-op while paused
    const pausedTick = advanceScenarioTick(state);
    expect(pausedTick.tick).toBe(0);

    // Manual step advances even while paused
    state = stepScenario(state);
    expect(state.tick).toBe(1);

    // Resume & speed change
    state = setScenarioPaused(state, false);
    state = setScenarioSpeed(state, 2);
    expect(getScenarioIntervalMs(0.5, 2000)).toBe(4000);
    expect(getScenarioIntervalMs(1, 2000)).toBe(2000);
    expect(getScenarioIntervalMs(2, 2000)).toBe(1000);

    // Reducer control actions
    state = controlScenarioPlayback(state, { type: 'step' });
    expect(state.tick).toBe(2);

    state = switchScenarioPreset(state, 'deep-research');
    expect(state.presetId).toBe('deep-research');
    expect(state.tick).toBe(0);
    expect(state.speed).toBe(2);

    state = advanceScenarioTick(state, { steps: 3 });
    expect(state.tick).toBe(3);

    state = resetScenario(state);
    expect(state.tick).toBe(0);
    expect(state.stepIndex).toBe(0);
  });

  it('maintains bounded event/handoff buffers across a 34-tick endurance run', () => {
    let state = createScenarioState('pr-swarm');
    state = advanceScenarioTick(state, { steps: 34 });
    expect(state.tick).toBe(34);
    expect(state.loopCount).toBe(4);
    expect(state.stepIndex).toBe(6);
    expect(state.events.length).toBeLessThanOrEqual(80);
    expect(state.handoffs.length).toBeLessThanOrEqual(60);
    expect(state.topology.totals.totalTokens).toBeGreaterThan(500000);
  });
});

// ---------------------------------------------------------------------------
// 4. UI Component Rendering & Interaction Tests
// ---------------------------------------------------------------------------

describe('Workflow UI components', () => {
  it('renders WorkflowStageBar with 5-stage pipeline, KPIs, and interactive simulator controls', () => {
    const sim = createScenarioState('pr-swarm', { initialStep: 2 });
    const onSelectPreset = vi.fn();
    const onTogglePause = vi.fn();
    const onStep = vi.fn();
    const onReset = vi.fn();
    const onSpeedChange = vi.fn();

    render(
      createElement(WorkflowStageBar, {
        topology: sim.topology,
        simulationMode: true,
        activePresetId: sim.presetId,
        paused: sim.paused,
        speed: sim.speed,
        currentStep: sim.stepIndex,
        totalSteps: sim.totalSteps,
        stepTitle: sim.stepTitle,
        stepDescription: sim.stepDescription,
        onSelectPreset,
        onTogglePause,
        onStep,
        onReset,
        onSpeedChange,
      }),
    );

    // All 5 stages render
    for (const stage of WORKFLOW_STAGE_ORDER) {
      expect(screen.getByTestId(`workflow-stage-${stage}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('workflow-stage-execute')).toHaveAttribute('data-status', 'active');
    expect(screen.getByTestId('workflow-pattern-badge')).toHaveTextContent('Parallel Fan-Out');
    expect(screen.getByTestId('kpi-fanout')).toHaveTextContent('3×');

    // Preset & playback button callbacks
    fireEvent.click(screen.getByTestId('preset-btn-hybrid-fleet'));
    expect(onSelectPreset).toHaveBeenCalledWith('hybrid-fleet');

    fireEvent.click(screen.getByTestId('playback-toggle-btn'));
    expect(onTogglePause).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('playback-step-btn'));
    expect(onStep).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('playback-reset-btn'));
    expect(onReset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('playback-speed-2'));
    expect(onSpeedChange).toHaveBeenCalledWith(2);
  });

  it('renders WorkflowStageBar blocked alert state in live (non-simulation) mode', () => {
    const blockedSim = createScenarioState('incident-warroom', { initialStep: 3 });

    render(
      createElement(WorkflowStageBar, {
        agents: blockedSim.agents,
        agentStates: blockedSim.agentStates,
        events: blockedSim.events,
        simulationMode: false,
      }),
    );

    expect(screen.queryByTestId('scenario-simulator-controls')).not.toBeInTheDocument();
    expect(screen.getByTestId('workflow-current-stage-badge')).toHaveTextContent('Blocked');
    expect(screen.getByTestId('kpi-health')).toHaveTextContent('Blocked');
  });

  it('renders SubagentTopologyView, selects nodes to inspect, collapses subtrees, and zooms', () => {
    const sim = createScenarioState('hybrid-fleet', { initialStep: 2 });
    const onChatClick = vi.fn();

    render(
      createElement(SubagentTopologyView, {
        topology: sim.topology,
        onChatClick,
      }),
    );

    // All 7 hybrid-fleet nodes rendered initially
    expect(screen.getByTestId('topology-node-opus-planner')).toBeInTheDocument();
    expect(screen.getByTestId('topology-node-codex-lead')).toBeInTheDocument();
    expect(screen.getByTestId('topology-node-qwen-indexer')).toBeInTheDocument();

    // Click node to open inspector panel
    fireEvent.click(screen.getByTestId('topology-node-codex-lead'));
    const inspector = screen.getByTestId('topology-node-inspector');
    expect(inspector).toBeInTheDocument();
    expect(within(inspector).getByText('Codex Refactor Lead')).toBeInTheDocument();

    // Trigger chat callback from inspector
    fireEvent.click(within(inspector).getByText(/Direct Chat/i));
    expect(onChatClick).toHaveBeenCalledWith('codex-lead');

    // Close inspector
    fireEvent.click(screen.getByTestId('close-inspector-btn'));
    expect(screen.queryByTestId('topology-node-inspector')).not.toBeInTheDocument();

    // Collapse local-router subtree -> hides qwen-indexer & ollama-embedder
    fireEvent.click(screen.getByTestId('collapse-toggle-local-router'));
    expect(screen.queryByTestId('topology-node-qwen-indexer')).not.toBeInTheDocument();
    expect(screen.getByTestId('topology-expand-all')).toBeInTheDocument();

    // Expand All restores hidden descendants
    fireEvent.click(screen.getByTestId('topology-expand-all'));
    expect(screen.getByTestId('topology-node-qwen-indexer')).toBeInTheDocument();

    // Zoom controls update zoom readout
    expect(screen.getByTestId('topology-zoom-value')).toHaveTextContent('100%');
    fireEvent.click(screen.getByTestId('topology-zoom-in'));
    expect(screen.getByTestId('topology-zoom-value')).toHaveTextContent('115%');
    fireEvent.click(screen.getByTestId('topology-zoom-out'));
    expect(screen.getByTestId('topology-zoom-value')).toHaveTextContent('100%');
    fireEvent.click(screen.getByTestId('topology-zoom-fit'));
    expect(screen.getByTestId('topology-zoom-value')).toHaveTextContent('100%');
  });

  it('renders SubagentTopologyView directly from raw agents & agentStates props', () => {
    const sim = createScenarioState('deep-research', { initialStep: 2 });
    render(
      createElement(SubagentTopologyView, {
        agents: sim.agents,
        agentStates: sim.agentStates,
        events: sim.events,
        handoffs: sim.handoffs,
      }),
    );

    expect(screen.getByTestId('topology-node-lead-researcher')).toBeInTheDocument();
    expect(screen.getByTestId('topology-node-paper-scout')).toBeInTheDocument();
    // Keyboard Enter opens inspector
    fireEvent.keyDown(screen.getByTestId('topology-node-paper-scout'), { key: 'Enter' });
    expect(screen.getByTestId('topology-node-inspector')).toBeInTheDocument();
  });

  it('renders HandoffTimeline, filters by handoff category, and selects agents on click', () => {
    const sim = createScenarioState('incident-warroom', { initialStep: 5 });
    const onSelectAgent = vi.fn();

    render(
      createElement(HandoffTimeline, {
        handoffs: sim.handoffs,
        selectedAgentId: 'root-debugger',
        onSelectAgent,
      }),
    );

    expect(screen.getByTestId('handoff-timeline')).toBeInTheDocument();
    const totalCount = sim.handoffs.length;
    expect(screen.getByTestId('handoff-count-badge')).toHaveTextContent(String(totalCount));

    // Filter to Errors only -> shows the Root-Cause Debugger escalation
    fireEvent.click(screen.getByTestId('handoff-filter-errors'));
    expect(screen.getByTestId('handoff-count-badge')).toHaveTextContent('1');
    expect(screen.getByText(/double client\.release\(\)/i)).toBeInTheDocument();

    // Clicking agent button invokes onSelectAgent
    fireEvent.click(screen.getByRole('button', { name: /Root-Cause Debugger/i }));
    expect(onSelectAgent).toHaveBeenCalledWith('root-debugger');
  });
});
