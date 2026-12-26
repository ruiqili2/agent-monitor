// ============================================================================
// Semantic Agent State & Execution Trace Engine — Unit & Component Tests
// ============================================================================

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { BEHAVIOR_INFO } from '@/lib/state-mapper';
import type { GatewaySessionInfo } from '@/lib/gateway-client';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  ALL_GRANULAR_ACTIVITY_KINDS,
  GRANULAR_ACTIVITY_META,
  classifyDashboardAgentIntent,
  classifyExecutionIntent,
  classifyGatewaySessionIntent,
  extractMcpInfo,
  formatCompactPath,
  formatSpanDuration,
} from '@/lib/execution-taxonomy';
import {
  TraceRecorder,
  computePercentile,
  createDemoTraceRecorder,
  createTraceStoreState,
  detectLoopAnomalies,
  finishTraceSpan,
  generateDemoTraceSpans,
  ingestGatewaySessions,
  ingestSessionUpdate,
  startTraceSpan,
  summarizeTraceWaterfall,
} from '@/lib/trace-store';
import { LiveIntentBadge } from '@/components/trace/LiveIntentBadge';
import { ExecutionWaterfall } from '@/components/trace/ExecutionWaterfall';

// ---------------------------------------------------------------------------
// 1. Taxonomy Metadata & Formatting Helpers
// ---------------------------------------------------------------------------

describe('GRANULAR_ACTIVITY_META & formatting helpers', () => {
  it('defines complete metadata and valid backward-compatible AgentBehavior for all 21 kinds', () => {
    expect(ALL_GRANULAR_ACTIVITY_KINDS).toHaveLength(21);
    for (const kind of ALL_GRANULAR_ACTIVITY_KINDS) {
      const meta = GRANULAR_ACTIVITY_META[kind];
      expect(meta).toBeDefined();
      expect(meta.kind).toBe(kind);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.icon.length).toBeGreaterThan(0);
      expect(BEHAVIOR_INFO[meta.legacyBehavior]).toBeDefined();
    }
  });

  it('normalizes Windows and POSIX workspace file paths and span durations cleanly', () => {
    expect(
      formatCompactPath('C:\\Users\\dev\\project\\src\\api\\route.ts'),
    ).toBe('src/api/route.ts');
    expect(
      formatCompactPath('/home/runner/work/agent-monitor/src/components/trace/ExecutionWaterfall.tsx'),
    ).toBe('src/components/trace/ExecutionWaterfall.tsx');

    expect(formatSpanDuration(425)).toBe('425ms');
    expect(formatSpanDuration(2_450)).toBe('2.5s');
    expect(formatSpanDuration(18_200)).toBe('18s');
    expect(formatSpanDuration(125_000)).toBe('2m 5s');
  });
});

// ---------------------------------------------------------------------------
// 2. Tool Parsing & Semantic Intent Classification
// ---------------------------------------------------------------------------

