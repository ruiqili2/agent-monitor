// ============================================================================
// Wave 2A Pipeline Test Suite — Multi-Runtime Gateway & useAgents Hook
//
// Validates:
// 1. `/api/gateway` graceful multi-runtime + OTLP aggregation without openclaw.json
// 2. `/api/gateway` backward-compatible `{ ok: false, sessions: [], count: 0 }` offline state
// 3. `/api/gateway` hierarchy linking & `classifyGatewaySessionIntent` semantic enrichment
// 4. `/api/gateway/events` graceful SSE stream when openclaw.json is absent
// 5. `useAgents` ScenarioSimulator integration, `autoSimulating` fallback & opt-out
// 6. `useAgents` scenario switching, pause/resume, manual step, reset, and speed controls
// 7. `useAgents` TraceRecorder span recording & stuck-loop `loopAnomalies` detection
// 8. `useAgents` SSE listener cleanup & chat message race-condition protection
// ============================================================================

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

import { GET as getGateway } from '@/app/api/gateway/route';
import { GET as getGatewayEvents } from '@/app/api/gateway/events/route';
import { useAgents } from '@/hooks/useAgents';
import {
  configureRuntimeAdapters,
  getWebhookTelemetryStore,
  resetRuntimeAdaptersConfig,
} from '@/lib/runtime-adapters';
import {
  GEN_AI_ATTRS,
  getGlobalOtlpRingBuffer,
  intAttr,
  msToUnixNano,
  OTLP_SPAN_KIND,
  OTLP_STATUS_CODE,
  strAttr,
  boolAttr,
} from '@/lib/otel-exporter';

function writeJsonl(filePath: string, rows: Array<Record<string, unknown>>): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(
    filePath,
    rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
    'utf-8',
  );
}

