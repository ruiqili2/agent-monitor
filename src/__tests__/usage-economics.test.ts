import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  resolveModelPricing,
  calculatePromptCacheEconomics,
  classifyContextHealthTier,
  evaluateContextHealth,
  buildSubtreeCostAttribution,
  buildAgentTelemetryFromDashboard,
  summarizeFleetUsage,
  analyzeDashboardUsage,
  formatUsageReportCsv,
  formatUsageReportJson,
  formatCompactTokens,
  formatUsd,
  type AgentTelemetryInput,
} from '@/lib/usage-economics';
import { UsageEconomicsDashboard } from '@/components/usage/UsageEconomicsDashboard';
import { ContextWindowRadar } from '@/components/usage/ContextWindowRadar';
import { SubtreeCostLedger } from '@/components/usage/SubtreeCostLedger';

// ---------------------------------------------------------------------------
// 1. Model Pricing & Context Registry Tests
// ---------------------------------------------------------------------------

describe('resolveModelPricing', () => {
  it('matches Anthropic Claude Opus, Sonnet, and Haiku variants with accurate pricing and 200K context', () => {
    const opus = resolveModelPricing('anthropic/claude-opus-4-20250514');
    expect(opus.id).toBe('claude-opus-4');
    expect(opus.provider).toBe('anthropic');
    expect(opus.inputPer1M).toBe(15);
    expect(opus.outputPer1M).toBe(75);
    expect(opus.cacheReadPer1M).toBe(1.5);
    expect(opus.cacheWritePer1M).toBe(18.75);
    expect(opus.defaultMaxContextTokens).toBe(200_000);

    const sonnet = resolveModelPricing('claude-sonnet-4-6');
    expect(sonnet.id).toBe('claude-sonnet-4');
    expect(sonnet.inputPer1M).toBe(3);
    expect(sonnet.outputPer1M).toBe(15);

    const haiku = resolveModelPricing('claude-3-5-haiku-latest');
    expect(haiku.id).toBe('claude-haiku');
    expect(haiku.inputPer1M).toBe(0.8);
  });

  it('matches OpenAI GPT-5, Codex, o3, o4-mini, and GPT-4o without false-matching grok-3 to o3', () => {
    const gpt5 = resolveModelPricing('openai/gpt-5.2');
    expect(gpt5.id).toBe('gpt-5');
    expect(gpt5.defaultMaxContextTokens).toBe(400_000);

    const codex = resolveModelPricing('gpt-5.3-codex');
    expect(codex.id).toBe('codex');
    expect(codex.provider).toBe('openai');

    const o3 = resolveModelPricing('openai/o3-2025-04-16');
    expect(o3.id).toBe('o3');

    const o4Mini = resolveModelPricing('o4-mini');
    expect(o4Mini.id).toBe('o4-mini');

    const gpt4o = resolveModelPricing('gpt-4o-2024-11-20');
    expect(gpt4o.id).toBe('gpt-4o');

    const grok3 = resolveModelPricing('xai/grok-3');
    expect(grok3.id).toBe('grok');
    expect(grok3.provider).toBe('xai');
  });

  it('matches Google Gemini, DeepSeek, Qwen, Zhipu, MiniMax, and Moonshot models', () => {
    expect(resolveModelPricing('gemini-2.5-pro-preview').id).toBe('gemini-2.5-pro');
    expect(resolveModelPricing('gemini-2.5-pro-preview').defaultMaxContextTokens).toBe(1_048_576);
    expect(resolveModelPricing('gemini-2.0-flash').id).toBe('gemini-flash');

    expect(resolveModelPricing('deepseek/deepseek-r1').id).toBe('deepseek-r1');
    expect(resolveModelPricing('deepseek-v3').id).toBe('deepseek-v3');

    expect(resolveModelPricing('qwen-max-latest').id).toBe('qwen-max');
    expect(resolveModelPricing('qwen-plus').id).toBe('qwen-plus');
    expect(resolveModelPricing('bailian/qwen3-coder').id).toBe('qwen3');

    expect(resolveModelPricing('zhipu/glm-5').id).toBe('glm-5');
    expect(resolveModelPricing('glm-4-plus').id).toBe('glm-4');
    expect(resolveModelPricing('minimax-m2.5').id).toBe('minimax-m2.5');
    expect(resolveModelPricing('moonshot/kimi-k2.5').id).toBe('kimi-k2.5');
  });

  it('treats Ollama, LM Studio, vLLM, Llama, and local providers as zero-cost ($0)', () => {
    const cases: Array<[string, string | undefined]> = [
      ['ollama/qwen3:32b', undefined],
      ['lmstudio/deepseek-r1-distill', undefined],
      ['vllm/mistral-large', undefined],
      ['llama-3.3-70b-instruct', undefined],
      ['local', undefined],
      ['qwen2.5-coder:14b', 'ollama'],
    ];

    for (const [model, provider] of cases) {
      const resolved = resolveModelPricing(model, provider);
      expect(resolved.isLocalZeroCost).toBe(true);
      expect(resolved.provider).toBe('local');
      expect(resolved.inputPer1M).toBe(0);
      expect(resolved.outputPer1M).toBe(0);
      expect(resolved.cacheReadPer1M).toBe(0);
      expect(resolved.cacheWritePer1M).toBe(0);
    }
  });

  it('supports user-customizable rate and context overrides on built-in and custom models', () => {
    const overriddenSonnet = resolveModelPricing('anthropic/claude-sonnet-4-5', undefined, {
      'claude-sonnet-4': { inputPer1M: 2.25, defaultMaxContextTokens: 500_000 },
    });
    expect(overriddenSonnet.inputPer1M).toBe(2.25);
    expect(overriddenSonnet.outputPer1M).toBe(15);
    expect(overriddenSonnet.defaultMaxContextTokens).toBe(500_000);

    const customInternal = resolveModelPricing('corp/nebula-70b', undefined, {
      'corp/nebula-70b': {
        displayName: 'Nebula 70B Internal',
        inputPer1M: 0.9,
        outputPer1M: 2.7,
        defaultMaxContextTokens: 64_000,
      },
    });
    expect(customInternal.displayName).toBe('Nebula 70B Internal');
    expect(customInternal.inputPer1M).toBe(0.9);
    expect(customInternal.outputPer1M).toBe(2.7);
    expect(customInternal.defaultMaxContextTokens).toBe(64_000);
  });

  it('falls back safely when model is unknown or empty', () => {
    const unknown = resolveModelPricing('mystery-x99');
    expect(unknown.id).toBe('unknown');
    expect(unknown.displayName).toBe('mystery-x99');
    expect(unknown.isLocalZeroCost).toBe(false);

    const blank = resolveModelPricing('');
    expect(blank.id).toBe('unknown');
    expect(blank.displayName).toBe('Unknown Model');
  });
});

