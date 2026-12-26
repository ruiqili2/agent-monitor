// ============================================================================
// Multi-Model Efficiency Arena & Smart Subagent Routing Advisor — Test Suite
// ============================================================================

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  resolveAgentRole,
  normalizeModelIdentity,
  resolveModelPricing,
  classifyAgentWorkload,
  recommendModelRouting,
  buildModelArenaReport,
  simulateRoutingRecommendations,
  enrichDemoArenaAgents,
  formatArenaCost,
  formatArenaDuration,
} from '@/lib/model-arena';
import { ModelEfficiencyArena } from '@/components/arena/ModelEfficiencyArena';
import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
} from '@/lib/types';

// ---------------------------------------------------------------------------
// Test Fixtures & Builders
// ---------------------------------------------------------------------------

function makeAgent(overrides: Partial<AgentConfig> & { id: string }): AgentConfig {
  return {
    name: overrides.name ?? `Agent-${overrides.id}`,
    emoji: '🤖',
    color: '#4FC3F7',
    avatar: 'robot',
    ...overrides,
  };
}

function makeState(
  overrides: Partial<AgentDashboardState> = {},
): AgentDashboardState {
  const behavior: AgentBehavior = overrides.behavior ?? 'working';
  return {
    behavior,
    officeState: 'working',
    currentTask: null,
    taskHistory: [],
    tokenUsage: [],
    inputTokens: 10_000,
    outputTokens: 2_500,
    totalTokens: 12_500,
    totalTasks: 2,
    lastActivity: 1_700_000_000_000,
    sessionLog: [],
    uptime: 3600,
    ...overrides,
  };
}

function makeTask(overrides: Partial<AgentTask> & { id: string }): AgentTask {
  return {
    title: 'Implement module',
    status: 'completed',
    startedAt: 1_700_000_000_000,
    completedAt: 1_700_000_030_000, // 30s
    tokenUsage: 4_000,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Role, Identity & Pricing Resolution
// ---------------------------------------------------------------------------

describe('resolveAgentRole', () => {
  it('identifies root sessions as coordinator and child/subagent sessions as subagent', () => {
    expect(resolveAgentRole({ isSubagent: false, parentId: null, depth: 0 })).toBe(
      'coordinator',
    );
    expect(resolveAgentRole({ isSubagent: true })).toBe('subagent');
    expect(resolveAgentRole({ parentId: 'root-1' })).toBe('subagent');
    expect(resolveAgentRole({ parentSessionKey: 'sess:root' })).toBe('subagent');
    expect(resolveAgentRole({ depth: 2 })).toBe('subagent');
  });
});

describe('normalizeModelIdentity', () => {
  it('normalizes explicit provider + model and strips duplicate provider prefixes', () => {
    expect(
      normalizeModelIdentity({
        modelProvider: 'Anthropic',
        model: 'anthropic/Claude-Opus-4',
      }),
    ).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-4',
      key: 'anthropic/claude-opus-4',
    });
  });

  it('splits combined provider/model strings and infers provider for bare models', () => {
    expect(normalizeModelIdentity({ model: 'openai/gpt-4o-mini' })).toEqual({
      provider: 'openai',
      model: 'gpt-4o-mini',
      key: 'openai/gpt-4o-mini',
    });
    expect(normalizeModelIdentity({ model: 'gemini-2.5-flash' })).toEqual({
      provider: 'google',
      model: 'gemini-2.5-flash',
      key: 'google/gemini-2.5-flash',
    });
    expect(normalizeModelIdentity({ model: 'qwen2.5-coder' })).toEqual({
      provider: 'qwen',
      model: 'qwen2.5-coder',
      key: 'qwen/qwen2.5-coder',
    });
  });

  it('falls back to sessionLog Model line or unknown/unassigned', () => {
    expect(
      normalizeModelIdentity({}, ['Channel: default', 'Model: anthropic/claude-3-5-haiku']),
    ).toEqual({
      provider: 'anthropic',
      model: 'claude-3-5-haiku',
      key: 'anthropic/claude-3-5-haiku',
    });
    expect(normalizeModelIdentity({})).toEqual({
      provider: 'unknown',
      model: 'unassigned',
      key: 'unknown/unassigned',
    });
  });
});

