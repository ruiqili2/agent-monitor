// ============================================================================
// Multi-Agent Guardrails, Anomaly Detection & 429 Monitor — Test Suite
// ============================================================================

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  DEFAULT_GUARDRAIL_POLICY,
  evaluateGuardrails,
  formatCooldownSeconds,
  getAgentContextUsage,
  isRateLimitText,
  isSubagentConfig,
  loadGuardrailPolicy,
  normalizeGuardrailPolicy,
  parseRetryAfterMs,
  resetGuardrailPolicy,
  resolveAgentProvider,
  saveGuardrailPolicy,
} from '@/lib/guardrails';
import RateLimitHealthStrip from '@/components/alerts/RateLimitHealthStrip';
import GuardrailsAlertCenter from '@/components/alerts/GuardrailsAlertCenter';

const BASE_NOW = 1_766_740_000_000;

function makeAgent(overrides: Partial<AgentConfig> & { id: string; name?: string }): AgentConfig {
  return {
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    emoji: overrides.emoji ?? '🤖',
    color: overrides.color ?? '#4FC3F7',
    avatar: overrides.avatar ?? 'robot',
    model: overrides.model ?? 'claude-sonnet-4',
    modelProvider: overrides.modelProvider ?? 'anthropic',
    ...overrides,
  };
}

function makeState(overrides: Partial<AgentDashboardState> = {}): AgentDashboardState {
  return {
    behavior: 'working',
    officeState: 'working',
    currentTask: {
      id: 'task-1',
      title: 'Implementing feature',
      status: 'active',
      startedAt: BASE_NOW - 15_000,
    },
    taskHistory: [],
    tokenUsage: [],
    inputTokens: 12_000,
    outputTokens: 4_000,
    totalTokens: 16_000,
    usageKnown: true,
    contextTokens: 24_000,
    maxContextTokens: 128_000,
    totalTasks: 1,
    lastActivity: BASE_NOW - 5_000,
    sessionLog: ['[14:30:00] Processing request...'],
    uptime: 60_000,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<ActivityEvent> & { id: string; agentId: string; message: string }): ActivityEvent {
  return {
    id: overrides.id,
    agentId: overrides.agentId,
    agentName: overrides.agentName ?? overrides.agentId,
    agentEmoji: overrides.agentEmoji ?? '🤖',
    type: overrides.type ?? 'error',
    message: overrides.message,
    timestamp: overrides.timestamp ?? BASE_NOW - 10_000,
  };
}

const mockStorage = new Map<string, string>();

function installMockLocalStorage() {
  mockStorage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => mockStorage.get(key) ?? null,
    setItem: (key: string, val: string) => {
      mockStorage.set(key, val);
    },
    removeItem: (key: string) => {
      mockStorage.delete(key);
    },
    clear: () => {
      mockStorage.clear();
    },
  });
}