describe('classifyExecutionIntent — Coding, Shell, Build, Test & Deploy', () => {
  it('classifies file editing tools with compact target path', () => {
    const intent = classifyExecutionIntent({
      toolName: 'Edit',
      toolPhase: 'running',
      agentStatus: 'tool',
      agentEventData: {
        file_path: 'C:\\repo\\agent-monitor\\src\\api\\route.ts',
      },
    });

    expect(intent.kind).toBe('code_editing');
    expect(intent.headline).toBe('Editing src/api/route.ts');
    expect(intent.target).toBe('src/api/route.ts');
    expect(intent.phase).toBe('running');
    expect(intent.legacyBehavior).toBe('working');
    expect(intent.confidence).toBe('exact');
  });

  it('classifies code reading and code searching tools distinctly', () => {
    const readIntent = classifyExecutionIntent({
      toolName: 'view',
      agentEventData: { path: '/workspace/src/lib/types.ts' },
    });
    expect(readIntent.kind).toBe('code_reading');
    expect(readIntent.headline).toBe('Reading src/lib/types.ts');
    expect(readIntent.legacyBehavior).toBe('researching');

    const searchIntent = classifyExecutionIntent({
      toolName: 'grep',
      agentEventData: { pattern: 'SessionLiveState' },
    });
    expect(searchIntent.kind).toBe('code_searching');
    expect(searchIntent.headline).toBe('Searching SessionLiveState');
    expect(searchIntent.target).toBe('SessionLiveState');
    expect(searchIntent.legacyBehavior).toBe('researching');
  });

  it('sub-classifies shell commands running vitest/pytest into testing', () => {
    const vitestIntent = classifyExecutionIntent({
      toolName: 'bash',
      toolPhase: 'running',
      agentEventData: { command: 'npx vitest run src/__tests__/state-mapper.test.ts' },
    });

    expect(vitestIntent.kind).toBe('testing');
    expect(vitestIntent.headline).toBe('Running vitest suite');
    expect(vitestIntent.target).toContain('npx vitest run');
    expect(vitestIntent.legacyBehavior).toBe('debugging');
  });

  it('sub-classifies shell build and deploy commands accurately', () => {
    const buildIntent = classifyExecutionIntent({
      toolName: 'powershell',
      agentEventData: { command: 'npm run build' },
    });
    expect(buildIntent.kind).toBe('building');
    expect(buildIntent.headline).toBe('Building project bundle');
    expect(buildIntent.legacyBehavior).toBe('working');

    const deployIntent = classifyExecutionIntent({
      toolName: 'exec',
      agentEventData: { command: 'vercel deploy --prod' },
    });
    expect(deployIntent.kind).toBe('deploying');
    expect(deployIntent.headline).toBe('Deploying to Vercel');
    expect(deployIntent.legacyBehavior).toBe('deploying');

    const shellIntent = classifyExecutionIntent({
      toolName: 'bash',
      agentEventData: { command: 'git status --short' },
    });
    expect(shellIntent.kind).toBe('shell_executing');
    expect(shellIntent.headline).toBe('Executing git status --short');
  });

  it('classifies web_fetch and web_search as web_researching instead of code_reading', () => {
    const fetchIntent = classifyExecutionIntent({
      toolName: 'web_fetch',
      agentEventData: { url: 'https://docs.openclaw.ai/gateway/events?v=3' },
    });
    expect(fetchIntent.kind).toBe('web_researching');
    expect(fetchIntent.target).toBe('docs.openclaw.ai/gateway/events');
    expect(fetchIntent.legacyBehavior).toBe('researching');
  });

  it('classifies planning tools including todo SQL queries and TodoWrite', () => {
    const sqlPlanIntent = classifyExecutionIntent({
      toolName: 'sql',
      agentEventData: {
        description: 'Insert wave 1 todos',
        query: "INSERT INTO todos (id, title) VALUES ('t1', 'Build trace engine')",
      },
    });
    expect(sqlPlanIntent.kind).toBe('planning');
    expect(sqlPlanIntent.headline).toBe('Planning · Insert wave 1 todos');
    expect(sqlPlanIntent.legacyBehavior).toBe('thinking');
  });
});

// ---------------------------------------------------------------------------
// 3. MCP Extraction Across Naming Conventions
// ---------------------------------------------------------------------------

describe('extractMcpInfo & MCP intent classification', () => {
  it('parses double-underscore MCP tool names (Claude Code / Copilot CLI)', () => {
    const parsed = extractMcpInfo('mcp__github__search_code');
    expect(parsed).toEqual({ mcpServer: 'github', mcpTool: 'search_code' });

    const intent = classifyExecutionIntent({
      toolName: 'mcp__github__search_code',
      toolPhase: 'running',
      agentEventData: { query: 'ExecutionWaterfall' },
    });
    expect(intent.kind).toBe('mcp_calling');
    expect(intent.mcpServer).toBe('github');
    expect(intent.headline).toBe('MCP github · search_code');
    expect(intent.target).toBe('ExecutionWaterfall');
  });

  it('parses colon/slash MCP prefixes and *-mcp-server-* prefixes', () => {
    expect(extractMcpInfo('mcp:linear/create_issue')).toEqual({
      mcpServer: 'linear',
      mcpTool: 'create_issue',
    });
    expect(extractMcpInfo('github-mcp-server-get_file_contents')).toEqual({
      mcpServer: 'github',
      mcpTool: 'get_file_contents',
    });
  });

  it('supports explicit mcpServer fields in agentEventData', () => {
    const intent = classifyExecutionIntent({
      toolName: 'query_database',
      agentEventData: { mcpServer: 'postgres', mcpTool: 'run_readonly_sql' },
    });
    expect(intent.kind).toBe('mcp_calling');
    expect(intent.mcpServer).toBe('postgres');
    expect(intent.headline).toBe('MCP postgres · run_readonly_sql');
  });
});