describe('resolveModelPricing', () => {
  it('maps frontier, balanced, and economy models to accurate tiers and pricing', () => {
    const opus = resolveModelPricing('anthropic', 'claude-opus-4');
    const o3Mini = resolveModelPricing('openai', 'o3-mini');
    const mini = resolveModelPricing('openai', 'gpt-4o-mini');
    const local = resolveModelPricing('ollama', 'llama3.2-local');

    expect(opus.tier).toBe('frontier');
    expect(opus.outputCostPer1MUsd).toBeGreaterThan(mini.outputCostPer1MUsd * 20);
    expect(o3Mini.tier).toBe('balanced');
    expect(mini.tier).toBe('economy');
    expect(local.tier).toBe('economy');
  });
});

// ---------------------------------------------------------------------------
// 2. Workload Complexity Classification
// ---------------------------------------------------------------------------

describe('classifyAgentWorkload', () => {
  it('classifies search/read/fetch tasks and tools as light_lookup', () => {
    const agent = makeAgent({ id: 'sub-search', isSubagent: true });
    const state = makeState({
      behavior: 'researching',
      toolName: 'web_search',
      taskHistory: [
        makeTask({ id: 't1', title: 'Search API docs and summarize endpoints' }),
      ],
    });
    const result = classifyAgentWorkload(agent, state, []);
    expect(result.dominant).toBe('light_lookup');
    expect(result.counts.light_lookup).toBeGreaterThan(
      result.counts.complex_reasoning,
    );
  });

  it('classifies debugging, memory leaks, and deployments as complex_reasoning', () => {
    const agent = makeAgent({ id: 'dbg-1', isSubagent: true });
    const state = makeState({
      behavior: 'debugging',
      taskHistory: [
        makeTask({ id: 't1', title: 'Debug memory leak and race condition' }),
      ],
    });
    const result = classifyAgentWorkload(agent, state, []);
    expect(result.dominant).toBe('complex_reasoning');
  });
});

// ---------------------------------------------------------------------------
// 3. Multi-Model Scorecard Aggregation & Role Breakdown
// ---------------------------------------------------------------------------