describe('Guardrails helpers & policy persistence', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('detects HTTP 429, rate-limit, quota, and throttling strings while ignoring normal task titles', () => {
    expect(isRateLimitText('Error: HTTP 429 Too Many Requests')).toBe(true);
    expect(isRateLimitText('Failed: Rate limit exceeded on anthropic')).toBe(true);
    expect(isRateLimitText('API error: insufficient_quota for organization')).toBe(true);
    expect(isRateLimitText('Request throttled — Retry-After: 30s')).toBe(true);
    expect(isRateLimitText('TPM limit reached for model gpt-4o')).toBe(true);

    expect(isRateLimitText('New task: Add rate limiting middleware')).toBe(false);
    expect(isRateLimitText('Completed: Implement rate limit unit tests')).toBe(false);
    expect(isRateLimitText('Tool call: read_file("src/app/page.tsx")')).toBe(false);
  });

  it('parses Retry-After and backoff durations in seconds and milliseconds', () => {
    expect(parseRetryAfterMs('HTTP 429 Too Many Requests (Retry-After: 45s)')).toBe(45_000);
    expect(parseRetryAfterMs('Rate limit hit, try again in 20 seconds')).toBe(20_000);
    expect(parseRetryAfterMs('backoff 12500ms before retrying')).toBe(12_500);
    expect(parseRetryAfterMs('Generic 429 error without timer')).toBeNull();
    expect(formatCooldownSeconds(41_200)).toBe('42s');
    expect(formatCooldownSeconds(125_000)).toBe('2m 5s');
  });

  it('infers normalized provider names from explicit provider, model string, or session log', () => {
    expect(resolveAgentProvider({ modelProvider: 'Anthropic', model: 'claude-3.7' })).toBe('anthropic');
    expect(resolveAgentProvider({ model: 'openrouter/deepseek-r1' })).toBe('openrouter');
    expect(resolveAgentProvider({ model: 'gpt-4.1-mini' })).toBe('openai');
    expect(resolveAgentProvider({ model: 'o3-mini' })).toBe('openai');
    expect(resolveAgentProvider({ model: 'gemini-2.5-pro' })).toBe('google');
    expect(resolveAgentProvider({ model: 'unknown' }, ['Model: anthropic/claude-opus-4'])).toBe('anthropic');
  });

  it('normalizes, saves, loads, and resets guardrail policies safely', () => {
    const normalized = normalizeGuardrailPolicy({
      maxSafeConcurrency: 0,
      contextWarningPercent: 88,
      contextCriticalPercent: 80, // lower than warning — must auto-adjust above warning
      providerConcurrencyLimits: { OpenAI: 6, invalid: -2 },
    });
    expect(normalized.maxSafeConcurrency).toBe(1);
    expect(normalized.contextWarningPercent).toBe(88);
    expect(normalized.contextCriticalPercent).toBe(89);
    expect(normalized.providerConcurrencyLimits).toEqual({ openai: 6 });

    saveGuardrailPolicy({ maxSafeConcurrency: 8, tokenAlertCap: 250_000 });
    const loaded = loadGuardrailPolicy();
    expect(loaded.maxSafeConcurrency).toBe(8);
    expect(loaded.tokenAlertCap).toBe(250_000);

    const reset = resetGuardrailPolicy();
    expect(reset).toEqual(DEFAULT_GUARDRAIL_POLICY);
  });

  it('identifies subagents across explicit flags, parent IDs, depth, and session keys', () => {
    expect(isSubagentConfig(makeAgent({ id: 'a1', isSubagent: true }))).toBe(true);
    expect(isSubagentConfig(makeAgent({ id: 'a2', parentId: 'root-1' }))).toBe(true);
    expect(isSubagentConfig(makeAgent({ id: 'a3', depth: 2 }))).toBe(true);
    expect(isSubagentConfig(makeAgent({ id: 'a4', sessionKey: 'agent:main:subagent:xyz' }))).toBe(true);
    expect(isSubagentConfig(makeAgent({ id: 'a5', isSubagent: false, depth: 0 }))).toBe(false);
  });
});