// ---------------------------------------------------------------------------
// 4. Subagent Flows, Context Compaction, Approval & Resilience States
// ---------------------------------------------------------------------------

describe('Multi-agent coordination, compaction & anomaly intents', () => {
  it('classifies delegating when spawning subagents via task/create_session', () => {
    const intent = classifyExecutionIntent({
      toolName: 'task',
      toolPhase: 'starting',
      agentEventData: { description: 'Audit gateway auth' },
      subagentCount: 2,
    });
    expect(intent.kind).toBe('delegating');
    expect(intent.phase).toBe('starting');
    expect(intent.legacyBehavior).toBe('meeting');
  });

  it('detects waiting_subagents when coordinator has active subagents and no foreground tool', () => {
    const intent = classifyExecutionIntent({
      agentStatus: null,
      chatStatus: null,
      subagentCount: 4,
      activeSubagentCount: 3,
    });
    expect(intent.kind).toBe('waiting_subagents');
    expect(intent.headline).toBe('Waiting on 3 active subagents');
    expect(intent.phase).toBe('waiting');
    expect(intent.legacyBehavior).toBe('meeting');
  });

  it('infers synthesizing when all child subagents finished and coordinator streams output', () => {
    const intent = classifyExecutionIntent({
      agentStatus: 'assistant',
      chatStatus: 'delta',
      subagentCount: 3,
      activeSubagentCount: 0,
    });
    expect(intent.kind).toBe('synthesizing');
    expect(intent.headline).toBe('Synthesizing findings from 3 subagents');
    expect(intent.phase).toBe('streaming');
    expect(intent.legacyBehavior).toBe('thinking');
  });

  it('detects context_compacting from lifecycle compact phase and high contextFillRatio', () => {
    const explicitCompact = classifyExecutionIntent({
      agentStatus: 'lifecycle',
      agentEventData: { phase: 'auto-compaction' },
      contextFillRatio: 0.93,
    });
    expect(explicitCompact.kind).toBe('context_compacting');
    expect(explicitCompact.headline).toBe('Compacting context (93% context)');
    expect(explicitCompact.legacyBehavior).toBe('overloaded');
    expect(explicitCompact.confidence).toBe('exact');

    const pressureCompact = classifyExecutionIntent({
      contextFillRatio: 0.96,
    });
    expect(pressureCompact.kind).toBe('context_compacting');
    expect(pressureCompact.confidence).toBe('inferred');
  });

  it('detects awaiting_approval on ask_user or approval phases', () => {
    const intent = classifyExecutionIntent({
      toolName: 'ask_user',
      agentEventData: { question: 'Deploy migration to production?' },
    });
    expect(intent.kind).toBe('awaiting_approval');
    expect(intent.phase).toBe('waiting');
    expect(intent.headline).toContain('Awaiting approval');
  });

  it('distinguishes rate_limited, retrying, loop_warning, and blocked_error/aborted', () => {
    const rateLimited = classifyExecutionIntent({
      agentStatus: 'error',
      agentEventData: { message: 'HTTP 429 Too Many Requests: quota exceeded' },
    });
    expect(rateLimited.kind).toBe('rate_limited');
    expect(rateLimited.phase).toBe('waiting');
    expect(rateLimited.legacyBehavior).toBe('overloaded');

    const retrying = classifyExecutionIntent({
      toolName: 'web_fetch',
      retryAttempt: 2,
    });
    expect(retrying.kind).toBe('retrying');
    expect(retrying.headline).toBe('Retrying web_fetch (attempt #2)');
    expect(retrying.legacyBehavior).toBe('reviving');

    const loopWarn = classifyExecutionIntent({
      toolName: 'vitest',
      loopCount: 4,
    });
    expect(loopWarn.kind).toBe('loop_warning');
    expect(loopWarn.phase).toBe('error');
    expect(loopWarn.legacyBehavior).toBe('panicking');

    const aborted = classifyExecutionIntent({
      aborted: true,
      chatStatus: 'aborted',
    });
    expect(aborted.kind).toBe('blocked_error');
    expect(aborted.legacyBehavior).toBe('dead');
  });

  it('adapts GatewaySessionInfo and AgentDashboardState cleanly', () => {
    const parentSession: GatewaySessionInfo = {
      id: 'sess-lead',
      key: 'agent:lead:main',
      name: 'Lead',
      model: 'claude-sonnet-4',
      inputTokens: 40_000,
      outputTokens: 10_000,
      totalTokens: 50_000,
      contextTokens: 200_000,
      channel: 'default',
      behavior: 'meeting',
      childSessionIds: ['sess-sub-1', 'sess-sub-2'],
      isActive: true,
      isSubagent: false,
      lastActivity: 1_000,
      updatedAt: 1_000,
      aborted: false,
    };
    const subSession: GatewaySessionInfo = {
      ...parentSession,
      id: 'sess-sub-1',
      key: 'agent:lead:subagent:1',
      name: 'Sub-1',
      childSessionIds: [],
      isSubagent: true,
      isActive: true,
      currentToolName: 'edit',
    };

    const gwIntent = classifyGatewaySessionIntent(parentSession, [parentSession, subSession]);
    expect(gwIntent.kind).toBe('waiting_subagents');
    expect(gwIntent.headline).toBe('Waiting on 1 active subagent');

    const cfg: AgentConfig = {
      id: 'a1',
      name: 'Builder',
      emoji: '🛠️',
      color: '#4FC3F7',
      avatar: 'robot',
    };
    const dashState: AgentDashboardState = {
      behavior: 'working',
      officeState: 'working',
      currentTask: null,
      taskHistory: [],
      tokenUsage: [],
      totalTokens: 12_000,
      contextTokens: 128_000,
      totalTasks: 2,
      lastActivity: 1_000,
      sessionLog: [],
      toolName: 'mcp__playwright__browser_snapshot',
      toolPhase: 'running',
      uptime: 600,
    };
    const dashIntent = classifyDashboardAgentIntent(cfg, dashState);
    expect(dashIntent.kind).toBe('mcp_calling');
    expect(dashIntent.mcpServer).toBe('playwright');
  });
});