describe('buildModelArenaReport', () => {
  it('aggregates completion %, failure %, duration, tokens/task, O/I ratio, concurrency share, and cost/task', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'c1',
        name: 'Planner',
        modelProvider: 'anthropic',
        model: 'claude-sonnet-4',
        isSubagent: false,
      }),
      makeAgent({
        id: 's1',
        name: 'Worker-A',
        modelProvider: 'openai',
        model: 'gpt-4o-mini',
        isSubagent: true,
        parentId: 'c1',
      }),
      makeAgent({
        id: 's2',
        name: 'Worker-B',
        modelProvider: 'openai',
        model: 'gpt-4o-mini',
        isSubagent: true,
        parentId: 'c1',
      }),
    ];

    const agentStates: Record<string, AgentDashboardState> = {
      c1: makeState({
        behavior: 'working', // active
        inputTokens: 100_000,
        outputTokens: 25_000,
        totalTokens: 125_000,
        taskHistory: [
          makeTask({
            id: 'c1-t1',
            status: 'completed',
            startedAt: 1_000,
            completedAt: 41_000, // 40s
          }),
          makeTask({
            id: 'c1-t2',
            status: 'completed',
            startedAt: 50_000,
            completedAt: 70_000, // 20s
          }),
        ],
      }),
      s1: makeState({
        behavior: 'researching', // active
        inputTokens: 40_000,
        outputTokens: 10_000,
        totalTokens: 50_000,
        taskHistory: [
          makeTask({
            id: 's1-t1',
            status: 'completed',
            startedAt: 1_000,
            completedAt: 11_000, // 10s
          }),
          makeTask({
            id: 's1-t2',
            status: 'failed',
            startedAt: 12_000,
            completedAt: 22_000, // 10s
          }),
        ],
      }),
      s2: makeState({
        behavior: 'idle', // inactive
        inputTokens: 60_000,
        outputTokens: 10_000,
        totalTokens: 70_000,
        taskHistory: [
          makeTask({
            id: 's2-t1',
            status: 'completed',
            startedAt: 1_000,
            completedAt: 21_000, // 20s
          }),
          makeTask({
            id: 's2-t2',
            status: 'completed',
            startedAt: 25_000,
            completedAt: 45_000, // 20s
          }),
        ],
      }),
    };

    const report = buildModelArenaReport({ agents, agentStates });

    expect(report.totals.distinctModels).toBe(2);
    expect(report.totals.totalAgents).toBe(3);
    expect(report.totals.activeAgents).toBe(2); // c1 + s1

    const sonnet = report.models.find(
      (m) => m.key === 'anthropic/claude-sonnet-4',
    )!;
    const mini = report.models.find((m) => m.key === 'openai/gpt-4o-mini')!;

    expect(sonnet).toBeDefined();
    expect(mini).toBeDefined();

    // Sonnet checks: 2 completed, 0 failed => 100% completion, 30s avg duration
    expect(sonnet.completionRatePct).toBe(100);
    expect(sonnet.failureRatePct).toBe(0);
    expect(sonnet.avgTaskDurationSec).toBe(30);
    expect(sonnet.avgTokensPerCompletedTask).toBe(62_500);
    expect(sonnet.outputToInputRatio).toBe(0.25);
    expect(sonnet.activeConcurrencySharePct).toBe(50); // 1 of 2 active agents
    // Cost: 0.1M * $3 + 0.025M * $15 = $0.30 + $0.375 = $0.675 total => $0.3375 / task
    expect(sonnet.totalEstimatedCostUsd).toBeCloseTo(0.675, 4);
    expect(sonnet.estimatedCostPerCompletedTaskUsd).toBeCloseTo(0.3375, 4);

    // GPT-4o-mini checks: 3 completed, 1 failed => 75% completion, 25% fail
    expect(mini.completedTasks).toBe(3);
    expect(mini.failedTasks).toBe(1);
    expect(mini.completionRatePct).toBe(75);
    expect(mini.failureRatePct).toBe(25);
    expect(mini.avgTaskDurationSec).toBe(15); // (10 + 10 + 20 + 20) / 4
    expect(mini.avgTokensPerCompletedTask).toBe(40_000); // 120k / 3
    expect(mini.outputToInputRatio).toBe(0.2); // 20k / 100k
    expect(mini.activeConcurrencySharePct).toBe(50); // 1 of 2 active agents

    // Role summaries check
    expect(report.roleSummaries.coordinator.agentCount).toBe(1);
    expect(report.roleSummaries.coordinator.completedTasks).toBe(2);
    expect(report.roleSummaries.subagent.agentCount).toBe(2);
    expect(report.roleSummaries.subagent.completedTasks).toBe(3);
    expect(report.roleSummaries.subagent.failedTasks).toBe(1);
  });

  it('derives input/output tokens from tokenUsage snapshots and abort signals from sessionLog/activityFeed', () => {
    const agents = [
      makeAgent({
        id: 'a1',
        modelProvider: 'openai',
        model: 'gpt-4o',
      }),
    ];
    const agentStates: Record<string, AgentDashboardState> = {
      a1: {
        behavior: 'dead',
        officeState: 'waiting',
        currentTask: null,
        taskHistory: [],
        tokenUsage: [
          { timestamp: 1000, input: 3000, output: 1500, total: 4500 },
          { timestamp: 2000, input: 1000, output: 500, total: 1500 },
        ],
        totalTokens: 6000,
        totalTasks: 2,
        lastActivity: 2500,
        sessionLog: ['Warning: Last run aborted'],
        uptime: 100,
      },
    };
    const activityFeed: ActivityEvent[] = [
      {
        id: 'e1',
        agentId: 'a1',
        agentName: 'Agent-a1',
        agentEmoji: '🤖',
        type: 'task_start',
        message: 'Start work',
        timestamp: 10_000,
      },
      {
        id: 'e2',
        agentId: 'a1',
        agentName: 'Agent-a1',
        agentEmoji: '🤖',
        type: 'task_complete',
        message: 'Completed work',
        timestamp: 25_000,
      },
    ];

    const report = buildModelArenaReport({ agents, agentStates, activityFeed });
    const card = report.models[0];

    expect(card.inputTokens).toBe(4000);
    expect(card.outputTokens).toBe(2000);
    expect(card.outputToInputRatio).toBe(0.5);
    expect(card.completedTasks).toBe(1);
    expect(card.abortedRuns).toBe(1);
    expect(card.failedTasks).toBe(1);
    expect(card.avgTaskDurationSec).toBe(15);
  });

  it('keeps all 4 multi-axis scores bounded within [0, 100] and handles empty input', () => {
    const emptyReport = buildModelArenaReport({ agents: [], agentStates: {} });
    expect(emptyReport.models).toEqual([]);
    expect(emptyReport.recommendations).toEqual([]);
    expect(emptyReport.topOverallModelKey).toBeNull();

    const populated = buildModelArenaReport({
      agents: [makeAgent({ id: 'x', model: 'claude-3-5-haiku' })],
      agentStates: {
        x: makeState({
          taskHistory: [makeTask({ id: 'tx', status: 'completed' })],
        }),
      },
    });
    const axes = populated.models[0].axes;
    for (const key of [
      'throughput',
      'reliability',
      'tokenEfficiency',
      'costEfficiency',
      'composite',
    ] as const) {
      expect(axes[key]).toBeGreaterThanOrEqual(0);
      expect(axes[key]).toBeLessThanOrEqual(100);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Smart Subagent Routing Advisor (`recommendModelRouting`)
// ---------------------------------------------------------------------------

describe('recommendModelRouting', () => {
  it('recommends downshifting frontier models running simple read/search subagent tasks', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'coord',
        name: 'Lead',
        modelProvider: 'anthropic',
        model: 'claude-opus-4',
        isSubagent: false,
      }),
      makeAgent({
        id: 'sub-1',
        name: 'DocReader-1',
        modelProvider: 'anthropic',
        model: 'claude-opus-4',
        isSubagent: true,
        parentId: 'coord',
      }),
      makeAgent({
        id: 'sub-2',
        name: 'SearchBot-2',
        modelProvider: 'anthropic',
        model: 'claude-opus-4',
        isSubagent: true,
        parentId: 'coord',
      }),
    ];

    const agentStates: Record<string, AgentDashboardState> = {
      coord: makeState({
        behavior: 'thinking',
        taskHistory: [makeTask({ id: 'ct1', title: 'Architect system plan' })],
      }),
      'sub-1': makeState({
        behavior: 'researching',
        toolName: 'read_file',
        inputTokens: 200_000,
        outputTokens: 30_000,
        totalTokens: 230_000,
        taskHistory: [makeTask({ id: 'st1', title: 'Read docs and list files' })],
      }),
      'sub-2': makeState({
        behavior: 'researching',
        toolName: 'web_search',
        inputTokens: 150_000,
        outputTokens: 20_000,
        totalTokens: 170_000,
        taskHistory: [makeTask({ id: 'st2', title: 'Search changelog status' })],
      }),
    };

    const recs = recommendModelRouting({ agents, agentStates });
    const downshift = recs.find((r) => r.category === 'cost_optimization');

    expect(downshift).toBeDefined();
    expect(downshift!.sourceModelKey).toBe('anthropic/claude-opus-4');
    expect(downshift!.recommendedModelKey).toBe('anthropic/claude-3-5-haiku');
    expect(downshift!.targetRole).toBe('subagent');
    expect(downshift!.affectedAgentIds).toEqual(['sub-1', 'sub-2']);
    expect(downshift!.estimatedCostReductionPct).toBeGreaterThan(80);
    expect(downshift!.estimatedThroughputGainPct).toBeGreaterThanOrEqual(30);
    expect(downshift!.estimatedSavingsUsd).toBeGreaterThan(5);
  });

  it('recommends escalating complex debugging tasks with high failure rates on tiny/economy models', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'dbg-mini',
        name: 'TinyDebugger',
        modelProvider: 'openai',
        model: 'gpt-4o-mini',
        isSubagent: true,
      }),
    ];
    const agentStates: Record<string, AgentDashboardState> = {
      'dbg-mini': makeState({
        behavior: 'debugging',
        taskHistory: [
          makeTask({
            id: 'f1',
            title: 'Debug race condition in worker pool',
            status: 'failed',
          }),
          makeTask({
            id: 'f2',
            title: 'Fix memory leak crash',
            status: 'failed',
          }),
          makeTask({
            id: 'c1',
            title: 'Debug build script',
            status: 'completed',
          }),
        ],
      }),
    };

    const recs = recommendModelRouting({ agents, agentStates });
    const escalate = recs.find((r) => r.category === 'reliability_escalation');

    expect(escalate).toBeDefined();
    expect(escalate!.sourceModelKey).toBe('openai/gpt-4o-mini');
    expect(escalate!.recommendedModelKey).toBe('openai/gpt-4o');
    expect(escalate!.estimatedThroughputGainPct).toBeGreaterThanOrEqual(40);
    expect(escalate!.priority).toBe('high');
  });

  it('detects single-model concurrency bottlenecks across >= 3 agents and suggests sharding', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'm1', model: 'openai/gpt-4o', isSubagent: false }),
      makeAgent({ id: 'm2', model: 'openai/gpt-4o', isSubagent: true, parentId: 'm1' }),
      makeAgent({ id: 'm3', model: 'openai/gpt-4o', isSubagent: true, parentId: 'm1' }),
      makeAgent({ id: 'm4', model: 'openai/gpt-4o', isSubagent: true, parentId: 'm1' }),
    ];
    const agentStates: Record<string, AgentDashboardState> = {
      m1: makeState({ behavior: 'working' }),
      m2: makeState({ behavior: 'working' }),
      m3: makeState({ behavior: 'overloaded' }),
      m4: makeState({ behavior: 'working' }),
    };

    const recs = recommendModelRouting({ agents, agentStates });
    const bottleneck = recs.find((r) => r.category === 'bottleneck_relief');

    expect(bottleneck).toBeDefined();
    expect(bottleneck!.sourceModelKey).toBe('openai/gpt-4o');
    expect(bottleneck!.recommendedModelKey).toBe('google/gemini-2.5-flash');
    expect(bottleneck!.affectedAgentIds).toEqual(['m2', 'm3', 'm4']);
    expect(bottleneck!.estimatedThroughputGainPct).toBeGreaterThanOrEqual(25);
  });

  it('detects verbose output-to-input ratios and economy coordinators managing subagents', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'eco-coord',
        name: 'MiniBoss',
        modelProvider: 'anthropic',
        model: 'claude-3-5-haiku',
        isSubagent: false,
        subagentIds: ['verbose-sub'],
      }),
      makeAgent({
        id: 'verbose-sub',
        name: 'ChattySub',
        modelProvider: 'openai',
        model: 'gpt-4o',
        isSubagent: true,
        parentId: 'eco-coord',
      }),
    ];
    const agentStates: Record<string, AgentDashboardState> = {
      'eco-coord': makeState({
        behavior: 'working',
        taskHistory: [makeTask({ id: 't1', status: 'completed' })],
      }),
      'verbose-sub': makeState({
        behavior: 'working',
        inputTokens: 10_000,
        outputTokens: 15_000, // 1.5x O/I ratio!
        totalTokens: 25_000,
        taskHistory: [makeTask({ id: 't2', status: 'completed' })],
      }),
    };

    const recs = recommendModelRouting({ agents, agentStates });
    expect(recs.some((r) => r.category === 'token_hygiene')).toBe(true);
    expect(recs.some((r) => r.category === 'role_alignment')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. Simulation, Demo Enrichment & Formatters
// ---------------------------------------------------------------------------

describe('simulateRoutingRecommendations & helpers', () => {
  it('computes projected fleet cost savings and deduplicates affected agents', () => {
    const agents = [
      makeAgent({ id: 'c1', model: 'anthropic/claude-opus-4', isSubagent: false }),
      makeAgent({
        id: 's1',
        model: 'anthropic/claude-opus-4',
        isSubagent: true,
        parentId: 'c1',
      }),
      makeAgent({
        id: 's2',
        model: 'anthropic/claude-opus-4',
        isSubagent: true,
        parentId: 'c1',
      }),
    ];
    const agentStates = {
      c1: makeState({ inputTokens: 100_000, outputTokens: 20_000, totalTokens: 120_000 }),
      s1: makeState({
        behavior: 'researching',
        inputTokens: 200_000,
        outputTokens: 40_000,
        totalTokens: 240_000,
        taskHistory: [makeTask({ id: 's1t', title: 'Search docs' })],
      }),
      s2: makeState({
        behavior: 'researching',
        inputTokens: 200_000,
        outputTokens: 40_000,
        totalTokens: 240_000,
        taskHistory: [makeTask({ id: 's2t', title: 'Read files' })],
      }),
    };

    const report = buildModelArenaReport({ agents, agentStates });
    expect(report.recommendations.length).toBeGreaterThan(0);

    const none = simulateRoutingRecommendations(report, []);
    expect(none.projectedSavingsUsd).toBe(0);

    const sim = simulateRoutingRecommendations(
      report,
      report.recommendations.map((r) => r.id),
    );
    expect(sim.projectedCostUsd).toBeLessThan(sim.baselineCostUsd);
    expect(sim.projectedCostReductionPct).toBeGreaterThan(0);
    expect(sim.projectedThroughputGainPct).toBeGreaterThan(0);
    expect(sim.affectedAgentCount).toBe(2);
  });

  it('enriches unassigned demo agents without overwriting configured models', () => {
    const raw = [makeAgent({ id: 'd1' }), makeAgent({ id: 'd2' }), makeAgent({ id: 'd3' })];
    const enriched = enrichDemoArenaAgents(raw);
    expect(enriched[0].model).toBeTruthy();
    expect(enriched[0].isSubagent).toBe(false);
    expect(enriched[1].isSubagent).toBe(true);

    const alreadySet = [makeAgent({ id: 'k1', model: 'openai/gpt-4o' })];
    expect(enrichDemoArenaAgents(alreadySet)).toBe(alreadySet);
  });

  it('formats USD costs and durations cleanly across edge values', () => {
    expect(formatArenaCost(0)).toBe('$0.00');
    expect(formatArenaCost(Number.NaN)).toBe('$0.00');
    expect(formatArenaCost(0.0042)).toBe('$0.0042');
    expect(formatArenaCost(0.456)).toBe('$0.456');
    expect(formatArenaCost(18.5)).toBe('$18.50');

    expect(formatArenaDuration(0)).toBe('—');
    expect(formatArenaDuration(14.34)).toBe('14.3s');
    expect(formatArenaDuration(125)).toBe('2m 5s');
  });
});

// ---------------------------------------------------------------------------
// 6. React Component Tests (`ModelEfficiencyArena`)
// ---------------------------------------------------------------------------

describe('ModelEfficiencyArena component', () => {
  function buildComponentFixture() {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'coord-1',
        name: 'Atlas-Lead',
        modelProvider: 'anthropic',
        model: 'claude-opus-4',
        isSubagent: false,
      }),
      makeAgent({
        id: 'sub-lookup',
        name: 'Scout-Sub',
        modelProvider: 'anthropic',
        model: 'claude-opus-4',
        isSubagent: true,
        parentId: 'coord-1',
      }),
      makeAgent({
        id: 'sub-debug',
        name: 'Fixer-Sub',
        modelProvider: 'openai',
        model: 'gpt-4o-mini',
        isSubagent: true,
        parentId: 'coord-1',
      }),
    ];

    const agentStates: Record<string, AgentDashboardState> = {
      'coord-1': makeState({
        behavior: 'thinking',
        inputTokens: 120_000,
        outputTokens: 30_000,
        totalTokens: 150_000,
        taskHistory: [
          makeTask({ id: 'ct1', title: 'Coordinate release', status: 'completed' }),
        ],
      }),
      'sub-lookup': makeState({
        behavior: 'researching',
        toolName: 'search_files',
        inputTokens: 180_000,
        outputTokens: 25_000,
        totalTokens: 205_000,
        taskHistory: [
          makeTask({ id: 'st1', title: 'Search docs', status: 'completed' }),
        ],
      }),
      'sub-debug': makeState({
        behavior: 'debugging',
        inputTokens: 50_000,
        outputTokens: 12_000,
        totalTokens: 62_000,
        taskHistory: [
          makeTask({ id: 'dt1', title: 'Debug crash bug', status: 'failed' }),
          makeTask({ id: 'dt2', title: 'Fix race condition', status: 'failed' }),
        ],
      }),
    };

    return { agents, agentStates };
  }

  it('renders scorecard table, SVG 4-axis comparison bars, and role breakdown panels', () => {
    const { agents, agentStates } = buildComponentFixture();
    render(React.createElement(ModelEfficiencyArena, { agents, agentStates }));

    expect(screen.getByTestId('model-efficiency-arena')).toBeInTheDocument();

    // SVG multi-axis chart has bars for all 4 axes per model
    const svg = screen.getByTestId('arena-multiaxis-svg');
    expect(svg).toBeInTheDocument();
    for (const axis of [
      'throughput',
      'reliability',
      'tokenEfficiency',
      'costEfficiency',
    ]) {
      expect(
        screen.getByTestId(`svg-bar-anthropic/claude-opus-4-${axis}`),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId(`svg-bar-openai/gpt-4o-mini-${axis}`),
      ).toBeInTheDocument();
    }

    // Side-by-side scorecard rows
    const table = screen.getByTestId('model-scorecard-table');
    expect(
      within(table).getByText('anthropic/claude-opus-4'),
    ).toBeInTheDocument();
    expect(within(table).getByText('openai/gpt-4o-mini')).toBeInTheDocument();

    // Role breakdown cards
    expect(screen.getByTestId('role-card-coordinator')).toBeInTheDocument();
    expect(screen.getByTestId('role-card-subagent')).toBeInTheDocument();
  });

  it('filters models by Coordinator vs Worker Subagent role lens and sorts rows', () => {
    const { agents, agentStates } = buildComponentFixture();
    render(React.createElement(ModelEfficiencyArena, { agents, agentStates }));

    // Switch role lens to Coordinators -> gpt-4o-mini (subagent only) disappears
    fireEvent.click(screen.getByRole('button', { name: 'Coordinators' }));
    expect(
      screen.getByTestId('scorecard-row-anthropic/claude-opus-4'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('scorecard-row-openai/gpt-4o-mini'),
    ).not.toBeInTheDocument();

    // Switch back to All Roles and sort by Completion %
    fireEvent.click(screen.getByRole('button', { name: 'All Roles' }));
    fireEvent.change(screen.getByLabelText('Sort models by'), {
      target: { value: 'completionRate' },
    });
    const rows = screen
      .getAllByTestId(/^scorecard-row-/)
      .map((el) => el.getAttribute('data-testid'));
    expect(rows[0]).toBe('scorecard-row-anthropic/claude-opus-4');
  });

  it('supports interactive simulation, evidence inspection, apply callback, and dismiss/restore on routing cards', () => {
    const { agents, agentStates } = buildComponentFixture();
    const onApply = vi.fn();

    render(
      React.createElement(ModelEfficiencyArena, {
        agents,
        agentStates,
        onApplyRecommendation: onApply,
      }),
    );

    // Simulation banner hidden initially
    expect(
      screen.queryByTestId('routing-simulation-banner'),
    ).not.toBeInTheDocument();

    // Click first "Simulate Route" button -> banner appears
    const simulateButtons = screen.getAllByRole('button', {
      name: 'Simulate Route',
    });
    expect(simulateButtons.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(simulateButtons[0]);

    expect(
      screen.getByTestId('routing-simulation-banner'),
    ).toBeInTheDocument();

    // Inspect Evidence reveals affected agent names
    const inspectButtons = screen.getAllByRole('button', {
      name: 'Inspect Evidence',
    });
    fireEvent.click(inspectButtons[0]);
    expect(screen.getByText(/Affected sessions/)).toBeInTheDocument();

    // Apply route triggers callback
    const applyBtn = screen.getByRole('button', {
      name: /Route subagents → anthropic\/claude-3-5-haiku/i,
    });
    fireEvent.click(applyBtn);
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0].recommendedModelKey).toBe(
      'anthropic/claude-3-5-haiku',
    );
    expect(screen.getByRole('button', { name: 'Applied ✓' })).toBeDisabled();

    // Dismiss a card and restore it
    const initialCards = screen.getAllByTestId(/^routing-card-/).length;
    const dismissButtons = screen.getAllByRole('button', {
      name: /Dismiss recommendation/i,
    });
    fireEvent.click(dismissButtons[0]);
    expect(screen.getAllByTestId(/^routing-card-/).length).toBe(
      initialCards - 1,
    );

    fireEvent.click(screen.getByRole('button', { name: /Restore dismissed/i }));
    expect(screen.getAllByTestId(/^routing-card-/).length).toBe(initialCards);
  });

  it('renders empty state cleanly and enriches unassigned demo agents when demoMode is enabled', () => {
    const { rerender } = render(
      React.createElement(ModelEfficiencyArena, {
        agents: [],
        agentStates: {},
      }),
    );
    expect(screen.getByTestId('arena-empty-state')).toBeInTheDocument();

    const demoAgents = [
      makeAgent({ id: 'd1', name: 'Atlas' }),
      makeAgent({ id: 'd2', name: 'Nova' }),
    ];
    rerender(
      React.createElement(ModelEfficiencyArena, {
        agents: demoAgents,
        agentStates: {
          d1: makeState({ behavior: 'working' }),
          d2: makeState({ behavior: 'researching' }),
        },
        demoMode: true,
      }),
    );

    expect(screen.getByText('DEMO FLEET TELEMETRY')).toBeInTheDocument();
    expect(
      screen.getByTestId('scorecard-row-anthropic/claude-opus-4'),
    ).toBeInTheDocument();
  });

  it('deduplicates currentTask already present in taskHistory and handles zero-completion cost metrics safely', () => {
    const sharedTask = makeTask({
      id: 'dup-task-1',
      status: 'failed',
      startedAt: 10_000,
      completedAt: 20_000,
    });
    const report = buildModelArenaReport({
      agents: [makeAgent({ id: 'z1', model: 'anthropic/claude-opus-4' })],
      agentStates: {
        z1: makeState({
          behavior: 'panicking',
          currentTask: sharedTask,
          taskHistory: [sharedTask],
          inputTokens: 50_000,
          outputTokens: 10_000,
          totalTokens: 60_000,
        }),
      },
    });

    const card = report.models[0];
    expect(card.completedTasks).toBe(0);
    expect(card.failedTasks).toBe(1);
    expect(card.completionRatePct).toBe(0);
    expect(card.failureRatePct).toBe(100);
    expect(card.estimatedCostPerCompletedTaskUsd).toBe(0);
    expect(card.totalEstimatedCostUsd).toBeGreaterThan(0);
  });

  it('supports single-axis SVG focus, row selection spotlight, and priority filtering', () => {
    const { agents, agentStates } = buildComponentFixture();
    render(React.createElement(ModelEfficiencyArena, { agents, agentStates }));

    // Focus SVG chart on Reliability axis only
    fireEvent.click(screen.getByRole('button', { name: 'Reliability' }));
    expect(
      screen.getByTestId('svg-bar-anthropic/claude-opus-4-reliability'),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId('svg-bar-anthropic/claude-opus-4-throughput'),
    ).not.toBeInTheDocument();

    // Select a model row and verify Clear selection button appears & resets
    fireEvent.click(
      screen.getByTestId('scorecard-row-anthropic/claude-opus-4'),
    );
    const clearBtn = screen.getByRole('button', {
      name: /Clear selection \(anthropic\/claude-opus-4\)/i,
    });
    expect(clearBtn).toBeInTheDocument();
    fireEvent.click(clearBtn);
    expect(
      screen.queryByRole('button', { name: /Clear selection/i }),
    ).not.toBeInTheDocument();

    // Filter routing recommendations to LOW (none are low in this fixture -> optimal banner)
    fireEvent.click(screen.getByRole('button', { name: 'LOW' }));
    expect(screen.getByTestId('advisor-optimal-banner')).toBeInTheDocument();
  });
});