describe('HTTP 429 / Provider Rate-Limit & Concurrency Engine', () => {
  it('evaluates a healthy swarm at 100/100 with 0× 429 · Clear and accurate fan-out headroom', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'Coordinator' }),
      makeAgent({ id: 'sub-1', name: 'Worker 1', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 'sub-2', name: 'Worker 2', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({ behavior: 'working', taskHistory: [{ id: 't0', title: 'Init', status: 'completed', startedAt: 1 }] }),
      'sub-1': makeState({ behavior: 'working' }),
      'sub-2': makeState({ behavior: 'idle', currentTask: null }),
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    expect(report.swarmHealthScore).toBe(100);
    expect(report.healthStatus).toBe('healthy');
    expect(report.rateLimits.statusLabel).toBe('0× 429 · Clear');
    expect(report.concurrencyGauge.activeAgents).toBe(2);
    expect(report.concurrencyGauge.totalAgents).toBe(3);
    expect(report.concurrencyGauge.activeSubagents).toBe(1);
    expect(report.concurrencyGauge.recommendedFanoutHeadroom).toBe(3); // 4 - 1
    expect(report.alerts).toHaveLength(0);
  });

  it('tracks active HTTP 429 cooldowns per provider and sets recommended fan-out headroom to 0', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'Atlas', modelProvider: 'anthropic' }),
      makeAgent({ id: 'sub-1', name: 'Sub-1', isSubagent: true, parentId: 'coord', modelProvider: 'anthropic' }),
    ];
    const states = {
      coord: makeState({ behavior: 'working' }),
      'sub-1': makeState({ behavior: 'researching' }),
    };
    const events = [
      makeEvent({
        id: 'ev-429',
        agentId: 'sub-1',
        message: 'HTTP 429 Too Many Requests (Retry-After: 45s)',
        timestamp: BASE_NOW - 5_000,
      }),
    ];

    const report = evaluateGuardrails(agents, states, events, { now: BASE_NOW });
    expect(report.rateLimits.total429Hits).toBe(1);
    expect(report.rateLimits.isCoolingDown).toBe(true);
    expect(report.rateLimits.maxCooldownRemainingMs).toBe(40_000);
    expect(report.rateLimits.statusLabel).toBe('1× 429 · Cooldown 40s');
    expect(report.concurrencyGauge.recommendedFanoutHeadroom).toBe(0);
    expect(report.concurrencyGauge.level).toBe('throttled');

    const alert = report.alerts.find((a) => a.category === 'rate_limit');
    expect(alert).toBeDefined();
    expect(alert?.provider).toBe('anthropic');
    expect(alert?.remediation).toBe('throttle_fanout');
    expect(alert?.affectedAgentIds).toContain('sub-1');
  });

  it('detects 429 lines inside sessionLog without double-counting matching activity events', () => {
    const agents = [makeAgent({ id: 'a1', name: 'Nova', modelProvider: 'openai', model: 'gpt-4o' })];
    const states = {
      a1: makeState({
        behavior: 'panicking',
        sessionLog: ['[14:35:00] Error: 429 rate_limit_exceeded on gpt-4o'],
        lastActivity: BASE_NOW - 10_000,
      }),
    };

    // Only in sessionLog -> counted once
    const fromLogOnly = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    expect(fromLogOnly.rateLimits.total429Hits).toBe(1);
    expect(fromLogOnly.rateLimits.providers[0]?.provider).toBe('openai');

    // Same message also in ActivityFeed -> still counted once (deduplicated)
    const matchingEvents = [
      makeEvent({
        id: 'e1',
        agentId: 'a1',
        message: 'Error: 429 rate_limit_exceeded on gpt-4o',
        timestamp: BASE_NOW - 10_000,
      }),
    ];
    const withBoth = evaluateGuardrails(agents, states, matchingEvents, { now: BASE_NOW });
    expect(withBoth.rateLimits.total429Hits).toBe(1);
  });

  it('escalates repeated 429 storms (>= 3 hits) to critical pause_autowork remediation', () => {
    const agents = [makeAgent({ id: 'a1', name: 'Spark', modelProvider: 'anthropic' })];
    const states = { a1: makeState({ behavior: 'working' }) };
    const events = [
      makeEvent({ id: 'e1', agentId: 'a1', message: '429 rate limit #1', timestamp: BASE_NOW - 30_000 }),
      makeEvent({ id: 'e2', agentId: 'a1', message: '429 rate limit #2', timestamp: BASE_NOW - 20_000 }),
      makeEvent({ id: 'e3', agentId: 'a1', message: '429 rate limit #3', timestamp: BASE_NOW - 8_000 }),
    ];

    const report = evaluateGuardrails(agents, states, events, { now: BASE_NOW });
    const rlAlert = report.alerts.find((a) => a.category === 'rate_limit');
    expect(rlAlert?.severity).toBe('critical');
    expect(rlAlert?.remediation).toBe('pause_autowork');
    expect(report.swarmHealthScore).toBeLessThanOrEqual(70);
  });

  it('transitions from active cooldown to Recent status once Retry-After expires within lookback window', () => {
    const agents = [makeAgent({ id: 'a1', name: 'Spark', modelProvider: 'google', model: 'gemini-2.5-pro' })];
    const states = { a1: makeState({ behavior: 'working' }) };
    const events = [
      makeEvent({
        id: 'e-old-429',
        agentId: 'a1',
        message: 'HTTP 429 quota exceeded (retry after 30s)',
        timestamp: BASE_NOW - 90_000, // 90s ago: past 30s cooldown, inside 5m window
      }),
    ];

    const report = evaluateGuardrails(agents, states, events, {
      now: BASE_NOW,
      policy: { maxSafeConcurrency: 4 },
    });
    expect(report.rateLimits.isCoolingDown).toBe(false);
    expect(report.rateLimits.total429Hits).toBe(1);
    expect(report.rateLimits.statusLabel).toBe('1× 429 · Recent');
    // Conservative half headroom (4 / 2 = 2) after recent 429
    expect(report.concurrencyGauge.recommendedFanoutHeadroom).toBe(2);
  });

  it('flags concurrency oversaturation when active subagents exceed maxSafeConcurrency', () => {
    const coord = makeAgent({ id: 'coord', name: 'Lead' });
    const subs = [1, 2, 3, 4, 5].map((n) =>
      makeAgent({ id: `sub-${n}`, name: `Sub ${n}`, isSubagent: true, parentId: 'coord' }),
    );
    const states: Record<string, AgentDashboardState> = {
      coord: makeState({ behavior: 'working' }),
    };
    for (const sub of subs) {
      states[sub.id] = makeState({ behavior: 'working' });
    }

    const report = evaluateGuardrails([coord, ...subs], states, [], {
      now: BASE_NOW,
      policy: { maxSafeConcurrency: 3 },
    });
    expect(report.concurrencyGauge.activeSubagents).toBe(5);
    expect(report.concurrencyGauge.utilizationPercent).toBe(167);
    expect(report.concurrencyGauge.gaugePercent).toBe(100);
    const satAlert = report.alerts.find((a) => a.category === 'concurrency_saturation');
    expect(satAlert).toBeDefined();
    expect(satAlert?.severity).toBe('critical');
    expect(satAlert?.remediation).toBe('throttle_fanout');
  });
});