// ---------------------------------------------------------------------------
// 5. Trace Store Ring-Buffer, Stuck-Loop Detection & Waterfall Summary
// ---------------------------------------------------------------------------

describe('TraceStore, Stuck-Loop Detection & Waterfall Analytics', () => {
  it('enforces bounded ring-buffer capacity while retaining running spans', () => {
    let state = createTraceStoreState(10);

    // Insert 2 running spans first
    state = startTraceSpan(state, {
      spanId: 'keep-running-1',
      agentId: 'a1',
      agentName: 'Alpha',
      kind: 'waiting_subagents',
      startedAt: 100,
      status: 'running',
    }).state;
    state = startTraceSpan(state, {
      spanId: 'keep-running-2',
      agentId: 'a2',
      agentName: 'Beta',
      kind: 'building',
      startedAt: 120,
      status: 'running',
    }).state;

    // Insert 12 completed spans (total 14 > cap 10)
    for (let i = 0; i < 12; i++) {
      state = startTraceSpan(state, {
        spanId: `done-${i}`,
        agentId: 'a1',
        agentName: 'Alpha',
        kind: 'code_reading',
        startedAt: 200 + i * 50,
        endedAt: 240 + i * 50,
        status: 'ok',
      }).state;
    }

    expect(state.spans).toHaveLength(10);
    const ids = state.spans.map((s) => s.spanId);
    expect(ids).toContain('keep-running-1');
    expect(ids).toContain('keep-running-2');
    expect(ids).not.toContain('done-0');
    expect(ids).toContain('done-11');
  });

  it('tracks live session transitions and token deltas via ingestSessionUpdate & TraceRecorder', () => {
    const recorder = new TraceRecorder(50);
    const listener = vi.fn();
    const unsubscribe = recorder.subscribe(listener);

    recorder.ingestSession(
      {
        agentId: 'coder-1',
        agentName: 'Coder',
        toolName: 'view',
        agentEventData: { path: 'src/app/page.tsx' },
        totalTokens: 1_000,
      },
      10_000,
    );
    expect(recorder.getSpans()).toHaveLength(1);
    expect(recorder.getSpans()[0].status).toBe('running');
    expect(recorder.getSpans()[0].kind).toBe('code_reading');

    // Transition to editing -> closes previous span and opens code_editing span
    recorder.ingestSession(
      {
        agentId: 'coder-1',
        agentName: 'Coder',
        toolName: 'edit',
        agentEventData: { path: 'src/app/page.tsx' },
        totalTokens: 1_650,
      },
      12_500,
    );

    const spans = recorder.getSpans();
    expect(spans).toHaveLength(2);
    expect(spans[0].status).toBe('ok');
    expect(spans[0].durationMs).toBe(2_500);
    expect(spans[0].tokensDelta).toBe(650);
    expect(spans[1].kind).toBe('code_editing');
    expect(spans[1].status).toBe('running');

    // Transition to idle -> closes editing span cleanly
    recorder.ingestSession(
      {
        agentId: 'coder-1',
        agentName: 'Coder',
        totalTokens: 2_000,
      },
      15_000,
    );
    expect(recorder.getSpans()[1].status).toBe('ok');
    expect(recorder.getSpans()[1].durationMs).toBe(2_500);
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();

    // Verify pure ingestSessionUpdate reducer immutability directly as well
    const initialPure = createTraceStoreState(20);
    const nextPure = ingestSessionUpdate(
      initialPure,
      {
        agentId: 'pure-agent',
        agentName: 'PureWorker',
        toolName: 'grep',
        agentEventData: { pattern: 'GranularActivityKind' },
        totalTokens: 400,
      },
      20_000,
    );
    expect(initialPure.spans).toHaveLength(0);
    expect(nextPure.spans).toHaveLength(1);
    expect(nextPure.spans[0].kind).toBe('code_searching');
  });

  it('detects >= 3 consecutive failing tool calls as repeated_tool_failure', () => {
    let state = createTraceStoreState(30);
    for (let i = 0; i < 3; i++) {
      state = startTraceSpan(state, {
        agentId: 'sub-qa',
        agentName: 'Verifier',
        kind: 'testing',
        toolName: 'vitest',
        target: 'src/__tests__/api.test.ts',
        startedAt: 1_000 + i * 1_000,
        endedAt: 1_800 + i * 1_000,
        status: 'error',
        errorMessage: 'AssertionError',
      }).state;
    }

    // Even when a 4th retry is currently running, the anomaly remains active
    state = startTraceSpan(state, {
      agentId: 'sub-qa',
      agentName: 'Verifier',
      kind: 'testing',
      toolName: 'vitest',
      target: 'src/__tests__/api.test.ts',
      startedAt: 4_200,
      status: 'running',
    }).state;

    const anomalies = detectLoopAnomalies(state.spans);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0].pattern).toBe('repeated_tool_failure');
    expect(anomalies[0].occurrences).toBe(3);
    expect(anomalies[0].agentId).toBe('sub-qa');
    expect(anomalies[0].spanIds).toHaveLength(4);
  });

  it('detects A -> B -> A -> B edit/test oscillation without false positives on normal sequential reads', () => {
    let state = createTraceStoreState(30);

    // Healthy agent reading 4 distinct files -> MUST NOT trigger any anomaly
    for (const file of ['a.ts', 'b.ts', 'c.ts', 'd.ts']) {
      state = startTraceSpan(state, {
        agentId: 'healthy-reader',
        agentName: 'Reader',
        kind: 'code_reading',
        toolName: 'view',
        target: `src/${file}`,
        startedAt: 100,
        endedAt: 200,
        status: 'ok',
      }).state;
    }

    // Oscillating agent cycling edit(auth.ts) -> vitest(error) -> edit(auth.ts) -> vitest(error)
    for (let cycle = 0; cycle < 2; cycle++) {
      const base = 1_000 + cycle * 2_000;
      state = startTraceSpan(state, {
        agentId: 'osc-agent',
        agentName: 'Patcher',
        kind: 'code_editing',
        toolName: 'edit',
        target: 'src/auth.ts',
        startedAt: base,
        endedAt: base + 600,
        status: 'ok',
      }).state;
      state = startTraceSpan(state, {
        agentId: 'osc-agent',
        agentName: 'Patcher',
        kind: 'testing',
        toolName: 'vitest',
        target: 'npx vitest run',
        startedAt: base + 700,
        endedAt: base + 1_500,
        status: 'error',
      }).state;
    }

    const anomalies = detectLoopAnomalies(state.spans);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0].agentId).toBe('osc-agent');
    expect(anomalies[0].pattern).toBe('target_oscillation');
    expect(anomalies[0].severity).toBe('critical');
  });

  it('detects identical_retry_storm when the exact same (tool, target) repeats >= 4x', () => {
    let state = createTraceStoreState(20);
    for (let i = 0; i < 4; i++) {
      state = startTraceSpan(state, {
        agentId: 'storm-agent',
        agentName: 'Looper',
        kind: 'code_reading',
        toolName: 'read_file',
        target: 'src/config.ts',
        startedAt: 1_000 + i * 300,
        endedAt: 1_200 + i * 300,
        status: 'ok',
      }).state;
    }

    const anomalies = detectLoopAnomalies(state.spans);
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0].pattern).toBe('identical_retry_storm');
    expect(anomalies[0].occurrences).toBe(4);
  });

  it('computes p50/p95 latency, token deltas, and batch gateway session ingestion accurately', () => {
    expect(computePercentile([100, 200, 300, 400, 1_000], 50)).toBe(300);
    expect(computePercentile([100, 200, 300, 400, 1_000], 95)).toBe(880);

    let state = createTraceStoreState(20);
    const { state: s1, span } = startTraceSpan(state, {
      agentId: 'a1',
      agentName: 'Alpha',
      kind: 'mcp_calling',
      toolName: 'mcp__github__search_code',
      mcpServer: 'github',
      startedAt: 1_000,
      tokensDelta: 500,
    });
    state = finishTraceSpan(s1, span.spanId, {
      endedAt: 2_200,
      status: 'ok',
      tokensDelta: 750,
    });

    const gwSessions: GatewaySessionInfo[] = [
      {
        id: 'gw-1',
        key: 'agent:gw:main',
        name: 'GatewayLead',
        model: 'gpt-5',
        inputTokens: 800,
        outputTokens: 400,
        totalTokens: 1_200,
        contextTokens: 128_000,
        channel: 'default',
        behavior: 'working',
        currentToolName: 'grep',
        agentEventData: { pattern: 'TraceRecorder' },
        isActive: true,
        isSubagent: false,
        lastActivity: 3_000,
        updatedAt: 3_000,
        aborted: false,
      },
    ];
    state = ingestGatewaySessions(state, gwSessions, 3_000);

    const summary = summarizeTraceWaterfall(state.spans, { referenceNow: 3_800 });
    expect(summary.totalSpans).toBe(2);
    expect(summary.runningSpans).toBe(1);
    expect(summary.okSpans).toBe(1);
    expect(summary.totalTokensDelta).toBe(750);
    expect(summary.byAgent).toHaveLength(2);
  });

  it('generates rich multi-agent demo spans and recorder state deterministically', () => {
    const spansWithLoop = generateDemoTraceSpans(undefined, {
      baseTime: 1_700_000_000_000,
      includeLoopAnomaly: true,
    });
    expect(spansWithLoop.length).toBeGreaterThanOrEqual(12);

    const recorder = createDemoTraceRecorder(undefined, {
      baseTime: 1_700_000_000_000,
      includeLoopAnomaly: true,
    });
    expect(recorder.getAnomalies()).toHaveLength(1);
    expect(recorder.getAgentAnomaly('sub-qa')?.pattern).toBe('repeated_tool_failure');
  });
});