// ---------------------------------------------------------------------------
// 2. Prompt Cache Economics Tests
// ---------------------------------------------------------------------------

describe('calculatePromptCacheEconomics', () => {
  it('computes exact cache hit ratio, actual cost, counterfactual cost, and net savings for reported cache usage', () => {
    // Claude Sonnet 4: in=$3/1M, out=$15/1M, cacheRead=$0.30/1M, cacheWrite=$3.75/1M
    const econ = calculatePromptCacheEconomics({
      model: 'claude-sonnet-4',
      inputTokens: 100_000, // uncached fresh input
      cacheReadTokens: 800_000, // cached reads
      cacheWriteTokens: 100_000, // cache writes
      outputTokens: 50_000,
    });

    expect(econ.cacheDataSource).toBe('reported');
    expect(econ.totalPromptTokens).toBe(1_000_000);
    expect(econ.cacheHitRatioPct).toBeCloseTo(80.0, 4);

    // Actual: 0.1*3 + 0.8*0.3 + 0.1*3.75 + 0.05*15 = 0.30 + 0.24 + 0.375 + 0.75 = $1.665
    expect(econ.actualCostUsd).toBeCloseTo(1.665, 5);
    // Uncached counterfactual: 1.0*3 + 0.05*15 = 3.00 + 0.75 = $3.75
    expect(econ.uncachedCounterfactualCostUsd).toBeCloseTo(3.75, 5);
    // Net savings: 3.75 - 1.665 = $2.085 (55.6%)
    expect(econ.netCacheSavingsUsd).toBeCloseTo(2.085, 5);
    expect(econ.netCacheSavingsPct).toBeCloseTo((2.085 / 3.75) * 100, 3);
  });

  it('supports inputIncludesCache=true without double-billing cached prompt tokens', () => {
    // GPT-5: in=$1.25/1M, out=$10/1M, cacheRead=$0.125/1M
    const econ = calculatePromptCacheEconomics({
      model: 'gpt-5',
      inputTokens: 1_000_000, // total prompt_tokens including 600K cached
      cacheReadTokens: 600_000,
      inputIncludesCache: true,
      outputTokens: 100_000,
    });

    expect(econ.uncachedInputTokens).toBe(400_000);
    expect(econ.totalPromptTokens).toBe(1_000_000);
    expect(econ.cacheHitRatioPct).toBeCloseTo(60, 4);
    // Actual: 0.4*1.25 + 0.6*0.125 + 0.1*10 = 0.50 + 0.075 + 1.0 = $1.575
    expect(econ.actualCostUsd).toBeCloseTo(1.575, 5);
    // Uncached: 1.0*1.25 + 0.1*10 = $2.25
    expect(econ.uncachedCounterfactualCostUsd).toBeCloseTo(2.25, 5);
  });

  it('captures negative net cache savings on cold cache-write turns when write premium exceeds base input rate', () => {
    const coldTurn = calculatePromptCacheEconomics({
      model: 'claude-opus-4',
      inputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 200_000, // $18.75/1M vs $15.00/1M uncached
      outputTokens: 10_000,
    });

    expect(coldTurn.netCacheSavingsUsd).toBeLessThan(0);
    expect(coldTurn.netCacheSavingsUsd).toBeCloseTo(-0.75, 4);
  });

  it('reports "unreported" by default when gateway omits cache fields and estimates advisory potential savings', () => {
    const unreported = calculatePromptCacheEconomics({
      model: 'claude-sonnet-4',
      inputTokens: 200_000,
      outputTokens: 20_000,
    });

    expect(unreported.cacheDataSource).toBe('unreported');
    expect(unreported.cacheReadTokens).toBe(0);
    expect(unreported.netCacheSavingsUsd).toBe(0);
    expect(unreported.potentialCacheSavingsUsd).toBeGreaterThan(0.2);
  });

  it('estimates prefix cache hits when cacheEstimationMode="heuristic" is selected', () => {
    const estimated = calculatePromptCacheEconomics({
      model: 'claude-sonnet-4',
      inputTokens: 200_000,
      outputTokens: 20_000,
      cacheEstimationMode: 'heuristic',
    });

    expect(estimated.cacheDataSource).toBe('estimated');
    expect(estimated.cacheReadTokens).toBeGreaterThan(50_000);
    expect(estimated.totalPromptTokens).toBe(200_000);
    expect(estimated.netCacheSavingsUsd).toBeGreaterThan(0);
    expect(estimated.actualCostUsd).toBeLessThan(estimated.uncachedCounterfactualCostUsd);
  });

  it('computes $0 cost and $0 savings for local zero-cost models regardless of token volume', () => {
    const localEcon = calculatePromptCacheEconomics({
      model: 'ollama/llama3.3:70b',
      inputTokens: 500_000,
      cacheReadTokens: 300_000,
      outputTokens: 100_000,
    });

    expect(localEcon.actualCostUsd).toBe(0);
    expect(localEcon.uncachedCounterfactualCostUsd).toBe(0);
    expect(localEcon.netCacheSavingsUsd).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Hierarchical Subtree Cost & Token Attribution Tests
// ---------------------------------------------------------------------------

describe('buildSubtreeCostAttribution', () => {
  it('rolls up multi-level coordinator -> subagent -> sub-subagent tokens and costs accurately', () => {
    const fleet: AgentTelemetryInput[] = [
      {
        id: 'coord-1',
        name: 'Lead Coordinator',
        model: 'claude-opus-4', // in=$15/1M, out=$75/1M
        inputTokens: 100_000,
        outputTokens: 20_000, // self cost = 1.5 + 1.5 = $3.00, self tokens = 120K
        isSubagent: false,
      },
      {
        id: 'sub-1',
        name: 'Research Subagent',
        model: 'claude-sonnet-4', // in=$3/1M, out=$15/1M
        parentId: 'coord-1',
        isSubagent: true,
        inputTokens: 200_000,
        outputTokens: 40_000, // self cost = 0.6 + 0.6 = $1.20, self tokens = 240K
      },
      {
        id: 'sub-1-leaf',
        name: 'Scraper Worker',
        model: 'claude-haiku', // in=$0.8/1M, out=$4/1M
        parentId: 'sub-1',
        isSubagent: true,
        inputTokens: 500_000,
        outputTokens: 50_000, // self cost = 0.4 + 0.2 = $0.60, self tokens = 550K
      },
      {
        id: 'coord-2',
        name: 'Local QA Coordinator',
        model: 'ollama/qwen3:32b', // $0
        inputTokens: 80_000,
        outputTokens: 10_000, // self tokens = 90K
        isSubagent: false,
      },
    ];

    const result = buildSubtreeCostAttribution(fleet);

    expect(result.roots).toHaveLength(2);
    expect(result.fleetTotalTokens).toBe(1_000_000);
    expect(result.fleetTotalCostUsd).toBeCloseTo(4.8, 5);

    const lead = result.nodesById['coord-1'];
    expect(lead.selfTokens).toBe(120_000);
    expect(lead.delegatedSubagentTokens).toBe(790_000);
    expect(lead.subtreeTotalTokens).toBe(910_000);
    expect(lead.selfCostUsd).toBeCloseTo(3.0, 5);
    expect(lead.delegatedCostUsd).toBeCloseTo(1.8, 5);
    expect(lead.subtreeTotalCostUsd).toBeCloseTo(4.8, 5);
    expect(lead.descendantCount).toBe(2);
    expect(lead.costSharePct).toBeCloseTo(100, 3);

    const mid = result.nodesById['sub-1'];
    expect(mid.depth).toBe(1);
    expect(mid.selfCostUsd).toBeCloseTo(1.2, 5);
    expect(mid.delegatedCostUsd).toBeCloseTo(0.6, 5);
    expect(mid.subtreeTotalCostUsd).toBeCloseTo(1.8, 5);

    const leaf = result.nodesById['sub-1-leaf'];
    expect(leaf.depth).toBe(2);
    expect(leaf.rootId).toBe('coord-1');
    expect(leaf.descendantCount).toBe(0);

    expect(result.delegatedSubagentCostUsd).toBeCloseTo(1.8, 5);
    expect(result.delegatedCostSharePct).toBeCloseTo((1.8 / 4.8) * 100, 3);
  });

  it('resolves parent hierarchy via parentSessionKey, subagentIds, and rootId fallbacks', () => {
    const fleet: AgentTelemetryInput[] = [
      {
        id: 'main-a',
        name: 'Main A',
        sessionKey: 'agent:main',
        subagentIds: ['child-via-array'],
        model: 'gpt-5',
        inputTokens: 10_000,
        outputTokens: 2_000,
      },
      {
        id: 'child-via-array',
        name: 'Child A1',
        isSubagent: true,
        model: 'gpt-5-mini',
        inputTokens: 20_000,
        outputTokens: 4_000,
      },
      {
        id: 'child-via-key',
        name: 'Child A2',
        isSubagent: true,
        parentSessionKey: 'agent:main',
        model: 'gpt-5-mini',
        inputTokens: 30_000,
        outputTokens: 5_000,
      },
    ];

    const res = buildSubtreeCostAttribution(fleet);
    expect(res.roots).toHaveLength(1);
    expect(res.roots[0].agentId).toBe('main-a');
    expect(res.roots[0].descendantCount).toBe(2);
    expect(res.roots[0].subtreeTotalTokens).toBe(71_000);
  });

  it('breaks cyclic parent pointers without infinite recursion', () => {
    const cyclicFleet: AgentTelemetryInput[] = [
      { id: 'a', name: 'Agent A', parentId: 'b', model: 'gpt-4o', inputTokens: 5_000, outputTokens: 1_000 },
      { id: 'b', name: 'Agent B', parentId: 'a', model: 'gpt-4o', inputTokens: 5_000, outputTokens: 1_000 },
    ];

    const res = buildSubtreeCostAttribution(cyclicFleet);
    expect(res.flatNodes).toHaveLength(2);
    expect(res.fleetTotalTokens).toBe(12_000);
  });

  it('handles 100% local zero-cost swarms with $0 spend, 0% costSharePct, and 100% tokenSharePct', () => {
    const localSwarm: AgentTelemetryInput[] = [
      { id: 'loc-root', name: 'Local Boss', model: 'ollama/qwen3:32b', inputTokens: 40_000, outputTokens: 10_000 },
      { id: 'loc-sub', name: 'Local Sub', parentId: 'loc-root', isSubagent: true, model: 'vllm/llama-3.3', inputTokens: 40_000, outputTokens: 10_000 },
    ];

    const summary = summarizeFleetUsage(localSwarm, { softBudgetUsd: 5 });
    expect(summary.totalActualCostUsd).toBe(0);
    expect(summary.subtree.roots[0].costSharePct).toBe(0);
    expect(summary.subtree.roots[0].tokenSharePct).toBeCloseTo(100, 3);
    expect(summary.burnRate.budget.hoursUntilBudgetExhausted).toBeNull();
  });

  it('attributes 75%/25% input/output split when legacy gateway session only supplies totalTokens', () => {
    const legacy: AgentTelemetryInput[] = [
      { id: 'leg-1', name: 'Legacy Agent', model: 'gpt-5', totalTokens: 40_000 },
    ];
    const res = buildSubtreeCostAttribution(legacy);
    expect(res.roots[0].selfInputTokens).toBe(30_000);
    expect(res.roots[0].selfOutputTokens).toBe(10_000);
    expect(res.roots[0].selfCostUsd).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Context Window Saturation & Compaction Forecast Tests
// ---------------------------------------------------------------------------

describe('ContextWindowRadar & evaluateContextHealth', () => {
  it('classifies context fill ratios strictly across healthy, elevated, compaction_imminent, and critical_overflow', () => {
    expect(classifyContextHealthTier(0.0)).toBe('healthy');
    expect(classifyContextHealthTier(0.599)).toBe('healthy');
    expect(classifyContextHealthTier(0.6)).toBe('elevated');
    expect(classifyContextHealthTier(0.799)).toBe('elevated');
    expect(classifyContextHealthTier(0.8)).toBe('compaction_imminent');
    expect(classifyContextHealthTier(0.92)).toBe('compaction_imminent');
    expect(classifyContextHealthTier(0.921)).toBe('critical_overflow');
    expect(classifyContextHealthTier(1.0)).toBe('critical_overflow');
  });

  it('calculates token growth per turn and estimated turns remaining before auto-compaction', () => {
    const health = evaluateContextHealth({
      agentId: 'a1',
      agentName: 'Coder',
      model: 'claude-sonnet-4', // 200k max, 0.92 compaction trigger = 184k
      contextTokens: 164_000, // 82% -> compaction_imminent
      turnCount: 16, // ~10,250 tok/turn; remaining to 184k = 20,000 -> floor(20000/10250) = 1 turn
    });

    expect(health.status).toBe('compaction_imminent');
    expect(health.compactRecommended).toBe(true);
    expect(health.compactionTriggerTokens).toBe(184_000);
    expect(health.tokensUntilCompaction).toBe(20_000);
    expect(health.tokenGrowthPerTurn).toBe(10_250);
    expect(health.estimatedTurnsRemaining).toBe(1);

    const overflow = evaluateContextHealth({
      agentId: 'a2',
      agentName: 'Overflowed',
      model: 'gpt-4o', // 128k max
      contextTokens: 124_000, // 96.875% -> critical_overflow (>92% trigger)
      turnCount: 20,
    });
    expect(overflow.status).toBe('critical_overflow');
    expect(overflow.estimatedTurnsRemaining).toBe(0);
    expect(overflow.recommendation).toBe('compact_or_reset_now');
  });

  it('normalizes OpenClaw mirrored contextTokens===maxContextTokens on fresh sessions without hiding genuine full windows', () => {
    const agents: AgentConfig[] = [
      { id: 'fresh-oc', name: 'Fresh OpenClaw', emoji: '⚡', color: '#4FC3F7', avatar: 'glasses', model: 'claude-sonnet-4' },
      { id: 'truly-full', name: 'Truly Saturated', emoji: '🔥', color: '#EF5350', avatar: 'robot', model: 'claude-sonnet-4' },
    ];
    const states: Record<string, AgentDashboardState> = {
      'fresh-oc': {
        behavior: 'working',
        officeState: 'working',
        currentTask: null,
        taskHistory: [],
        tokenUsage: [],
        inputTokens: 10_000,
        outputTokens: 2_000,
        totalTokens: 12_000,
        contextTokens: 200_000,
        maxContextTokens: 200_000, // Mirrored window limit from useAgents.ts
        totalTasks: 1,
        lastActivity: Date.now(),
        sessionLog: [],
        uptime: 60_000,
      },
      'truly-full': {
        behavior: 'overloaded',
        officeState: 'waiting',
        currentTask: null,
        taskHistory: [],
        tokenUsage: [],
        inputTokens: 180_000,
        outputTokens: 20_000,
        totalTokens: 200_000,
        contextTokens: 200_000,
        maxContextTokens: 200_000,
        totalTasks: 12,
        lastActivity: Date.now(),
        sessionLog: [],
        uptime: 600_000,
      },
    };

    const telemetry = buildAgentTelemetryFromDashboard(agents, states);
    expect(telemetry[0].contextTokens).toBe(12_000);
    expect(telemetry[0].maxContextTokens).toBe(200_000);
    expect(telemetry[1].contextTokens).toBe(200_000);
    expect(telemetry[1].maxContextTokens).toBe(200_000);
  });

  it('estimates token growth per turn from tokenUsage snapshots when turnCount is omitted', () => {
    const health = evaluateContextHealth({
      agentId: 'hist-agent',
      agentName: 'Snapshot Agent',
      model: 'gpt-5', // 400K max, trigger at 368K
      contextTokens: 200_000,
      tokenUsage: [
        { timestamp: 1_000, input: 15_000, output: 5_000, total: 20_000 },
        { timestamp: 2_000, input: 15_000, output: 5_000, total: 20_000 },
      ],
    });
    expect(health.tokenGrowthPerTurn).toBe(20_000);
    expect(health.estimatedTurnsRemaining).toBe(8); // floor((368000 - 200000) / 20000)
  });
});

// ---------------------------------------------------------------------------
// 5. Burn Rate, Waste Diagnostics & CSV/JSON Exporters Tests
// ---------------------------------------------------------------------------

describe('summarizeFleetUsage & Exporters', () => {
  const now = 1_766_000_000_000;

  const sampleFleet: AgentTelemetryInput[] = [
    {
      id: 'root-1',
      name: 'Coordinator, "Alpha"',
      model: 'claude-sonnet-4',
      inputTokens: 120_000,
      outputTokens: 30_000,
      cacheReadTokens: 80_000,
      contextTokens: 90_000,
      maxContextTokens: 200_000,
      completedTasks: 5,
      failedTasks: 0,
      tokenUsage: [
        { timestamp: now - 600_000, input: 60_000, output: 15_000, total: 75_000 },
        { timestamp: now - 120_000, input: 60_000, output: 15_000, total: 75_000 },
      ],
    },
    {
      id: 'sub-opus',
      name: 'Expensive Worker',
      parentId: 'root-1',
      isSubagent: true,
      model: 'claude-opus-4',
      inputTokens: 100_000,
      outputTokens: 20_000,
      contextTokens: 190_000,
      maxContextTokens: 200_000, // 95% -> critical_overflow
      completedTasks: 2,
      failedTasks: 0,
      tokenUsage: [
        { timestamp: now - 300_000, input: 100_000, output: 20_000, total: 120_000 },
      ],
    },
  ];

  it('calculates rolling burn rate, task efficiency, waste diagnostics, and soft budget alerts', () => {
    const summary = summarizeFleetUsage(sampleFleet, {
      now,
      rollingWindowMinutes: 15,
      softBudgetUsd: 3.0,
    });

    expect(summary.totalTokens).toBe(350_000); // 200K + 30K + 100K + 20K
    expect(summary.burnRate.tokensPerMinute).toBeCloseTo(270_000 / 15, 2);
    expect(summary.burnRate.usdPerHour).toBeGreaterThan(0);
    expect(summary.burnRate.tokensPerCompletedTask).toBe(50_000); // 350K / 7 completed tasks
    expect(summary.burnRate.budget.alertLevel).toBe('exceeded');
    expect(summary.burnRate.budget.hoursUntilBudgetExhausted).toBe(0);

    const codes = summary.burnRate.wasteDiagnostics.map((w) => w.code);
    expect(codes).toContain('frontier_subagent_fanout');
    expect(codes).toContain('context_compaction_risk');
  });

  it('exports valid JSON and properly escaped RFC 4180 CSV reports', () => {
    const summary = summarizeFleetUsage(sampleFleet, { now, softBudgetUsd: 10 });

    const jsonText = formatUsageReportJson(summary);
    const parsed = JSON.parse(jsonText);
    expect(parsed.schemaVersion).toBe('1.0');
    expect(parsed.fleetOverview.agentCount).toBe(2);
    expect(parsed.agents).toHaveLength(2);

    const csvText = formatUsageReportCsv(summary);
    const lines = csvText.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('agentId,agentName,role,parentId,rootId,depth');
    // Verify comma and double quotes in `Coordinator, "Alpha"` are RFC 4180 escaped
    expect(lines[1]).toContain('"Coordinator, ""Alpha"""');
  });

  it('formats compact token counts and USD values cleanly', () => {
    expect(formatCompactTokens(850)).toBe('850');
    expect(formatCompactTokens(14_500)).toBe('14.5K');
    expect(formatCompactTokens(2_450_000)).toBe('2.45M');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(0.0042)).toBe('$0.0042');
    expect(formatUsd(12.345)).toBe('$12.35');
  });

  it('flags high_prompt_amplification and failed_task_burn diagnostics via activityFeed correlation', () => {
    const summary = summarizeFleetUsage(
      [
        {
          id: 'amp-1',
          name: 'Chatty Loop',
          model: 'claude-sonnet-4',
          inputTokens: 120_000,
          outputTokens: 1_000, // Out/In < 0.01 with 0% cache hit
        },
      ],
      {
        now,
        activityFeed: [
          { id: 'e1', agentId: 'amp-1', agentName: 'Chatty Loop', agentEmoji: '🤖', type: 'task_fail', message: 'Failed 1', timestamp: now - 10_000 },
          { id: 'e2', agentId: 'amp-1', agentName: 'Chatty Loop', agentEmoji: '🤖', type: 'task_fail', message: 'Failed 2', timestamp: now - 5_000 },
          { id: 'e3', agentId: 'amp-1', agentName: 'Chatty Loop', agentEmoji: '🤖', type: 'task_complete', message: 'Done 1', timestamp: now - 1_000 },
        ],
      },
    );

    const codes = summary.burnRate.wasteDiagnostics.map((d) => d.code);
    expect(codes).toContain('high_prompt_amplification');
    expect(codes).toContain('failed_task_burn');
    expect(summary.burnRate.failedTasks).toBe(2);
    expect(summary.burnRate.completedTasks).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 6. React 19 UI Component Rendering & Interaction Tests
// ---------------------------------------------------------------------------

describe('Usage Telemetry React Components', () => {
  const demoAgents: AgentConfig[] = [
    {
      id: 'coord-main',
      name: 'Atlas Coordinator',
      emoji: '⚡',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'anthropic/claude-sonnet-4',
      isSubagent: false,
      subagentIds: ['sub-worker', 'sub-local'],
    },
    {
      id: 'sub-worker',
      name: 'Nova Researcher',
      emoji: '🔬',
      color: '#AB47BC',
      avatar: 'hoodie',
      model: 'openai/gpt-5',
      isSubagent: true,
      parentId: 'coord-main',
      rootId: 'coord-main',
      depth: 1,
    },
    {
      id: 'sub-local',
      name: 'Ollama Runner',
      emoji: '🦙',
      color: '#66BB6A',
      avatar: 'robot',
      model: 'ollama/qwen3:14b',
      isSubagent: true,
      parentId: 'coord-main',
      rootId: 'coord-main',
      depth: 1,
    },
  ];

  const now = Date.now();
  const demoStates: Record<string, AgentDashboardState> = {
    'coord-main': {
      behavior: 'working',
      officeState: 'working',
      currentTask: null,
      taskHistory: [
        { id: 't1', title: 'Plan architecture', status: 'completed', startedAt: now - 60_000, completedAt: now - 10_000 },
      ],
      tokenUsage: [{ timestamp: now - 60_000, input: 100_000, output: 25_000, total: 125_000 }],
      inputTokens: 100_000,
      outputTokens: 25_000,
      totalTokens: 125_000,
      contextTokens: 172_000, // 86% of 200K -> compaction_imminent
      maxContextTokens: 200_000,
      totalTasks: 1,
      lastActivity: now,
      sessionLog: [],
      uptime: 300_000,
    },
    'sub-worker': {
      behavior: 'researching',
      officeState: 'researching',
      currentTask: null,
      taskHistory: [],
      tokenUsage: [{ timestamp: now - 30_000, input: 200_000, output: 40_000, total: 240_000 }],
      inputTokens: 200_000,
      outputTokens: 40_000,
      totalTokens: 240_000,
      contextTokens: 100_000, // 25% of 400K -> healthy
      maxContextTokens: 400_000,
      totalTasks: 1,
      lastActivity: now,
      sessionLog: [],
      uptime: 180_000,
    },
    'sub-local': {
      behavior: 'working',
      officeState: 'working',
      currentTask: null,
      taskHistory: [],
      tokenUsage: [],
      inputTokens: 50_000,
      outputTokens: 10_000,
      totalTokens: 60_000,
      contextTokens: 120_000, // 93.75% of 128K -> critical_overflow
      maxContextTokens: 128_000,
      totalTasks: 2,
      lastActivity: now,
      sessionLog: [],
      uptime: 120_000,
    },
  };

  it('renders UsageEconomicsDashboard KPIs, budget slider, heuristic toggle, and CSV/JSON exports', () => {
    const onExport = vi.fn();
    const onBudgetChange = vi.fn();

    render(
      React.createElement(UsageEconomicsDashboard, {
        agents: demoAgents,
        agentStates: demoStates,
        initialBudgetUsd: 10,
        onExport,
        onBudgetChange,
      }),
    );

    expect(screen.getByTestId('kpi-total-tokens')).toHaveTextContent('425.0K');
    expect(screen.getByTestId('budget-alert-badge')).toHaveTextContent('WITHIN BUDGET');

    // Lower soft budget to $1 via range slider -> $1.325 total spend exceeds $1 budget!
    const slider = screen.getByLabelText('Soft budget threshold in USD');
    fireEvent.change(slider, { target: { value: '1' } });
    expect(onBudgetChange).toHaveBeenCalledWith(1);
    expect(screen.getByTestId('budget-alert-badge')).toHaveTextContent('BUDGET EXCEEDED');

    // Toggle Heuristic Cache mode ON
    expect(screen.getByTestId('kpi-cache-savings')).toHaveTextContent('Unreported');
    fireEvent.click(screen.getByRole('button', { name: /Cache Mode: Strict/i }));
    expect(screen.getByTestId('kpi-cache-savings')).not.toHaveTextContent('Unreported');

    // Trigger CSV and JSON exports
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
    expect(onExport).toHaveBeenCalledWith('csv', expect.stringContaining('Atlas Coordinator'));

    fireEvent.click(screen.getByRole('button', { name: /Export JSON/i }));
    expect(onExport).toHaveBeenCalledWith('json', expect.stringContaining('"schemaVersion": "1.0"'));
  });

  it('renders ContextWindowRadar meters, compaction badges, risk filter, and reset callback', () => {
    const onCompactAgent = vi.fn();

    render(
      React.createElement(ContextWindowRadar, {
        agents: demoAgents,
        agentStates: demoStates,
        onCompactAgent,
      }),
    );

    const meters = screen.getAllByRole('meter');
    expect(meters).toHaveLength(3);

    // Both sub-local (93.8%) and coord-main (86.0%) should show "Compact / Reset recommended"
    expect(screen.getByTestId('compact-recommended-sub-local')).toBeInTheDocument();
    expect(screen.getByTestId('compact-recommended-coord-main')).toBeInTheDocument();

    // Filter to >=80% at-risk agents only (hides healthy sub-worker)
    fireEvent.click(screen.getByRole('button', { name: /≥80% \(2\)/i }));
    expect(screen.getAllByRole('meter')).toHaveLength(2);

    // Click Reset Session on first endangered agent
    const resetButtons = screen.getAllByRole('button', { name: /Reset Session/i });
    fireEvent.click(resetButtons[0]);
    expect(onCompactAgent).toHaveBeenCalledWith('sub-local');
  });

  it('renders SubtreeCostLedger hierarchy, LOCAL $0 badge, and interactive tree collapse/expand', () => {
    render(
      React.createElement(SubtreeCostLedger, {
        agents: demoAgents,
        agentStates: demoStates,
      }),
    );

    // Root and both subagents visible initially
    expect(screen.getByTestId('ledger-row-coord-main')).toBeInTheDocument();
    expect(screen.getByTestId('ledger-row-sub-worker')).toBeInTheDocument();
    expect(screen.getByTestId('ledger-row-sub-local')).toBeInTheDocument();
    expect(screen.getByText('LOCAL $0')).toBeInTheDocument();

    // Collapse root coordinator subagents
    const collapseToggle = screen.getByRole('button', {
      name: /Collapse Atlas Coordinator subagents/i,
    });
    fireEvent.click(collapseToggle);
    expect(screen.queryByTestId('ledger-row-sub-worker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ledger-row-sub-local')).not.toBeInTheDocument();

    // Re-expand root coordinator subagents
    const expandToggle = screen.getByRole('button', {
      name: /Expand Atlas Coordinator subagents/i,
    });
    fireEvent.click(expandToggle);
    expect(screen.getByTestId('ledger-row-sub-worker')).toBeInTheDocument();
  });

  it('supports analyzeDashboardUsage convenience wrapper and embedded dashboard panels', () => {
    const summary = analyzeDashboardUsage(demoAgents, demoStates);
    expect(summary.agentCount).toBe(3);
    expect(summary.localAgentCount).toBe(1);

    render(
      React.createElement(UsageEconomicsDashboard, {
        summary,
        showEmbeddedPanels: true,
      }),
    );

    expect(screen.getByLabelText('Context Window Radar')).toBeInTheDocument();
    expect(screen.getByLabelText('Subtree Cost Ledger')).toBeInTheDocument();
  });

  it('handles empty fleets gracefully across all three components without NaN or errors', () => {
    const emptySummary = summarizeFleetUsage([]);
    expect(emptySummary.totalTokens).toBe(0);
    expect(emptySummary.totalActualCostUsd).toBe(0);
    expect(emptySummary.fleetCacheHitRatioPct).toBe(0);

    render(
      React.createElement(UsageEconomicsDashboard, {
        agents: [],
        agentStates: {},
        showEmbeddedPanels: true,
      }),
    );

    expect(screen.getByTestId('kpi-total-tokens')).toHaveTextContent('0');
    expect(screen.getByText(/No active agent sessions to monitor/i)).toBeInTheDocument();
    expect(screen.getByText(/No agent or subagent sessions recorded yet/i)).toBeInTheDocument();
  });

  it('toggles chart modes in UsageEconomicsDashboard and Expand/Collapse All + sort in SubtreeCostLedger', () => {
    render(
      React.createElement(UsageEconomicsDashboard, {
        agents: demoAgents,
        agentStates: demoStates,
      }),
    );

    // Switch time-series SVG chart from Tokens bars to Cumulative $ polyline
    fireEvent.click(screen.getByRole('button', { name: /Cumul \$/i }));
    expect(screen.getByRole('img', { name: /Token and cost velocity time-series chart/i })).toBeInTheDocument();

    render(
      React.createElement(SubtreeCostLedger, {
        agents: demoAgents,
        agentStates: demoStates,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Collapse All/i }));
    expect(screen.queryByTestId('ledger-row-sub-worker')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Expand All/i }));
    expect(screen.getByTestId('ledger-row-sub-worker')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Self \$$/i }));
    expect(screen.getByTestId('ledger-row-coord-main')).toBeInTheDocument();
  });
});