describe('Context Cliff & Overflow Guard', () => {
  it('triggers warning at 75% and critical at 90% context utilization with Compact Context remediation', () => {
    const agents = [
      makeAgent({ id: 'warn-agent', name: 'WarnBot' }),
      makeAgent({ id: 'crit-agent', name: 'CritBot' }),
      makeAgent({ id: 'safe-agent', name: 'SafeBot' }),
    ];
    const states = {
      'warn-agent': makeState({ contextTokens: 100_000, maxContextTokens: 128_000 }), // 78.1%
      'crit-agent': makeState({ contextTokens: 120_000, maxContextTokens: 128_000 }), // 93.8%
      'safe-agent': makeState({ contextTokens: 32_000, maxContextTokens: 128_000 }), // 25.0%
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    const warnAlert = report.alerts.find((a) => a.id === 'context-cliff:warn-agent');
    const critAlert = report.alerts.find((a) => a.id === 'context-cliff:crit-agent');
    const safeAlert = report.alerts.find((a) => a.id === 'context-cliff:safe-agent');

    expect(warnAlert?.severity).toBe('warning');
    expect(warnAlert?.remediation).toBe('compact');
    expect(warnAlert?.remediationLabel).toBe('Compact Context');

    expect(critAlert?.severity).toBe('critical');
    expect(critAlert?.remediation).toBe('compact');
    expect(safeAlert).toBeUndefined();

    expect(report.contextHealth.peakAgentId).toBe('crit-agent');
    expect(report.contextHealth.minHeadroomPercent).toBeCloseTo(6.2, 1);
  });

  it('handles baseline gateway capacity echo where contextTokens === maxContextTokens without false 100% alerts', () => {
    const agent = makeAgent({ id: 'main', name: 'Claude' });
    const legacyState = makeState({
      totalTokens: 14_000,
      contextTokens: 200_000,
      maxContextTokens: 200_000,
      sessionLog: ['Model: anthropic/claude-sonnet-4', 'Channel: default'],
    });

    const usage = getAgentContextUsage(agent, legacyState);
    expect(usage.usedTokens).toBe(14_000);
    expect(usage.maxTokens).toBe(200_000);
    expect(usage.percent).toBe(7);
    expect(usage.status).toBe('ok');
  });

  it('treats agents in overloaded behavior as critical context cliff even when raw token counts lag', () => {
    const agent = makeAgent({ id: 'over', name: 'OverloadedBot' });
    const state = makeState({
      behavior: 'overloaded',
      contextTokens: 10_000,
      maxContextTokens: 128_000,
    });

    const report = evaluateGuardrails([agent], { over: state }, [], { now: BASE_NOW });
    const alert = report.alerts.find((a) => a.id === 'context-cliff:over');
    expect(alert?.severity).toBe('critical');
    expect(alert?.remediation).toBe('compact');
  });
});

describe('Runaway Token Burn & Zombie / Orphaned Subagent Detector', () => {
  it('flags an active subagent as critical orphan when its parent coordinator crashed', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'Coordinator' }),
      makeAgent({ id: 'sub-1', name: 'OrphanWorker', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({ behavior: 'dead', currentTask: null }),
      'sub-1': makeState({ behavior: 'working' }),
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    const zombieAlert = report.alerts.find((a) => a.id === 'zombie-subagent:sub-1');
    expect(zombieAlert).toBeDefined();
    expect(zombieAlert?.severity).toBe('critical');
    expect(zombieAlert?.remediation).toBe('restart');
    expect(zombieAlert?.affectedAgentIds).toEqual(['sub-1', 'coord']);
  });

  it('flags an active subagent as orphaned when its parent coordinator went idle, escalating when stale', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'Coordinator' }),
      makeAgent({ id: 'sub-fresh', name: 'SubFresh', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 'sub-stale', name: 'SubStale', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({ behavior: 'idle', currentTask: null }),
      'sub-fresh': makeState({ behavior: 'researching', lastActivity: BASE_NOW - 10_000 }),
      'sub-stale': makeState({ behavior: 'working', lastActivity: BASE_NOW - 240_000 }), // 4m > 3m stale
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    const freshAlert = report.alerts.find((a) => a.id === 'zombie-subagent:sub-fresh');
    const staleAlert = report.alerts.find((a) => a.id === 'zombie-subagent:sub-stale');

    expect(freshAlert?.severity).toBe('warning');
    expect(freshAlert?.remediation).toBe('inspect');

    expect(staleAlert?.severity).toBe('critical');
    expect(staleAlert?.remediation).toBe('restart');
  });

  it('flags subagents referencing a missing parent coordinator or stalled with no heartbeat', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'ActiveCoord' }),
      makeAgent({ id: 'sub-missing', name: 'GhostSub', isSubagent: true, parentId: 'deleted-parent' }),
      makeAgent({ id: 'sub-hung', name: 'HungSub', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({ behavior: 'working' }),
      'sub-missing': makeState({ behavior: 'working', lastActivity: BASE_NOW - 5_000 }),
      'sub-hung': makeState({ behavior: 'debugging', lastActivity: BASE_NOW - 400_000 }), // > 2x zombieStaleMs
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    expect(report.alerts.find((a) => a.id === 'zombie-subagent:sub-missing')?.remediation).toBe('restart');
    expect(report.alerts.find((a) => a.id === 'zombie-subagent:sub-hung')?.severity).toBe('critical');
  });

  it('detects runaway token burn with zero completed tasks while sparing productive agents', () => {
    const agents = [
      makeAgent({ id: 'runaway-sub', name: 'LoopSub', isSubagent: true }),
      makeAgent({ id: 'productive-main', name: 'ProductiveMain' }),
    ];
    const states = {
      'runaway-sub': makeState({
        totalTokens: 210_000, // > 1.8 * 100k -> critical
        taskHistory: [],
      }),
      'productive-main': makeState({
        totalTokens: 250_000,
        taskHistory: [
          {
            id: 'done-1',
            title: 'Shipped API',
            status: 'completed',
            startedAt: BASE_NOW - 90_000,
            completedAt: BASE_NOW - 30_000,
          },
        ],
      }),
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    const runawayAlert = report.alerts.find((a) => a.id === 'runaway-tokens:runaway-sub');
    const productiveAlert = report.alerts.find((a) => a.id === 'runaway-tokens:productive-main');

    expect(runawayAlert).toBeDefined();
    expect(runawayAlert?.severity).toBe('critical');
    expect(runawayAlert?.remediation).toBe('pause_autowork');
    expect(productiveAlert).toBeUndefined();
  });
});