// ---------------------------------------------------------------------------
// 6. React 19 Component Tests (LiveIntentBadge & ExecutionWaterfall)
// ---------------------------------------------------------------------------

describe('LiveIntentBadge component', () => {
  it('renders compact mode with phase dot, headline, target pill, MCP badge, elapsed timer, and loop badge', () => {
    const intent = classifyExecutionIntent({
      toolName: 'mcp__github__search_code',
      toolPhase: 'running',
      agentEventData: { query: 'ExecutionWaterfall' },
    });

    render(
      React.createElement(LiveIntentBadge, {
        intent,
        mode: 'compact',
        startedAt: 10_000,
        now: 24_500,
        loopAnomaly: {
          id: 'loop-1',
          agentId: 'sub-1',
          agentName: 'Scout',
          pattern: 'repeated_tool_failure',
          severity: 'warning',
          toolName: 'mcp__github__search_code',
          target: 'ExecutionWaterfall',
          occurrences: 3,
          spanIds: ['s1', 's2', 's3'],
          firstSeenAt: 10_000,
          lastSeenAt: 24_000,
          summary: 'Scout failed search_code 3x consecutively',
          suggestion: 'Check GitHub token scopes.',
        },
      }),
    );

    expect(screen.getByTestId('live-intent-badge')).toHaveAttribute('data-mode', 'compact');
    expect(screen.getByText('MCP github · search_code')).toBeInTheDocument();
    expect(screen.getByTestId('intent-mcp-badge')).toHaveTextContent('MCP:github');
    expect(screen.getByTestId('intent-target-pill')).toHaveTextContent('ExecutionWaterfall');
    expect(screen.getByTestId('intent-loop-warning')).toHaveTextContent('LOOP 3x');
    expect(screen.getByTestId('intent-elapsed-timer')).toHaveTextContent('15s');
  });

  it('renders expanded mode directly from raw input with confidence, legacy behavior, and timer', () => {
    render(
      React.createElement(LiveIntentBadge, {
        mode: 'expanded',
        input: {
          toolName: 'edit',
          toolPhase: 'running',
          agentEventData: { path: 'src/lib/trace-store.ts' },
        },
        startedAt: 5_000,
        now: 8_200,
      }),
    );

    const badge = screen.getByTestId('live-intent-badge');
    expect(badge).toHaveAttribute('data-mode', 'expanded');
    expect(screen.getByText('Editing Code')).toBeInTheDocument();
    expect(screen.getByText('Editing src/lib/trace-store.ts')).toBeInTheDocument();
    expect(screen.getByText('EXACT')).toBeInTheDocument();
    expect(screen.getByTestId('intent-elapsed-timer')).toHaveTextContent('3.2s');
  });
});