class MockEventSource {
  static instances: MockEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  readonly url: string;
  readyState = MockEventSource.OPEN;
  closed = false;
  listeners = new Map<string, Set<EventListener>>();
  removedListeners: Array<{ type: string; matched: boolean }> = [];

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type);
    const matched = Boolean(set?.delete(listener));
    this.removedListeners.push({ type, matched });
  }

  emit(type: string, payload: unknown): void {
    const set = this.listeners.get(type);
    if (!set) return;
    const evt = new MessageEvent(type, {
      data: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
    for (const listener of set) {
      listener(evt);
    }
  }

  close(): void {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }
}

describe('Wave 2A — Multi-Runtime /api/gateway Pipeline & useAgents Hook', () => {
  const fixedNow = new Date('2026-12-26T15:00:00.000Z').getTime();
  let tempRoot: string;
  let claudeDir: string;
  let copilotDir: string;
  let codexDir: string;

  const originalFetch = global.fetch;
  const originalEventSource = global.EventSource;
  const savedEnv: Record<string, string | undefined> = {};
  const isolatedEnvKeys = [
    'OPENCLAW_HOME',
    'OPENCLAW_STATE_DIR',
    'OPENCLAW_CONFIG_PATH',
    'CLAWDBOT_STATE_DIR',
    'CLAWDBOT_CONFIG_PATH',
    'OPENCLAW_GATEWAY_URL',
    'OPENCLAW_GATEWAY_TOKEN',
    'OPENCLAW_GATEWAY_PASSWORD',
    'CLAUDE_CODE_PROJECTS_DIR',
    'COPILOT_SESSION_STATE_DIR',
    'CODEX_SESSIONS_DIR',
    'AGENT_MONITOR_DISABLE_OPENCLAW',
    'AGENT_MONITOR_DISABLE_CLAUDE_CODE',
    'AGENT_MONITOR_DISABLE_COPILOT_CLI',
    'AGENT_MONITOR_DISABLE_CODEX',
    'AGENT_MONITOR_DISABLE_WEBHOOK',
  ];

  beforeEach(() => {
    for (const key of isolatedEnvKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    tempRoot = mkdtempSync(join(tmpdir(), 'wave2a-pipeline-test-'));
    claudeDir = join(tempRoot, 'claude-projects');
    copilotDir = join(tempRoot, 'copilot-sessions');
    codexDir = join(tempRoot, 'codex-sessions');

    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(copilotDir, { recursive: true });
    mkdirSync(codexDir, { recursive: true });

    // Point all filesystem lookups into empty temp dirs so real ~/.openclaw / ~/.copilot are untouched
    process.env.OPENCLAW_HOME = join(tempRoot, 'missing-openclaw-home');
    process.env.OPENCLAW_CONFIG_PATH = join(
      tempRoot,
      'missing-openclaw-home',
      'openclaw.json',
    );
    process.env.CLAUDE_CODE_PROJECTS_DIR = claudeDir;
    process.env.COPILOT_SESSION_STATE_DIR = copilotDir;
    process.env.CODEX_SESSIONS_DIR = codexDir;

    resetRuntimeAdaptersConfig();
    getWebhookTelemetryStore().clear();
    getGlobalOtlpRingBuffer().clear();
    MockEventSource.instances = [];
    global.EventSource = MockEventSource as unknown as typeof EventSource;
  });

  afterEach(() => {
    vi.useRealTimers();
    global.fetch = originalFetch;
    global.EventSource = originalEventSource;
    resetRuntimeAdaptersConfig();
    getWebhookTelemetryStore().clear();
    getGlobalOtlpRingBuffer().clear();

    for (const key of isolatedEnvKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }

    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore Windows temp file lock cleanup jitter
    }
  });

  // -------------------------------------------------------------------------
  // Part 1: /api/gateway & /api/gateway/events Multi-Runtime Pipeline
  // -------------------------------------------------------------------------

  it('1. returns { ok: false, sessions: [], count: 0, timestamp } (not HTTP 500) when openclaw.json is missing and zero sessions exist', async () => {
    const resp = await getGateway();
    expect(resp.status).toBe(200);

    const body = await resp.json();
    expect(body.ok).toBe(false);
    expect(body.sessions).toEqual([]);
    expect(body.count).toBe(0);
    expect(typeof body.timestamp).toBe('number');
  });

  it('2. aggregates Copilot CLI local sessions and Webhook subagent sessions when openclaw.json is missing', async () => {
    const nowIso = new Date().toISOString();
    writeJsonl(join(copilotDir, 'sess-lead-1', 'events.jsonl'), [
      {
        type: 'session.start',
        timestamp: nowIso,
        data: {
          sessionId: 'sess-lead-1',
          cwd: '/repo/agent-monitor',
          branch: 'main',
          model: 'claude-sonnet-4-5',
        },
      },
      {
        type: 'assistant.usage',
        timestamp: nowIso,
        data: { model: 'claude-sonnet-4-5', inputTokens: 4200, outputTokens: 1100 },
      },
      {
        type: 'tool.execution_start',
        timestamp: nowIso,
        data: { toolCallId: 'call-1', toolName: 'grep' },
      },
    ]);

    const webhookStore = getWebhookTelemetryStore();
    webhookStore.ingest({
      sessionId: 'farm-root',
      name: 'Crew Lead',
      framework: 'crewai',
      model: 'gpt-5.3-codex',
      eventType: 'session_start',
      behavior: 'meeting',
      inputTokens: 3000,
      outputTokens: 900,
    });
    webhookStore.ingest({
      sessionId: 'farm-worker-1',
      parentSessionId: 'farm-root',
      name: 'SQL Worker',
      framework: 'crewai',
      model: 'gpt-5.3-codex',
      eventType: 'tool_start',
      toolName: 'edit_file',
      toolPhase: 'running',
      inputTokens: 1800,
      outputTokens: 600,
    });

    const resp = await getGateway();
    expect(resp.status).toBe(200);
    const data = await resp.json();

    expect(data.ok).toBe(true);
    expect(data.count).toBe(3);

    const copilotSess = data.sessions.find((s: { id: string }) =>
      s.id.includes('sess-lead-1'),
    );
    const farmRoot = data.sessions.find(
      (s: { id: string }) => s.id === 'webhook:farm-root',
    );
    const farmWorker = data.sessions.find(
      (s: { id: string }) => s.id === 'webhook:farm-worker-1',
    );

    expect(copilotSess).toBeDefined();
    expect(copilotSess.behavior).toBe('researching');
    expect(copilotSess.statusSummary).toContain('Searching');

    expect(farmRoot).toBeDefined();
    expect(farmWorker).toBeDefined();
    expect(farmWorker.isSubagent).toBe(true);
    expect(farmWorker.parentSessionId).toBe('webhook:farm-root');
    expect(farmWorker.parentSessionKey).toBe('webhook:farm-root');
    expect(farmWorker.rootSessionId).toBe('webhook:farm-root');
    expect(farmWorker.depth).toBe(1);
    expect(farmRoot.childSessionIds).toContain('webhook:farm-worker-1');
    expect(farmRoot.depth).toBe(0);
    expect(farmRoot.statusSummary).toContain('Waiting on 1 active subagent');
  });

  it('3. collects ingested OTLP trace spans into linked coordinator & subagent sessions when openclaw.json is missing', async () => {
    const now = Date.now();
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const coordSpanId = '00f067aa0ba902b7';
    const subSpanId = 'b7ad6b7169203331';

    getGlobalOtlpRingBuffer().ingest(
      {
        resourceSpans: [
          {
            resource: {
              attributes: [strAttr('service.name', 'langgraph-prod')],
            },
            scopeSpans: [
              {
                scope: { name: 'langchain.opentelemetry' },
                spans: [
                  {
                    traceId,
                    spanId: coordSpanId,
                    name: 'agent.session Supervisor',
                    kind: OTLP_SPAN_KIND.INTERNAL,
                    startTimeUnixNano: msToUnixNano(now - 5000),
                    endTimeUnixNano: '0', // in_progress
                    attributes: [
                      strAttr(GEN_AI_ATTRS.AGENT_ID, 'lg-supervisor'),
                      strAttr(GEN_AI_ATTRS.AGENT_NAME, 'Supervisor'),
                      boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, false),
                      strAttr(GEN_AI_ATTRS.REQUEST_MODEL, 'claude-opus-4-6'),
                      intAttr(GEN_AI_ATTRS.USAGE_INPUT_TOKENS, 6400),
                      intAttr(GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS, 1600),
                    ],
                    status: { code: OTLP_STATUS_CODE.OK },
                  },
                  {
                    traceId,
                    spanId: subSpanId,
                    parentSpanId: coordSpanId,
                    name: 'subagent.session Retriever',
                    kind: OTLP_SPAN_KIND.CLIENT,
                    startTimeUnixNano: msToUnixNano(now - 3000),
                    endTimeUnixNano: '0', // in_progress
                    attributes: [
                      strAttr(GEN_AI_ATTRS.AGENT_ID, 'lg-retriever'),
                      strAttr(GEN_AI_ATTRS.AGENT_NAME, 'Retriever'),
                      boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, true),
                      strAttr(GEN_AI_ATTRS.REQUEST_MODEL, 'gpt-5.3-codex'),
                      strAttr(GEN_AI_ATTRS.TOOL_NAME, 'mcp__github__search_code'),
                      intAttr(GEN_AI_ATTRS.USAGE_INPUT_TOKENS, 2200),
                      intAttr(GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS, 700),
                    ],
                    status: { code: OTLP_STATUS_CODE.OK },
                  },
                ],
              },
            ],
          },
        ],
      },
      now,
    );

    const resp = await getGateway();
    const data = await resp.json();

    expect(data.ok).toBe(true);
    expect(data.count).toBe(2);

    const supervisor = data.sessions.find(
      (s: { id: string }) => s.id === 'lg-supervisor',
    );
    const retriever = data.sessions.find(
      (s: { id: string }) => s.id === 'lg-retriever',
    );

    expect(supervisor).toBeDefined();
    expect(retriever).toBeDefined();

    // Hierarchy check
    expect(supervisor.parentSessionId).toBeNull();
    expect(supervisor.rootSessionId).toBe('lg-supervisor');
    expect(supervisor.childSessionIds).toEqual(['lg-retriever']);
    expect(supervisor.depth).toBe(0);

    expect(retriever.isSubagent).toBe(true);
    expect(retriever.parentSessionId).toBe('lg-supervisor');
    expect(retriever.parentSessionKey).toBe(supervisor.key);
    expect(retriever.rootSessionId).toBe('lg-supervisor');
    expect(retriever.depth).toBe(1);

    // Granular MCP taxonomy check
    expect(retriever.statusSummary).toBe('MCP github · search_code');
    expect(retriever.behavior).toBe('working');
  });

  it('4. enriches OpenClaw + multi-runtime sessions via classifyGatewaySessionIntent and deduplicates overlapping IDs', async () => {
    const now = Date.now();
    configureRuntimeAdapters({
      openclawResolver: async () => ({
        source: 'openclaw',
        available: true,
        enabled: true,
        detectedPath: 'ws://127.0.0.1:18789',
        sessions: [
          {
            id: 'oc-root',
            key: 'agent:main:main',
            name: 'DuckBot',
            emoji: '🦆',
            modelProvider: 'anthropic',
            model: 'claude-opus-4-6',
            inputTokens: 12000,
            outputTokens: 3000,
            totalTokens: 15000,
            usageKnown: true,
            contextTokens: 200000,
            channel: 'openclaw',
            kind: 'direct',
            behavior: 'idle',
            chatStatus: null,
            agentStatus: null,
            agentEventData: null,
            currentToolName: null,
            currentToolPhase: null,
            parentSessionId: null,
            parentSessionKey: null,
            rootSessionId: 'oc-root',
            childSessionIds: [],
            depth: 0,
            isActive: false,
            isSubagent: false,
            lastActivity: now,
            updatedAt: now,
            aborted: false,
            runtimeSource: 'openclaw',
          },
          {
            id: 'oc-sub-test',
            key: 'agent:main:main:subagent:qa-1',
            name: 'Sub-QA',
            emoji: '🧪',
            modelProvider: 'openai',
            model: 'gpt-5.3-codex',
            inputTokens: 4500,
            outputTokens: 1200,
            totalTokens: 5700,
            usageKnown: true,
            contextTokens: 128000,
            channel: 'openclaw',
            kind: 'direct',
            behavior: 'working',
            chatStatus: null,
            agentStatus: 'tool',
            agentEventData: {
              name: 'powershell',
              phase: 'running',
              command: 'npx vitest run src/__tests__/wave2.test.ts',
            },
            currentToolName: 'powershell',
            currentToolPhase: 'running',
            parentSessionId: null,
            parentSessionKey: null,
            rootSessionId: null,
            childSessionIds: [],
            depth: 1,
            isActive: true,
            isSubagent: true,
            lastActivity: now,
            updatedAt: now,
            aborted: false,
            runtimeSource: 'openclaw',
          },
          {
            id: 'oc-sub-edit',
            key: 'agent:main:main:subagent:coder-1',
            name: 'Sub-Coder',
            emoji: '⚡',
            modelProvider: 'anthropic',
            model: 'claude-sonnet-4-5',
            inputTokens: 6000,
            outputTokens: 2400,
            totalTokens: 8400,
            usageKnown: true,
            contextTokens: 200000,
            channel: 'openclaw',
            kind: 'direct',
            behavior: 'working',
            chatStatus: null,
            agentStatus: 'tool',
            agentEventData: {
              name: 'edit_file',
              phase: 'running',
              path: 'src/hooks/useAgents.ts',
            },
            currentToolName: 'edit_file',
            currentToolPhase: 'running',
            parentSessionId: null,
            parentSessionKey: null,
            rootSessionId: null,
            childSessionIds: [],
            depth: 1,
            isActive: true,
            isSubagent: true,
            lastActivity: now,
            updatedAt: now,
            aborted: false,
            runtimeSource: 'openclaw',
          },
        ],
      }),
    });

    const resp = await getGateway();
    const data = await resp.json();

    expect(data.ok).toBe(true);
    expect(data.count).toBe(3);

    const root = data.sessions.find((s: { id: string }) => s.id === 'oc-root');
    const qaSub = data.sessions.find((s: { id: string }) => s.id === 'oc-sub-test');
    const editSub = data.sessions.find((s: { id: string }) => s.id === 'oc-sub-edit');

    // Shell command classified into `testing` -> legacyBehavior `debugging`
    expect(qaSub.behavior).toBe('debugging');
    expect(qaSub.statusSummary).toBe('Running vitest suite');
    expect(qaSub.parentSessionId).toBe('oc-root');
    expect(qaSub.parentSessionKey).toBe('agent:main:main');

    // File edit classified into `code_editing` -> headline includes compact path
    expect(editSub.behavior).toBe('working');
    expect(editSub.statusSummary).toBe('Editing src/hooks/useAgents.ts');

    // Coordinator enriched into `waiting_subagents` because 2 child subagents are active
    expect(root.childSessionIds).toEqual(
      expect.arrayContaining(['oc-sub-test', 'oc-sub-edit']),
    );
    expect(root.behavior).toBe('meeting');
    expect(root.statusSummary).toBe('Waiting on 2 active subagents');
    expect(root.isActive).toBe(true);
  });

  it('5. /api/gateway/events opens a graceful SSE stream (HTTP 200) instead of HTTP 500 when openclaw.json is missing', async () => {
    const resp = await getGatewayEvents();
    expect(resp.status).toBe(200);
    expect(resp.headers.get('Content-Type')).toBe('text/event-stream');

    const reader = resp.body!.getReader();
    const firstChunk = await reader.read();
    const text = new TextDecoder().decode(firstChunk.value);

    expect(text).toContain('event: open');
    expect(text).toContain('"openclawConfigured":false');

    await reader.cancel();
  });

  // -------------------------------------------------------------------------
  // Part 2: useAgents — ScenarioSimulator, Auto-Simulation & Playback Controls
  // -------------------------------------------------------------------------

  it('6. drives multi-agent ScenarioSimulator (not legacy 3-agent random loop) when forceDemoMode is true', () => {
    const { result, unmount } = renderHook(() => useAgents(true));

    expect(result.current.demoMode).toBe(true);
    expect(result.current.connected).toBe(false);
    expect(result.current.autoSimulating).toBe(false);
    expect(result.current.activeScenarioId).toBe('pr-swarm');

    // Multi-agent hierarchy with Lead Coordinator + 3 spawned specialist subagents at initial step
    expect(result.current.agents.length).toBeGreaterThanOrEqual(4);
    expect(result.current.agents.some((a) => a.id === 'swarm-lead' && !a.isSubagent)).toBe(true);
    expect(result.current.agents.filter((a) => a.isSubagent).length).toBeGreaterThanOrEqual(3);
    expect(result.current.agents.some((a) => a.id.startsWith('demo-'))).toBe(false);

    expect(result.current.handoffs.length).toBeGreaterThan(0);
    expect(result.current.activityFeed.length).toBeGreaterThan(0);
    expect(result.current.systemStats.totalAgents).toBe(result.current.agents.length);
    expect(result.current.traceSpans.length).toBeGreaterThan(0);

    unmount();
  });

  it('7. activates autoSimulating fallback when gateway is offline, unless explicitly disabled', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: false, sessions: [], count: 0, timestamp: fixedNow }),
    }) as unknown as typeof fetch;

    const { result: autoResult, unmount: unmountAuto } = renderHook(() => useAgents(false));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/gateway', expect.anything());
    });

    expect(autoResult.current.connected).toBe(false);
    expect(autoResult.current.demoMode).toBe(false);
    expect(autoResult.current.autoSimulating).toBe(true);
    expect(autoResult.current.agents.length).toBeGreaterThanOrEqual(4);
    expect(autoResult.current.handoffs.length).toBeGreaterThan(0);
    unmountAuto();

    // Explicit opt-out via disableAutoSimulate: true
    const { result: disabledResult, unmount: unmountDisabled } = renderHook(() =>
      useAgents(false, { disableAutoSimulate: true }),
    );

    expect(disabledResult.current.autoSimulating).toBe(false);
    expect(disabledResult.current.agents).toEqual([]);
    expect(disabledResult.current.handoffs).toEqual([]);
    expect(disabledResult.current.traceSpans).toEqual([]);
    unmountDisabled();
  });

  it('8. switches scenarios across all 4 presets via switchScenario and resets traces cleanly', () => {
    const { result, unmount } = renderHook(() =>
      useAgents({ forceDemoMode: true, initialPaused: true }),
    );

    expect(result.current.activeScenarioId).toBe('pr-swarm');

    act(() => {
      result.current.switchScenario('deep-research');
    });
    expect(result.current.activeScenarioId).toBe('deep-research');
    expect(result.current.scenarioStepInfo.stepIndex).toBe(0);
    expect(result.current.scenarioStepInfo.presetName).toContain('Research');
    expect(result.current.agents[0]?.id).toBe('lead-researcher');
    expect(result.current.traceSpans.every((s) => s.agentId === 'lead-researcher')).toBe(true);

    act(() => {
      result.current.switchScenario('hybrid-fleet');
    });
    expect(result.current.activeScenarioId).toBe('hybrid-fleet');
    expect(result.current.scenarioStepInfo.expectedPattern).toBe('hierarchical_swarm');
    expect(result.current.agents[0]?.id).toBe('opus-planner');

    // Step twice to expand Depth-2 hierarchical swarm (7 agents)
    act(() => {
      result.current.stepScenario();
      result.current.stepScenario();
    });
    expect(result.current.agents).toHaveLength(7);
    expect(result.current.agents.some((a) => (a.depth ?? 0) === 2)).toBe(true);

    unmount();
  });

  it('9. supports toggleScenarioPause, stepScenario while paused, resetScenario, and setScenarioSpeed', () => {
    vi.useFakeTimers();

    const { result, unmount } = renderHook(() =>
      useAgents({ forceDemoMode: true, initialPaused: false, initialStep: 0 }),
    );

    expect(result.current.scenarioPaused).toBe(false);
    expect(result.current.scenarioStepInfo.tick).toBe(0);

    // Auto-advance 1 tick at speed 1 (2400ms)
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(result.current.scenarioStepInfo.tick).toBe(1);

    // Pause playback -> timer must NOT advance further
    act(() => {
      result.current.toggleScenarioPause();
    });
    expect(result.current.scenarioPaused).toBe(true);

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(result.current.scenarioStepInfo.tick).toBe(1);

    // Manual step advances deterministically even while paused
    act(() => {
      result.current.stepScenario();
    });
    expect(result.current.scenarioStepInfo.tick).toBe(2);
    expect(result.current.scenarioStepInfo.stepIndex).toBe(2);

    // Reset rewinds back to step 0 while preserving paused state
    act(() => {
      result.current.resetScenario();
    });
    expect(result.current.scenarioStepInfo.tick).toBe(0);
    expect(result.current.scenarioStepInfo.stepIndex).toBe(0);
    expect(result.current.scenarioPaused).toBe(true);

    // Change speed to 2x (1200ms) and resume
    act(() => {
      result.current.setScenarioSpeed(2);
      result.current.toggleScenarioPause(false);
    });
    expect(result.current.scenarioSpeed).toBe(2);
    expect(result.current.scenarioPaused).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(result.current.scenarioStepInfo.tick).toBe(1);

    unmount();
  });

  it('10. records completed, running, and error TraceSpans across incident-warroom scenario ticks', () => {
    const { result, unmount } = renderHook(() =>
      useAgents({
        forceDemoMode: true,
        initialScenarioId: 'incident-warroom',
        initialPaused: true,
        initialStep: 0,
      }),
    );

    // Advance through steps 1, 2, 3 (step 3 triggers Root-Cause Debugger sandbox error)
    act(() => {
      result.current.stepScenario();
      result.current.stepScenario();
      result.current.stepScenario();
    });

    expect(result.current.scenarioStepInfo.stepIndex).toBe(3);
    expect(result.current.agentStates['root-debugger']?.behavior).toBe('panicking');

    const spans = result.current.traceSpans;
    expect(spans.length).toBeGreaterThanOrEqual(6);
    expect(spans.some((s) => s.status === 'ok' && s.durationMs > 0)).toBe(true);
    expect(spans.some((s) => s.status === 'running')).toBe(true);
    expect(
      spans.some((s) => s.agentId === 'root-debugger' && s.status === 'error'),
    ).toBe(true);
    expect(
      spans.some((s) => s.isSubagent && s.parentAgentId === 'incident-cmd'),
    ).toBe(true);

    unmount();
  });

  // -------------------------------------------------------------------------
  // Part 3: Live Gateway Polling, TraceRecorder Loop Anomalies, SSE & Chat Fixes
  // -------------------------------------------------------------------------

  it('11. transitions seamlessly from offline autoSimulating to live gateway sessions and records live traceSpans', async () => {
    let gatewayOnline = false;
    global.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/gateway')) {
        if (!gatewayOnline) {
          return {
            ok: true,
            json: async () => ({ ok: false, sessions: [], count: 0, timestamp: fixedNow }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            timestamp: fixedNow + 5000,
            count: 2,
            sessions: [
              {
                id: 'live-coord',
                key: 'agent:main:main',
                name: 'Live Coordinator',
                emoji: '🦉',
                modelProvider: 'anthropic',
                model: 'claude-opus-4-6',
                inputTokens: 9000,
                outputTokens: 2000,
                totalTokens: 11000,
                usageKnown: true,
                contextTokens: 200000,
                channel: 'openclaw',
                kind: 'direct',
                behavior: 'meeting',
                statusSummary: 'Waiting on 1 active subagent',
                parentSessionId: null,
                parentSessionKey: null,
                rootSessionId: 'live-coord',
                childSessionIds: ['live-worker'],
                depth: 0,
                isActive: true,
                isSubagent: false,
                lastActivity: fixedNow + 5000,
                updatedAt: fixedNow,
                aborted: false,
              },
              {
                id: 'live-worker',
                key: 'agent:main:main:subagent:w1',
                name: 'Live Worker',
                emoji: '⚡',
                modelProvider: 'openai',
                model: 'gpt-5.3-codex',
                inputTokens: 3200,
                outputTokens: 800,
                totalTokens: 4000,
                usageKnown: true,
                contextTokens: 128000,
                channel: 'openclaw',
                kind: 'direct',
                behavior: 'working',
                agentStatus: 'tool',
                currentToolName: 'edit_file',
                currentToolPhase: 'running',
                agentEventData: { name: 'edit_file', path: 'src/lib/router.ts' },
                statusSummary: 'Editing src/lib/router.ts',
                parentSessionId: 'live-coord',
                parentSessionKey: 'agent:main:main',
                rootSessionId: 'live-coord',
                childSessionIds: [],
                depth: 1,
                isActive: true,
                isSubagent: true,
                lastActivity: fixedNow + 5000,
                updatedAt: fixedNow,
                aborted: false,
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    }) as unknown as typeof fetch;

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, unmount } = renderHook(() => useAgents(false));

    await waitFor(() => {
      expect(result.current.autoSimulating).toBe(true);
    });

    // Bring live gateway online on next 5s poll
    gatewayOnline = true;
    await act(async () => {
      vi.advanceTimersByTime(5100);
    });

    await waitFor(() => {
      expect(result.current.connected).toBe(true);
    });

    expect(result.current.autoSimulating).toBe(false);
    expect(result.current.demoMode).toBe(false);
    expect(result.current.agents.map((a) => a.id)).toEqual(['live-coord', 'live-worker']);
    expect(result.current.handoffs.length).toBeGreaterThanOrEqual(1);
    expect(
      result.current.traceSpans.some(
        (s) => s.agentId === 'live-worker' && s.kind === 'code_editing',
      ),
    ).toBe(true);
    // Simulated spans do not leak into live traceSpans
    expect(result.current.traceSpans.some((s) => s.agentId === 'swarm-lead')).toBe(false);

    unmount();
  });

  it('12. detects stuck-loop anomalies via SSE tool failures and cleans up EventSource listeners on unmount', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        timestamp: fixedNow,
        count: 1,
        sessions: [
          {
            id: 'qa-bot',
            key: 'agent:qa:main',
            name: 'QA Bot',
            emoji: '🧪',
            modelProvider: 'openai',
            model: 'gpt-5.3-codex',
            inputTokens: 2000,
            outputTokens: 500,
            totalTokens: 2500,
            usageKnown: true,
            contextTokens: 128000,
            channel: 'openclaw',
            kind: 'direct',
            behavior: 'idle',
            statusSummary: 'Standing by',
            parentSessionId: null,
            parentSessionKey: null,
            rootSessionId: 'qa-bot',
            childSessionIds: [],
            depth: 0,
            isActive: false,
            isSubagent: false,
            lastActivity: fixedNow,
            updatedAt: fixedNow,
            aborted: false,
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() => useAgents(false));

    await waitFor(() => {
      expect(result.current.connected).toBe(true);
      expect(MockEventSource.instances.length).toBe(1);
    });

    const es = MockEventSource.instances[0];

    // Emit 3 consecutive failed vitest tool runs across distinct runIds
    for (let run = 1; run <= 3; run++) {
      act(() => {
        es.emit('state', {
          sessionKey: 'agent:qa:main',
          chatStatus: null,
          agentStatus: 'tool',
          agentEventData: { name: 'vitest', phase: 'running', command: 'npx vitest run' },
          behavior: 'debugging',
          agentName: 'QA Bot',
          emoji: '🧪',
          toolName: 'vitest',
          toolPhase: 'running',
          lastRunId: `run-${run}`,
        });
        es.emit('state', {
          sessionKey: 'agent:qa:main',
          chatStatus: 'error',
          agentStatus: 'error',
          agentEventData: { name: 'vitest', phase: 'error', error: 'Test failed' },
          behavior: 'panicking',
          agentName: 'QA Bot',
          emoji: '🧪',
          toolName: 'vitest',
          toolPhase: 'error',
          lastRunId: `run-${run}`,
        });
      });
    }

    expect(result.current.loopAnomalies.length).toBe(1);
    expect(result.current.loopAnomalies[0].pattern).toBe('repeated_tool_failure');
    expect(result.current.loopAnomalies[0].agentId).toBe('qa-bot');
    expect(result.current.agentStates['qa-bot']?.behavior).toBe('panicking');
    expect(result.current.agentStates['qa-bot']?.statusSummary).toContain('Loop warning');

    // Verify deterministic SSE listener removal (exact function references matched!)
    unmount();
    expect(es.closed).toBe(true);
    expect(
      es.removedListeners.some((entry) => entry.type === 'state' && entry.matched),
    ).toBe(true);
  });

  it('13. prevents chat ID collisions on same-millisecond sends and cancels pending timers on unmount', () => {
    vi.useFakeTimers();

    const { result, unmount } = renderHook(() =>
      useAgents({ forceDemoMode: true, initialPaused: true }),
    );

    const targetId = result.current.agents[0].id;

    // Send two direct messages in the exact same frozen millisecond
    act(() => {
      result.current.sendChat(targetId, 'First status check');
      result.current.sendChat(targetId, 'Second status check');
    });

    const thread = result.current.chatMessages[targetId] ?? [];
    expect(thread).toHaveLength(2);
    expect(thread[0].id).not.toBe(thread[1].id);
    expect(thread.map((m) => m.content)).toEqual([
      'First status check',
      'Second status check',
    ]);

    // Advance 650ms so simulated replies arrive cleanly without duplicates
    act(() => {
      vi.advanceTimersByTime(650);
    });
    expect(result.current.chatMessages[targetId]).toHaveLength(4);

    // Send another message and immediately unmount before timer fires -> no errors or leaked updates
    act(() => {
      result.current.sendChat(targetId, 'Message right before unmount');
    });
    unmount();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
  });

  it('14. preserves manual setBehavior overrides and clearTraces support', () => {
    const { result, unmount } = renderHook(() =>
      useAgents({ forceDemoMode: true, initialPaused: true }),
    );

    const leadId = result.current.agents[0].id;
    expect(result.current.traceSpans.length).toBeGreaterThan(0);

    act(() => {
      result.current.setBehavior(leadId, 'coffee');
    });
    expect(result.current.agentStates[leadId]?.behavior).toBe('coffee');
    expect(result.current.agentStates[leadId]?.officeState).toBe('idle');

    act(() => {
      result.current.clearTraces();
    });
    expect(result.current.traceSpans).toEqual([]);
    expect(result.current.loopAnomalies).toEqual([]);

    unmount();
  });
});