describe('Error Cascade, Crash Loop & Swarm Health Scoring', () => {
  it('consolidates >= 2 failed subagents under the same coordinator into a critical error_cascade alert', () => {
    const agents = [
      makeAgent({ id: 'coord-1', name: 'Orchestrator' }),
      makeAgent({ id: 'sub-a', name: 'Worker A', isSubagent: true, parentId: 'coord-1', rootId: 'coord-1' }),
      makeAgent({ id: 'sub-b', name: 'Worker B', isSubagent: true, parentId: 'coord-1', rootId: 'coord-1' }),
      makeAgent({ id: 'sub-c', name: 'Worker C', isSubagent: true, parentId: 'coord-1', rootId: 'coord-1' }),
    ];
    const states = {
      'coord-1': makeState({ behavior: 'working' }),
      'sub-a': makeState({ behavior: 'dead', currentTask: null }),
      'sub-b': makeState({ behavior: 'panicking' }),
      'sub-c': makeState({ behavior: 'working' }),
    };

    const report = evaluateGuardrails(agents, states, [], { now: BASE_NOW });
    const cascadeAlert = report.alerts.find((a) => a.id === 'error-cascade:coord-1');
    expect(cascadeAlert).toBeDefined();
    expect(cascadeAlert?.severity).toBe('critical');
    expect(cascadeAlert?.remediation).toBe('restart');
    expect(cascadeAlert?.affectedAgentIds).toEqual(['sub-a', 'sub-b', 'coord-1']);

    // Cascaded children should not emit redundant standalone crash-loop alerts
    expect(report.alerts.find((a) => a.id === 'crash-loop:sub-a')).toBeUndefined();
    expect(report.alerts.find((a) => a.id === 'crash-loop:sub-b')).toBeUndefined();
  });

  it('detects standalone aborted sessions and repeated error crash loops', () => {
    const agents = [
      makeAgent({ id: 'aborted-agent', name: 'AbortedBot' }),
      makeAgent({ id: 'loop-agent', name: 'FlakyBot' }),
    ];
    const states = {
      'aborted-agent': makeState({
        behavior: 'idle',
        currentTask: null,
        sessionLog: ['Model: anthropic/claude-sonnet-4', 'Warning: Last run aborted'],
      }),
      'loop-agent': makeState({ behavior: 'working' }),
    };
    const events = [
      makeEvent({ id: 'err-1', agentId: 'loop-agent', type: 'error', message: 'Socket hang up', timestamp: BASE_NOW - 40_000 }),
      makeEvent({ id: 'err-2', agentId: 'loop-agent', type: 'task_fail', message: 'Build failed', timestamp: BASE_NOW - 15_000 }),
    ];

    const report = evaluateGuardrails(agents, states, events, { now: BASE_NOW });
    expect(report.alerts.find((a) => a.id === 'crash-loop:aborted-agent')?.remediation).toBe('restart');
    expect(report.alerts.find((a) => a.id === 'crash-loop:loop-agent')?.severity).toBe('critical');
  });

  it('orders alerts strictly by severity (critical -> warning -> info) and bounds Swarm Health Score to [0, 100]', () => {
    const agents = [
      makeAgent({ id: 'coord', name: 'Coord' }),
      makeAgent({ id: 'sub-1', name: 'S1', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 'sub-2', name: 'S2', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 'sub-3', name: 'S3', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({
        behavior: 'dead',
        contextTokens: 125_000,
        maxContextTokens: 128_000,
        totalTokens: 300_000,
      }),
      'sub-1': makeState({ behavior: 'working', contextTokens: 102_000, maxContextTokens: 128_000 }),
      'sub-2': makeState({ behavior: 'working', totalTokens: 250_000 }),
      'sub-3': makeState({ behavior: 'working' }),
    };
    const events = [
      makeEvent({ id: 'r1', agentId: 'sub-1', message: '429 Too Many Requests', timestamp: BASE_NOW - 4_000 }),
      makeEvent({ id: 'r2', agentId: 'sub-2', message: '429 Too Many Requests', timestamp: BASE_NOW - 3_000 }),
      makeEvent({ id: 'r3', agentId: 'sub-3', message: '429 Too Many Requests', timestamp: BASE_NOW - 2_000 }),
    ];

    const report = evaluateGuardrails(agents, states, events, {
      now: BASE_NOW,
      policy: { maxSafeConcurrency: 3 },
    });

    expect(report.swarmHealthScore).toBeGreaterThanOrEqual(0);
    expect(report.swarmHealthScore).toBeLessThanOrEqual(100);
    expect(report.healthStatus).toBe('critical');

    for (let i = 1; i < report.alerts.length; i++) {
      const rank = { critical: 0, warning: 1, info: 2 };
      expect(rank[report.alerts[i].severity]).toBeGreaterThanOrEqual(rank[report.alerts[i - 1].severity]);
    }
  });
});

describe('UI Components: RateLimitHealthStrip & GuardrailsAlertCenter', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders RateLimitHealthStrip healthy telemetry and fires onOpenAlerts when alert pill is clicked', () => {
    const onOpenAlerts = vi.fn();
    const agents = [
      makeAgent({ id: 'a1', name: 'Atlas' }),
      makeAgent({ id: 'a2', name: 'Nova', isSubagent: true, parentId: 'a1' }),
    ];
    const states = {
      a1: makeState({ behavior: 'working', lastActivity: Date.now() }),
      a2: makeState({ behavior: 'idle', currentTask: null, lastActivity: Date.now() }),
    };

    render(
      React.createElement(RateLimitHealthStrip, {
        agents,
        agentStates: states,
        events: [],
        onOpenAlerts,
      }),
    );

    expect(screen.getByTestId('swarm-health-score')).toHaveTextContent('100/100');
    expect(screen.getByTestId('active-parallelism')).toHaveTextContent('1 active / 2 total');
    expect(screen.getByTestId('provider-429-status')).toHaveTextContent('0× 429 · Clear');
    expect(screen.getByTestId('context-headroom')).toHaveTextContent('81% free');
    expect(screen.getByTestId('active-alert-pill')).toHaveTextContent('0 Alerts');

    fireEvent.click(screen.getByTestId('active-alert-pill'));
    expect(onOpenAlerts).toHaveBeenCalledTimes(1);
  });

  it('renders active 429 cooldown countdown and respects dismissedAlertIds in RateLimitHealthStrip', () => {
    const now = Date.now();
    const agents = [makeAgent({ id: 'a1', name: 'Atlas', modelProvider: 'anthropic' })];
    const states = {
      a1: makeState({
        behavior: 'working',
        contextTokens: 120_000,
        maxContextTokens: 128_000,
        lastActivity: now,
      }),
    };
    const events = [
      makeEvent({
        id: 'ev-429',
        agentId: 'a1',
        message: 'HTTP 429 Too Many Requests (Retry-After: 50s)',
        timestamp: now - 5_000,
      }),
    ];

    const evaluation = evaluateGuardrails(agents, states, events, { now });

    const { rerender } = render(
      React.createElement(RateLimitHealthStrip, {
        evaluation,
      }),
    );

    expect(screen.getByTestId('provider-429-status')).toHaveTextContent(/1× 429 · Cooldown 4\ds/);
    expect(screen.getByTestId('active-alert-pill')).toHaveTextContent('2 Alerts');

    // Dismiss one alert -> pill count drops to 1 Alert
    rerender(
      React.createElement(RateLimitHealthStrip, {
        evaluation,
        dismissedAlertIds: ['context-cliff:a1'],
      }),
    );
    expect(screen.getByTestId('active-alert-pill')).toHaveTextContent('1 Alert');
  });

  it('filters alerts by severity, acknowledges incidents, and dismisses/restores alerts in GuardrailsAlertCenter', () => {
    const now = Date.now();
    const onAcknowledgeAlert = vi.fn();
    const onDismissAlert = vi.fn();

    const agents = [
      makeAgent({ id: 'crit-bot', name: 'CritBot' }),
      makeAgent({ id: 'warn-bot', name: 'WarnBot' }),
    ];
    const states = {
      'crit-bot': makeState({ contextTokens: 122_000, maxContextTokens: 128_000, lastActivity: now }), // critical 95%
      'warn-bot': makeState({ contextTokens: 100_000, maxContextTokens: 128_000, lastActivity: now }), // warning 78%
    };

    render(
      React.createElement(GuardrailsAlertCenter, {
        agents,
        agentStates: states,
        events: [],
        onAcknowledgeAlert,
        onDismissAlert,
      }),
    );

    expect(screen.getByRole('tab', { name: 'All (2)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Critical (1)' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Warning (1)' })).toBeInTheDocument();

    // Filter to Critical only
    fireEvent.click(screen.getByRole('tab', { name: 'Critical (1)' }));
    expect(screen.getByTestId('guardrail-alert-context-cliff:crit-bot')).toBeInTheDocument();
    expect(screen.queryByTestId('guardrail-alert-context-cliff:warn-bot')).not.toBeInTheDocument();

    // Switch back to All
    fireEvent.click(screen.getByRole('tab', { name: 'All (2)' }));

    // Acknowledge critical alert
    const ackButtons = screen.getAllByRole('button', { name: 'Acknowledge' });
    fireEvent.click(ackButtons[0]);
    expect(onAcknowledgeAlert).toHaveBeenCalledWith('context-cliff:crit-bot');
    expect(screen.getByText('ACK')).toBeInTheDocument();

    // Dismiss critical alert and restore it
    const dismissButtons = screen.getAllByRole('button', { name: 'Dismiss' });
    fireEvent.click(dismissButtons[0]);
    expect(onDismissAlert).toHaveBeenCalledWith('context-cliff:crit-bot');
    expect(screen.queryByTestId('guardrail-alert-context-cliff:crit-bot')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Restore dismissed (1)' }));
    expect(screen.getByTestId('guardrail-alert-context-cliff:crit-bot')).toBeInTheDocument();
  });

  it('recomputes guardrails live when thresholds (Max Concurrency, Token Alert Cap, Context Warning %) are edited', () => {
    const now = Date.now();
    const onPolicyChange = vi.fn();

    const agents = [
      makeAgent({ id: 'coord', name: 'Coord' }),
      makeAgent({ id: 'sub-1', name: 'Sub1', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 'sub-2', name: 'Sub2', isSubagent: true, parentId: 'coord' }),
    ];
    const states = {
      coord: makeState({
        behavior: 'working',
        contextTokens: 70_000, // ~54.7% of 128k (below default 75% warning)
        maxContextTokens: 128_000,
        totalTokens: 20_000,
        lastActivity: now,
      }),
      'sub-1': makeState({ behavior: 'working', totalTokens: 60_000, lastActivity: now }),
      'sub-2': makeState({ behavior: 'working', totalTokens: 25_000, lastActivity: now }),
    };

    render(
      React.createElement(GuardrailsAlertCenter, {
        agents,
        agentStates: states,
        events: [],
        onPolicyChange,
      }),
    );

    // Initially healthy with 0 alerts
    expect(screen.getByTestId('guardrails-empty-state')).toBeInTheDocument();

    // Lower Max Concurrency to 1 -> triggers concurrency saturation alert (2/1 active subagents)
    fireEvent.change(screen.getByLabelText('Max Concurrency'), { target: { value: '1' } });
    expect(onPolicyChange).toHaveBeenCalled();
    expect(screen.getByTestId('guardrail-alert-concurrency:oversaturated')).toBeInTheDocument();

    // Lower Token Alert Cap to 50,000 -> triggers runaway token alert on sub-1 (60k)
    fireEvent.change(screen.getByLabelText('Token Alert Cap'), { target: { value: '50000' } });
    expect(screen.getByTestId('guardrail-alert-runaway-tokens:sub-1')).toBeInTheDocument();

    // Lower Context Warning % to 50 -> triggers context cliff warning on coord (54.7%)
    fireEvent.change(screen.getByLabelText('Context Warning %'), { target: { value: '50' } });
    expect(screen.getByTestId('guardrail-alert-context-cliff:coord')).toBeInTheDocument();

    // Reset defaults -> clears custom-threshold alerts
    fireEvent.click(screen.getByRole('button', { name: 'Reset defaults' }));
    expect(screen.getByTestId('guardrails-empty-state')).toBeInTheDocument();
  });

  it('wires 1-click remediation actions (onChatSteer, onRestartAgent, onFocusAgent, onPauseAutowork)', () => {
    const now = Date.now();
    const onChatSteer = vi.fn();
    const onRestartAgent = vi.fn();
    const onFocusAgent = vi.fn();
    const onPauseAutowork = vi.fn();

    const agents = [
      makeAgent({ id: 'ctx-bot', name: 'ContextBot', emoji: '🧠' }),
      makeAgent({ id: 'dead-bot', name: 'CrashedBot', emoji: '💀' }),
      makeAgent({ id: 'burn-bot', name: 'BurnBot', emoji: '🔥', isSubagent: true }),
    ];
    const states = {
      'ctx-bot': makeState({
        behavior: 'working',
        contextTokens: 120_000,
        maxContextTokens: 128_000,
        lastActivity: now,
      }),
      'dead-bot': makeState({
        behavior: 'dead',
        currentTask: null,
        lastActivity: now,
      }),
      'burn-bot': makeState({
        behavior: 'working',
        totalTokens: 200_000,
        taskHistory: [],
        lastActivity: now,
      }),
    };

    render(
      React.createElement(GuardrailsAlertCenter, {
        agents,
        agentStates: states,
        events: [],
        onChatSteer,
        onRestartAgent,
        onFocusAgent,
        onPauseAutowork,
      }),
    );

    // 1. Compact Context -> onChatSteer(agentId, prompt, 'compact')
    fireEvent.click(screen.getByRole('button', { name: 'Compact Context' }));
    expect(onChatSteer).toHaveBeenCalledWith(
      'ctx-bot',
      expect.stringContaining('/compact'),
      'compact',
    );

    // 2. Restart Session -> onRestartAgent('dead-bot')
    fireEvent.click(screen.getByRole('button', { name: 'Restart Session' }));
    expect(onRestartAgent).toHaveBeenCalledWith('dead-bot');

    // 3. Pause Autowork -> onPauseAutowork() + onChatSteer('burn-bot', ..., 'pause_autowork')
    fireEvent.click(screen.getByRole('button', { name: 'Pause Autowork' }));
    expect(onPauseAutowork).toHaveBeenCalledTimes(1);
    expect(onChatSteer).toHaveBeenCalledWith(
      'burn-bot',
      expect.stringContaining('exceeded alert cap'),
      'pause_autowork',
    );

    // 4. Clicking affected agent chip -> onFocusAgent('ctx-bot')
    fireEvent.click(screen.getByRole('button', { name: '🧠 ContextBot' }));
    expect(onFocusAgent).toHaveBeenCalledWith('ctx-bot');
  });
});