describe('ExecutionWaterfall component', () => {
  const baseTime = 1_760_000_000_000;
  const demoSpans = generateDemoTraceSpans(undefined, {
    baseTime,
    includeLoopAnomaly: true,
  });

  it('renders multi-agent spans, p50/p95 latency KPIs, and stuck-loop anomaly banner', () => {
    render(
      React.createElement(ExecutionWaterfall, {
        spans: demoSpans,
        now: baseTime + 10_000,
      }),
    );

    expect(screen.getByTestId('execution-waterfall')).toBeInTheDocument();
    const stats = screen.getByTestId('waterfall-latency-stats');
    expect(stats).toHaveTextContent('p50');
    expect(stats).toHaveTextContent('p95');

    const banner = screen.getByTestId('waterfall-anomaly-banner');
    expect(banner).toHaveTextContent('Repeated Tool Failure');
    expect(banner).toHaveTextContent('Verifier failed vitest 3x consecutively');
  });

  it('filters spans interactively by agent, category, and status, and resets cleanly', () => {
    render(
      React.createElement(ExecutionWaterfall, {
        spans: demoSpans,
        now: baseTime + 10_000,
      }),
    );

    // Filter to Status: Error -> only the 3 failing QA vitest spans should appear
    fireEvent.click(screen.getByRole('button', { name: 'Error' }));
    expect(screen.getByText(`3 / ${demoSpans.length} spans`)).toBeInTheDocument();

    // Combine with Category: Orchestration -> 0 matching spans -> empty state shown
    fireEvent.click(screen.getByRole('button', { name: 'Orchestration' }));
    expect(screen.getByTestId('waterfall-empty-state')).toBeInTheDocument();

    // Clear filters restores all spans
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(
      screen.getByText(`${demoSpans.length} / ${demoSpans.length} spans`),
    ).toBeInTheDocument();
  });

  it('opens the Span Inspector detail drawer on row click, jumps via Inspect Loop, and dismisses anomaly', () => {
    const onSelectSpan = vi.fn();
    const onDismissAnomaly = vi.fn();

    render(
      React.createElement(ExecutionWaterfall, {
        spans: demoSpans,
        now: baseTime + 10_000,
        onSelectSpan,
        onDismissAnomaly,
      }),
    );

    // Click "Inspect Loop" on the anomaly banner -> filters to sub-qa and opens detail drawer
    fireEvent.click(screen.getByRole('button', { name: 'Inspect Loop' }));
    const drawer = screen.getByTestId('waterfall-span-drawer');
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByText(/ECONNREFUSED/)).toBeInTheDocument();
    expect(onSelectSpan).toHaveBeenCalled();

    // Close the span detail drawer
    fireEvent.click(screen.getByRole('button', { name: 'Close span details' }));
    expect(screen.queryByTestId('waterfall-span-drawer')).not.toBeInTheDocument();

    // Dismiss the anomaly banner
    fireEvent.click(screen.getByRole('button', { name: /Dismiss anomaly for Verifier/i }));
    expect(screen.queryByTestId('waterfall-anomaly-banner')).not.toBeInTheDocument();
    expect(onDismissAnomaly).toHaveBeenCalledTimes(1);
  });
});
