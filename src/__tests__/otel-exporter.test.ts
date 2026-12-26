import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import type {
  ActivityEvent,
  AgentConfig,
  AgentDashboardState,
  SystemStats,
} from '@/lib/types';
import {
  GEN_AI_ATTRS,
  OTLP_SPAN_KIND,
  OTLP_STATUS_CODE,
  OtlpSpanRingBuffer,
  buildNodeOtlpSnippet,
  buildOtlpExportBundle,
  buildOtlpMetricsExport,
  buildOtlpTraceExport,
  buildPythonOtlpSnippet,
  deriveHierarchyTraceContext,
  deriveSpanId,
  deriveTraceId,
  formatTraceparent,
  getGlobalOtlpRingBuffer,
  isValidSpanId,
  isValidTraceId,
  msToUnixNano,
  otlpSummaryToAgentView,
  parseOtlpTracePayload,
  parseTraceparent,
  unixNanoToMs,
  type ExportTraceServiceRequest,
  type OtlpKeyValue,
  type OtlpSpan,
} from '@/lib/otel-exporter';
import { GET, POST, DELETE, OPTIONS } from '@/app/api/telemetry/otlp/route';
import OtlpBridgePanel from '@/components/telemetry/OtlpBridgePanel';

function findAttr(
  attrs: OtlpKeyValue[] | undefined,
  key: string,
): string | number | boolean | undefined {
  const match = attrs?.find((a) => a.key === key);
  if (!match) return undefined;
  if (match.value.stringValue !== undefined) return match.value.stringValue;
  if (match.value.boolValue !== undefined) return match.value.boolValue;
  if (match.value.intValue !== undefined) return Number(match.value.intValue);
  if (match.value.doubleValue !== undefined) return match.value.doubleValue;
  return undefined;
}

function createSampleHierarchy(): {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  events: ActivityEvent[];
  stats: SystemStats;
  now: number;
} {
  const now = 1_760_000_000_000;

  const agents: AgentConfig[] = [
    {
      id: 'coord-1',
      name: 'Atlas Coordinator',
      emoji: '🧭',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'claude-3-7-sonnet',
      modelProvider: 'anthropic',
      sessionKey: 'session:coord-1',
      isSubagent: false,
      depth: 0,
      subagentIds: ['sub-1'],
    },
    {
      id: 'sub-1',
      name: 'Scout Researcher',
      emoji: '🔎',
      color: '#66BB6A',
      avatar: 'hoodie',
      model: 'gpt-4o',
      modelProvider: 'openai',
      sessionKey: 'session:sub-1',
      isSubagent: true,
      parentId: 'coord-1',
      parentSessionKey: 'session:coord-1',
      rootId: 'coord-1',
      depth: 1,
      subagentIds: ['sub-2'],
    },
    {
      id: 'sub-2',
      name: 'Verifier Nested',
      emoji: '🧪',
      color: '#FFCA28',
      avatar: 'robot',
      model: 'gemini-2.5-pro',
      sessionKey: 'session:sub-2',
      isSubagent: true,
      parentId: 'sub-1',
      parentSessionKey: 'session:sub-1',
      rootId: 'coord-1',
      depth: 2,
    },
  ];

  const agentStates: Record<string, AgentDashboardState> = {
    'coord-1': {
      behavior: 'meeting',
      officeState: 'meeting',
      currentTask: {
        id: 'task-orchestrate',
        title: 'Coordinate Wave 1',
        status: 'active',
        startedAt: now - 30_000,
        tokenUsage: 4200,
      },
      taskHistory: [
        {
          id: 'task-plan',
          title: 'Draft execution plan',
          status: 'completed',
          startedAt: now - 90_000,
          completedAt: now - 45_000,
          tokenUsage: 1800,
        },
      ],
      tokenUsage: [{ timestamp: now, input: 3500, output: 2500, total: 6000 }],
      inputTokens: 3500,
      outputTokens: 2500,
      totalTokens: 6000,
      contextTokens: 12000,
      maxContextTokens: 200000,
      totalTasks: 2,
      lastActivity: now - 1_000,
      sessionLog: [],
      uptime: 120_000,
    },
    'sub-1': {
      behavior: 'researching',
      officeState: 'researching',
      currentTask: {
        id: 'task-otlp-spec',
        title: 'Inspect GenAI OTLP conventions',
        status: 'active',
        startedAt: now - 20_000,
      },
      taskHistory: [],
      tokenUsage: [{ timestamp: now, input: 2100, output: 900, total: 3000 }],
      inputTokens: 2100,
      outputTokens: 900,
      totalTokens: 3000,
      contextTokens: 8400,
      totalTasks: 1,
      lastActivity: now - 500,
      sessionLog: [],
      toolName: 'web_search',
      toolPhase: 'running',
      lastRunId: 'run-42',
      uptime: 45_000,
    },
    'sub-2': {
      behavior: 'panicking',
      officeState: 'waiting',
      currentTask: null,
      taskHistory: [
        {
          id: 'task-broken-build',
          title: 'Validate protobuf schema',
          status: 'failed',
          startedAt: now - 15_000,
          completedAt: now - 5_000,
          tokenUsage: 600,
        },
      ],
      tokenUsage: [{ timestamp: now, input: 400, output: 200, total: 600 }],
      totalTokens: 600,
      totalTasks: 1,
      lastActivity: now - 5_000,
      sessionLog: [],
      statusSummary: 'Schema assertion failed',
      uptime: 20_000,
    },
  };

  const events: ActivityEvent[] = [
    {
      id: 'ev-tool-1',
      agentId: 'coord-1',
      agentName: 'Atlas Coordinator',
      agentEmoji: '🧭',
      type: 'tool_call',
      message: 'delegate_subagent("sub-1")',
      timestamp: now - 25_000,
    },
    {
      id: 'ev-state-1',
      agentId: 'coord-1',
      agentName: 'Atlas Coordinator',
      agentEmoji: '🧭',
      type: 'state_change',
      message: 'Entered meeting room',
      timestamp: now - 28_000,
    },
  ];

  const stats: SystemStats = {
    totalAgents: 3,
    mainAgents: 1,
    subAgents: 2,
    activeAgents: 2,
    totalTokens: 9600,
    totalTasks: 4,
    completedTasks: 1,
    failedTasks: 1,
    uptime: 120,
    connected: true,
  };

  return { agents, agentStates, events, stats, now };
}

describe('W3C TraceContext & Deterministic Hex ID Derivation', () => {
  it('derives deterministic, valid 32-hex W3C traceIds and preserves already-valid traceIds', () => {
    const t1 = deriveTraceId('session:coord-1');
    const t2 = deriveTraceId('session:coord-1');
    const t3 = deriveTraceId('session:coord-2');

    expect(t1).toBe(t2);
    expect(t1).not.toBe(t3);
    expect(isValidTraceId(t1)).toBe(true);
    expect(t1).toMatch(/^[0-9a-f]{32}$/);

    const existingUpper = '4BF92F3577B34DA6A3CE929D0E0E4736';
    expect(deriveTraceId(existingUpper)).toBe(existingUpper.toLowerCase());
    expect(isValidTraceId('00000000000000000000000000000000')).toBe(false);
    expect(isValidTraceId('short')).toBe(false);
  });

  it('derives deterministic, valid 16-hex W3C spanIds across namespaces without collisions', () => {
    const sSession = deriveSpanId('session:sub-1', 'session');
    const sSessionRepeat = deriveSpanId('session:sub-1', 'session');
    const sTask = deriveSpanId('session:sub-1', 'task');

    expect(sSession).toBe(sSessionRepeat);
    expect(sSession).not.toBe(sTask);
    expect(isValidSpanId(sSession)).toBe(true);
    expect(sSession).toMatch(/^[0-9a-f]{16}$/);

    const rawSpan = '00F067AA0BA902B7';
    expect(deriveSpanId(rawSpan)).toBe(rawSpan.toLowerCase());
    expect(isValidSpanId('0000000000000000')).toBe(false);
  });

  it('formats and parses W3C traceparent headers accurately and rejects malformed headers', () => {
    const traceId = deriveTraceId('root-abc');
    const spanId = deriveSpanId('span-xyz', 'session');
    const header = formatTraceparent(traceId, spanId, true);

    expect(header).toBe(`00-${traceId}-${spanId}-01`);
    const parsed = parseTraceparent(header);
    expect(parsed).toEqual({
      version: '00',
      traceId,
      spanId,
      traceFlags: '01',
      sampled: true,
    });

    const unsampled = parseTraceparent(formatTraceparent(traceId, spanId, false));
    expect(unsampled?.sampled).toBe(false);
    expect(unsampled?.traceFlags).toBe('00');

    expect(parseTraceparent('ff-' + traceId + '-' + spanId + '-01')).toBeNull();
    expect(parseTraceparent('00-00000000000000000000000000000000-' + spanId + '-01')).toBeNull();
    expect(parseTraceparent('invalid-header')).toBeNull();
  });

  it('links Coordinator -> Subagent -> Task -> Tool Call in deriveHierarchyTraceContext', () => {
    const coordCtx = deriveHierarchyTraceContext({
      rootSessionId: 'session:coord-1',
      sessionId: 'session:coord-1',
    });
    const subToolCtx = deriveHierarchyTraceContext({
      rootSessionId: 'session:coord-1',
      sessionId: 'session:sub-1',
      parentSessionId: 'session:coord-1',
      taskId: 'task-99',
      toolCallId: 'call-web-search',
    });

    expect(subToolCtx.traceId).toBe(coordCtx.traceId);
    expect(subToolCtx.parentSessionSpanId).toBe(coordCtx.sessionSpanId);
    expect(subToolCtx.taskSpanId).toBeTruthy();
    expect(subToolCtx.toolSpanId).toBeTruthy();
    expect(subToolCtx.activeParentSpanId).toBe(subToolCtx.taskSpanId);
    expect(subToolCtx.traceparent).toBe(`00-${coordCtx.traceId}-${subToolCtx.toolSpanId}-01`);
  });

  it('converts timestamps between milliseconds and OTLP Unix nanoseconds reliably', () => {
    const ms = 1_760_000_123_456;
    const nano = msToUnixNano(ms);
    expect(nano).toBe('1760000123456000000');
    expect(unixNanoToMs(nano)).toBe(ms);
    expect(unixNanoToMs(Number(nano))).toBe(ms);
    expect(unixNanoToMs(undefined)).toBe(0);
    expect(msToUnixNano(-50)).toBe('0');
  });
});

describe('Outbound OTLP/JSON Trace & Metrics Export', () => {
  it('emits a unified distributed trace tree across Coordinator -> Subagent -> Nested Subagent -> Task -> Tool Call', () => {
    const { agents, agentStates, events, now } = createSampleHierarchy();
    const exported = buildOtlpTraceExport({ agents, agentStates, events, now });

    expect(exported.resourceSpans).toHaveLength(1);
    const spans = exported.resourceSpans[0].scopeSpans[0].spans;
    expect(spans.length).toBeGreaterThanOrEqual(8);

    const expectedTraceId = deriveTraceId('session:coord-1');
    for (const span of spans) {
      expect(span.traceId).toBe(expectedTraceId);
      expect(isValidSpanId(span.spanId)).toBe(true);
    }

    const byName = new Map<string, OtlpSpan>(spans.map((s) => [s.name, s]));
    const coordSpan = byName.get('agent.session Atlas Coordinator')!;
    const sub1Span = byName.get('subagent.session Scout Researcher')!;
    const sub2Span = byName.get('subagent.session Verifier Nested')!;
    const sub1TaskSpan = byName.get('agent.task Inspect GenAI OTLP conventions')!;
    const sub1ToolSpan = byName.get('execute_tool web_search')!;

    expect(coordSpan.parentSpanId).toBeUndefined();
    expect(sub1Span.parentSpanId).toBe(coordSpan.spanId);
    expect(sub2Span.parentSpanId).toBe(sub1Span.spanId);
    expect(sub1TaskSpan.parentSpanId).toBe(sub1Span.spanId);
    expect(sub1ToolSpan.parentSpanId).toBe(sub1TaskSpan.spanId);
    expect(sub1ToolSpan.kind).toBe(OTLP_SPAN_KIND.CLIENT);
  });

  it('populates GenAI Semantic Conventions on agent, subagent, and tool spans', () => {
    const { agents, agentStates, events, now } = createSampleHierarchy();
    const exported = buildOtlpTraceExport({ agents, agentStates, events, now });
    const spans = exported.resourceSpans[0].scopeSpans[0].spans;

    const coordSpan = spans.find((s) => s.name === 'agent.session Atlas Coordinator')!;
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.SYSTEM)).toBe('anthropic');
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.REQUEST_MODEL)).toBe('claude-3-7-sonnet');
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.USAGE_INPUT_TOKENS)).toBe(3500);
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS)).toBe(2500);
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.AGENT_ID)).toBe('coord-1');
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.AGENT_NAME)).toBe('Atlas Coordinator');
    expect(findAttr(coordSpan.attributes, GEN_AI_ATTRS.AGENT_IS_SUBAGENT)).toBe(false);

    const sub1Span = spans.find((s) => s.name === 'subagent.session Scout Researcher')!;
    expect(findAttr(sub1Span.attributes, GEN_AI_ATTRS.SYSTEM)).toBe('openai');
    expect(findAttr(sub1Span.attributes, GEN_AI_ATTRS.AGENT_IS_SUBAGENT)).toBe(true);
    expect(findAttr(sub1Span.attributes, GEN_AI_ATTRS.TOOL_NAME)).toBe('web_search');

    const delegatedToolSpan = spans.find((s) => s.name === 'execute_tool delegate_subagent')!;
    expect(delegatedToolSpan).toBeDefined();
    expect(findAttr(delegatedToolSpan.attributes, GEN_AI_ATTRS.TOOL_NAME)).toBe('delegate_subagent');
  });

  it('records OTLP ERROR status codes for panicking/crashed agents and failed tasks', () => {
    const { agents, agentStates, events, now } = createSampleHierarchy();
    const exported = buildOtlpTraceExport({ agents, agentStates, events, now });
    const spans = exported.resourceSpans[0].scopeSpans[0].spans;

    const sub2Span = spans.find((s) => s.name === 'subagent.session Verifier Nested')!;
    expect(sub2Span.status?.code).toBe(OTLP_STATUS_CODE.ERROR);
    expect(sub2Span.status?.message).toContain('Schema assertion failed');
    // Inferred vertex_ai from gemini-2.5-pro when modelProvider is omitted
    expect(findAttr(sub2Span.attributes, GEN_AI_ATTRS.SYSTEM)).toBe('vertex_ai');

    const failedTaskSpan = spans.find((s) => s.name === 'agent.task Validate protobuf schema')!;
    expect(failedTaskSpan.status?.code).toBe(OTLP_STATUS_CODE.ERROR);

    const coordSpan = spans.find((s) => s.name === 'agent.session Atlas Coordinator')!;
    expect(coordSpan.status?.code).toBe(OTLP_STATUS_CODE.OK);
    expect(coordSpan.events).toHaveLength(1);
    expect(coordSpan.events?.[0].name).toBe('state_change');
  });

  it('emits standard OTLP ExportMetricsServiceRequest with GenAI token, active_count, task, and context metrics', () => {
    const { agents, agentStates, stats, now } = createSampleHierarchy();
    const metricsReq = buildOtlpMetricsExport({ agents, agentStates, stats, now });

    expect(metricsReq.resourceMetrics).toHaveLength(1);
    const metrics = metricsReq.resourceMetrics[0].scopeMetrics[0].metrics;
    const metricNames = metrics.map((m) => m.name);

    expect(metricNames).toContain('gen_ai.client.token.usage');
    expect(metricNames).toContain('gen_ai.agent.active_count');
    expect(metricNames).toContain('gen_ai.agent.task.count');
    expect(metricNames).toContain('gen_ai.agent.context.tokens');

    const tokenMetric = metrics.find((m) => m.name === 'gen_ai.client.token.usage')!;
    expect(tokenMetric.sum?.isMonotonic).toBe(true);
    expect(tokenMetric.sum?.aggregationTemporality).toBe(2);
    expect(tokenMetric.sum?.dataPoints).toHaveLength(6); // 3 agents * (input + output)

    const coordInputDp = tokenMetric.sum?.dataPoints.find(
      (dp) =>
        findAttr(dp.attributes, GEN_AI_ATTRS.AGENT_ID) === 'coord-1' &&
        findAttr(dp.attributes, GEN_AI_ATTRS.TOKEN_TYPE) === 'input',
    );
    expect(coordInputDp?.asInt).toBe('3500');
  });

  it('builds a unified OTLP export bundle combining local traces, metrics, and additional buffered spans', () => {
    const { agents, agentStates, events, stats, now } = createSampleHierarchy();
    const extraResourceSpan = buildOtlpTraceExport({
      agents: [
        {
          id: 'ext-1',
          name: 'External Crew',
          emoji: '🚣',
          color: '#4FC3F7',
          avatar: 'robot',
          sessionKey: 'ext:crew:1',
        },
      ],
      now,
    }).resourceSpans;

    const bundle = buildOtlpExportBundle({
      agents,
      agentStates,
      events,
      stats,
      additionalResourceSpans: extraResourceSpan,
      now,
    });

    expect(bundle.exportedAt).toBe(now);
    expect(bundle.resourceSpans).toHaveLength(2);
    expect(bundle.resourceMetrics).toHaveLength(1);
    expect(bundle.summary.traceCount).toBe(2);
    expect(bundle.summary.agentCount).toBe(3);
    expect(bundle.summary.subagentCount).toBe(2);
    expect(bundle.summary.metricCount).toBe(4);
  });
});

describe('Inbound OTLP/JSON Parser Across External Multi-Agent Frameworks', () => {
  it('parses LangGraph + OpenInference traces, ignores __start__/__end__, and rolls up child LLM & tool spans', () => {
    const traceId = deriveTraceId('langgraph-run-1');
    const agentSpanId = deriveSpanId('lg-research-node', 'span');
    const llmSpanId = deriveSpanId('lg-llm-call', 'span');
    const toolSpanId = deriveSpanId('lg-tool-call', 'span');

    const payload: ExportTraceServiceRequest = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: 'langgraph-prod' } },
              { key: 'telemetry.sdk.language', value: { stringValue: 'python' } },
            ],
          },
          scopeSpans: [
            {
              scope: { name: 'openinference.instrumentation.langchain', version: '0.1.0' },
              spans: [
                {
                  traceId,
                  spanId: deriveSpanId('start-node', 'span'),
                  name: '__start__',
                  startTimeUnixNano: msToUnixNano(1000),
                  endTimeUnixNano: msToUnixNano(1010),
                  attributes: [{ key: 'langgraph.node', value: { stringValue: '__start__' } }],
                },
                {
                  traceId,
                  spanId: agentSpanId,
                  name: 'research_agent',
                  startTimeUnixNano: msToUnixNano(1020),
                  endTimeUnixNano: msToUnixNano(2500),
                  attributes: [
                    { key: 'langgraph.node', value: { stringValue: 'research_agent' } },
                    { key: 'openinference.span.kind', value: { stringValue: 'AGENT' } },
                  ],
                },
                {
                  traceId,
                  spanId: llmSpanId,
                  parentSpanId: agentSpanId,
                  name: 'ChatOpenAI',
                  startTimeUnixNano: msToUnixNano(1100),
                  endTimeUnixNano: msToUnixNano(1800),
                  attributes: [
                    { key: 'llm.model_name', value: { stringValue: 'gpt-4.1' } },
                    { key: 'llm.token_count.prompt', value: { intValue: '1250' } },
                    { key: 'llm.token_count.completion', value: { intValue: '450' } },
                  ],
                },
                {
                  traceId,
                  spanId: toolSpanId,
                  parentSpanId: agentSpanId,
                  name: 'tavily_search',
                  startTimeUnixNano: msToUnixNano(1850),
                  endTimeUnixNano: msToUnixNano(2400),
                  attributes: [
                    { key: 'openinference.span.kind', value: { stringValue: 'TOOL' } },
                    { key: 'tool.name', value: { stringValue: 'tavily_search' } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const sessions = parseOtlpTracePayload(payload);
    expect(sessions).toHaveLength(1);
    const s = sessions[0];
    expect(s.name).toBe('research_agent');
    expect(s.framework).toBe('langgraph');
    expect(s.sdkLanguage).toBe('python');
    expect(s.model).toBe('gpt-4.1');
    expect(s.inputTokens).toBe(1250);
    expect(s.outputTokens).toBe(450);
    expect(s.totalTokens).toBe(1700);
    expect(s.toolCalls).toEqual(['tavily_search']);
    expect(s.behavior).toBe('researching');
    expect(s.isSubagent).toBe(false);
  });

  it('reconstructs Coordinator -> Subagent hierarchy from CrewAI / span parent chains even across intermediate router spans', () => {
    const traceId = deriveTraceId('crewai-flow-99');
    const managerSpanId = deriveSpanId('crew-manager', 'span');
    const routerSpanId = deriveSpanId('delegation-chain', 'span');
    const writerSpanId = deriveSpanId('crew-writer', 'span');

    const payload: ExportTraceServiceRequest = {
      resourceSpans: [
        {
          resource: {
            attributes: [{ key: 'service.name', value: { stringValue: 'content-crew' } }],
          },
          scopeSpans: [
            {
              scope: { name: 'openinference.instrumentation.crewai' },
              spans: [
                {
                  traceId,
                  spanId: managerSpanId,
                  name: 'Crew Manager',
                  startTimeUnixNano: msToUnixNano(5000),
                  endTimeUnixNano: msToUnixNano(9000),
                  attributes: [
                    { key: 'crewai.agent.id', value: { stringValue: 'crew-mgr' } },
                    { key: 'crewai.agent.role', value: { stringValue: 'Lead Editor' } },
                    { key: GEN_AI_ATTRS.REQUEST_MODEL, value: { stringValue: 'claude-3-7-sonnet' } },
                    { key: GEN_AI_ATTRS.USAGE_INPUT_TOKENS, value: { intValue: 800 } },
                    { key: GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS, value: { intValue: 300 } },
                  ],
                },
                {
                  traceId,
                  spanId: routerSpanId,
                  parentSpanId: managerSpanId,
                  name: 'DelegateWorkTool',
                  startTimeUnixNano: msToUnixNano(5500),
                  endTimeUnixNano: msToUnixNano(8500),
                  attributes: [{ key: 'openinference.span.kind', value: { stringValue: 'CHAIN' } }],
                },
                {
                  traceId,
                  spanId: writerSpanId,
                  parentSpanId: routerSpanId,
                  name: 'Technical Writer',
                  startTimeUnixNano: msToUnixNano(5600),
                  endTimeUnixNano: msToUnixNano(8400),
                  attributes: [
                    { key: 'crewai.agent.id', value: { stringValue: 'crew-writer' } },
                    { key: 'crewai.agent.role', value: { stringValue: 'Technical Writer' } },
                    { key: GEN_AI_ATTRS.REQUEST_MODEL, value: { stringValue: 'gpt-4o-mini' } },
                    { key: GEN_AI_ATTRS.USAGE_INPUT_TOKENS, value: { intValue: 1500 } },
                    { key: GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS, value: { intValue: 950 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const sessions = parseOtlpTracePayload(payload);
    expect(sessions).toHaveLength(2);

    const manager = sessions.find((s) => s.id === 'crew-mgr')!;
    const writer = sessions.find((s) => s.id === 'crew-writer')!;

    expect(manager.framework).toBe('crewai');
    expect(manager.isSubagent).toBe(false);
    expect(manager.depth).toBe(0);
    expect(manager.childSessionIds).toEqual(['crew-writer']);

    expect(writer.isSubagent).toBe(true);
    expect(writer.parentSessionId).toBe('crew-mgr');
    expect(writer.rootSessionId).toBe('crew-mgr');
    expect(writer.depth).toBe(1);
    expect(writer.totalTokens).toBe(2450);
  });

  it('normalizes AutoGen, OpenAI Agents SDK, and Semantic Kernel spans and maps error statuses to panicking', () => {
    const payload: ExportTraceServiceRequest = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'autogen-swarm' } }] },
          scopeSpans: [
            {
              scope: { name: 'autogen_core' },
              spans: [
                {
                  traceId: deriveTraceId('t-autogen'),
                  spanId: deriveSpanId('s-autogen'),
                  name: 'groupchat_turn',
                  startTimeUnixNano: msToUnixNano(1000),
                  endTimeUnixNano: msToUnixNano(2000),
                  attributes: [
                    { key: 'autogen.agent.name', value: { stringValue: 'CoderAgent' } },
                    { key: 'gen_ai.usage.prompt_tokens', value: { intValue: 400 } },
                    { key: 'gen_ai.usage.completion_tokens', value: { intValue: 250 } },
                  ],
                },
              ],
            },
          ],
        },
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'sk-service' } }] },
          scopeSpans: [
            {
              scope: { name: 'microsoft.semantic_kernel.diagnostics' },
              spans: [
                {
                  traceId: deriveTraceId('t-sk'),
                  spanId: deriveSpanId('s-sk'),
                  name: 'KernelAgent.Invoke',
                  startTimeUnixNano: msToUnixNano(3000),
                  endTimeUnixNano: msToUnixNano(4000),
                  status: { code: 'STATUS_CODE_ERROR', message: 'RateLimitError' },
                  attributes: [
                    { key: 'semantic_kernel.agent.name', value: { stringValue: 'PlannerKernel' } },
                  ],
                },
              ],
            },
          ],
        },
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'oai-agents-app' } }] },
          scopeSpans: [
            {
              scope: { name: 'openai.agents' },
              spans: [
                {
                  traceId: deriveTraceId('t-oai'),
                  spanId: deriveSpanId('s-oai'),
                  name: 'Agent: TriageAgent',
                  startTimeUnixNano: msToUnixNano(5000),
                  endTimeUnixNano: '0',
                  attributes: [
                    { key: 'ai.model.id', value: { stringValue: 'o3-mini' } },
                    { key: 'ai.usage.promptTokens', value: { intValue: 300 } },
                    { key: 'ai.usage.completionTokens', value: { intValue: 120 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const sessions = parseOtlpTracePayload(payload, { now: 6000 });
    expect(sessions).toHaveLength(3);

    const autogen = sessions.find((s) => s.name === 'CoderAgent')!;
    expect(autogen.framework).toBe('autogen');
    expect(autogen.behavior).toBe('meeting');
    expect(autogen.totalTokens).toBe(650);

    const sk = sessions.find((s) => s.name === 'PlannerKernel')!;
    expect(sk.framework).toBe('semantic-kernel');
    expect(sk.status).toBe('error');
    expect(sk.behavior).toBe('panicking');

    const oai = sessions.find((s) => s.name === 'TriageAgent')!;
    expect(oai.framework).toBe('openai-agents');
    expect(oai.status).toBe('in_progress');
    expect(oai.behavior).toBe('working');
    expect(oai.model).toBe('o3-mini');
    expect(oai.totalTokens).toBe(420);
  });

  it('supports generic OTel traces without GenAI attributes via service.name fallback', () => {
    const payload: ExportTraceServiceRequest = {
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'billing-worker' } }] },
          scopeSpans: [
            {
              scope: { name: 'custom-tracer' },
              spans: [
                {
                  traceId: deriveTraceId('generic-1'),
                  spanId: deriveSpanId('generic-root'),
                  name: 'POST /reconcile',
                  startTimeUnixNano: msToUnixNano(1000),
                  endTimeUnixNano: msToUnixNano(1400),
                },
              ],
            },
          ],
        },
      ],
    };

    const sessions = parseOtlpTracePayload(payload);
    expect(sessions).toHaveLength(1);
    expect(sessions[0].name).toBe('billing-worker');
    expect(sessions[0].framework).toBe('generic-otlp');
  });

  it('round-trips AgentMonitor OTLP export back into normalized summaries and AgentConfig views', () => {
    const { agents, agentStates, events, now } = createSampleHierarchy();
    const exported = buildOtlpTraceExport({ agents, agentStates, events, now });
    const roundTripped = parseOtlpTracePayload(exported, { now });

    expect(roundTripped).toHaveLength(3);
    const coord = roundTripped.find((s) => s.id === 'coord-1')!;
    const sub1 = roundTripped.find((s) => s.id === 'sub-1')!;
    const sub2 = roundTripped.find((s) => s.id === 'sub-2')!;

    expect(coord.isSubagent).toBe(false);
    expect(coord.totalTokens).toBe(6000);
    expect(sub1.isSubagent).toBe(true);
    expect(sub1.parentSessionId).toBe('coord-1');
    expect(sub2.parentSessionId).toBe('sub-1');
    expect(sub2.depth).toBe(2);
    expect(sub2.behavior).toBe('panicking');

    const view = otlpSummaryToAgentView(sub1);
    expect(view.agent.id).toBe('sub-1');
    expect(view.agent.isSubagent).toBe(true);
    expect(view.agent.parentId).toBe('coord-1');
    expect(view.state.totalTokens).toBe(3000);
    expect(view.gatewaySession.parentSessionId).toBe('coord-1');
  });
});

describe('OtlpSpanRingBuffer & /api/telemetry/otlp Route Handlers', () => {
  beforeEach(() => {
    getGlobalOtlpRingBuffer().clear();
  });

  it('enforces bounded FIFO eviction when ring buffer exceeds maxSpans capacity', () => {
    const ring = new OtlpSpanRingBuffer(3);
    const makeSpan = (idx: number): ExportTraceServiceRequest => ({
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: `svc-${idx}` } }] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId: deriveTraceId(`trace-${idx}`),
                  spanId: deriveSpanId(`span-${idx}`),
                  name: `op-${idx}`,
                  startTimeUnixNano: msToUnixNano(1000 + idx),
                  endTimeUnixNano: msToUnixNano(2000 + idx),
                },
              ],
            },
          ],
        },
      ],
    });

    for (let i = 1; i <= 5; i++) {
      ring.ingest(makeSpan(i), 3000 + i);
    }

    const stats = ring.getStats();
    expect(stats.bufferedSpans).toBe(3);
    expect(stats.maxSpans).toBe(3);
    expect(stats.evictedSpans).toBe(2);
    expect(stats.totalSpansReceived).toBe(5);
    expect(stats.activeTraces).toBe(3);

    const sessions = ring.getSessions();
    expect(sessions.map((s) => s.name).sort()).toEqual(['svc-3', 'svc-4', 'svc-5']);
  });

  it('POST /api/telemetry/otlp ingests valid OTLP spans and returns normalized sessions', async () => {
    const { agents, agentStates, events, now } = createSampleHierarchy();
    const traceReq = buildOtlpTraceExport({ agents, agentStates, events, now });

    const req = new Request('http://localhost:3000/api/telemetry/otlp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(traceReq),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.partialSuccess).toEqual({});
    expect(body.ingestedSpans).toBeGreaterThanOrEqual(8);
    expect(body.activeSessions).toBe(3);
    expect(body.buffer.bufferedSpans).toBe(body.ingestedSpans);
  });

  it('POST /api/telemetry/otlp returns 400 on invalid JSON or missing resourceSpans and reports partialSuccess on malformed entries', async () => {
    const badJsonRes = await POST(
      new Request('http://localhost:3000/api/telemetry/otlp', {
        method: 'POST',
        body: '{not-valid-json',
      }),
    );
    expect(badJsonRes.status).toBe(400);

    const missingFieldRes = await POST(
      new Request('http://localhost:3000/api/telemetry/otlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hello: 'world' }),
      }),
    );
    expect(missingFieldRes.status).toBe(400);

    const mixedRes = await POST(
      new Request('http://localhost:3000/api/telemetry/otlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceSpans: [
            {
              scopeSpans: [
                {
                  spans: [
                    {}, // malformed empty span
                    {
                      traceId: deriveTraceId('ok-trace'),
                      spanId: deriveSpanId('ok-span'),
                      name: 'valid-span',
                      startTimeUnixNano: msToUnixNano(1000),
                      endTimeUnixNano: msToUnixNano(2000),
                    },
                  ],
                },
              ],
            },
          ],
        }),
      }),
    );
    expect(mixedRes.status).toBe(200);
    const mixedBody = await mixedRes.json();
    expect(mixedBody.ingestedSpans).toBe(1);
    expect(mixedBody.rejectedSpans).toBe(1);
    expect(mixedBody.partialSuccess.rejectedSpans).toBe('1');
  });

  it('GET /api/telemetry/otlp retrieves sessions, supports traceId filtering, and exports downloadable OTLP JSON bundles', async () => {
    const { agents, agentStates, now } = createSampleHierarchy();
    const traceReq = buildOtlpTraceExport({ agents, agentStates, now });
    await POST(
      new Request('http://localhost:3000/api/telemetry/otlp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(traceReq),
      }),
    );

    const listRes = await GET(new Request('http://localhost:3000/api/telemetry/otlp'));
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.ok).toBe(true);
    expect(listBody.count).toBe(3);

    const unknownTraceRes = await GET(
      new Request(`http://localhost:3000/api/telemetry/otlp?traceId=${deriveTraceId('non-existent')}`),
    );
    const unknownBody = await unknownTraceRes.json();
    expect(unknownBody.count).toBe(0);

    const exportRes = await GET(
      new Request('http://localhost:3000/api/telemetry/otlp?format=otlp&download=1'),
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('Content-Disposition')).toContain('attachment; filename="agent-monitor-otlp-traces-');
    const exportBundle = await exportRes.json();
    expect(Array.isArray(exportBundle.resourceSpans)).toBe(true);
    expect(Array.isArray(exportBundle.resourceMetrics)).toBe(true);
  });

  it('DELETE and OPTIONS /api/telemetry/otlp clear ring buffer and expose CORS headers', async () => {
    const optRes = await OPTIONS();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    getGlobalOtlpRingBuffer().ingest(
      buildOtlpTraceExport({ agents: createSampleHierarchy().agents }),
    );
    expect(getGlobalOtlpRingBuffer().getStats().bufferedSpans).toBeGreaterThan(0);

    const delRes = await DELETE();
    const delBody = await delRes.json();
    expect(delBody.ok).toBe(true);
    expect(delBody.cleared).toBe(true);
    expect(delBody.buffer.bufferedSpans).toBe(0);
  });
});

describe('OtlpBridgePanel UI Component & SDK Snippets', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    getGlobalOtlpRingBuffer().clear();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
      const fullUrl = urlStr.startsWith('http') ? urlStr : `http://localhost:3000${urlStr}`;
      const req = new Request(fullUrl, init);
      if (req.method === 'POST') return POST(req);
      if (req.method === 'DELETE') return DELETE();
      return GET(req);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('generates ready-to-paste Python and Node.js OpenTelemetry exporter snippets with CSRF Origin header', () => {
    const py = buildPythonOtlpSnippet('http://localhost:3000/');
    const node = buildNodeOtlpSnippet('http://localhost:3000/');

    expect(py).toContain('OTLPSpanExporter');
    expect(py).toContain('http://localhost:3000/api/telemetry/otlp');
    expect(py).toContain('"Origin": "http://localhost:3000"');

    expect(node).toContain('OTLPTraceExporter');
    expect(node).toContain("url: 'http://localhost:3000/api/telemetry/otlp'");
    expect(node).toContain("Origin: 'http://localhost:3000'");
  });

  it('renders live OTLP endpoint config, backend badges, and switches between Python and Node snippets', async () => {
    const { agents, agentStates } = createSampleHierarchy();
    render(
      React.createElement(OtlpBridgePanel, {
        agents,
        agentStates,
        endpointBaseUrl: 'http://localhost:3000',
        pollIntervalMs: 0,
      }),
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalled();
    });

    expect(screen.getByTestId('otlp-endpoint-url')).toHaveTextContent(
      'POST http://localhost:3000/api/telemetry/otlp',
    );
    expect(screen.getByText('Grafana Tempo')).toBeInTheDocument();
    expect(screen.getByText('Arize Phoenix')).toBeInTheDocument();
    expect(screen.getByText('Langfuse')).toBeInTheDocument();

    expect(screen.getByTestId('otlp-exporter-snippet')).toHaveTextContent('OTLPSpanExporter');

    fireEvent.click(screen.getByTestId('snippet-tab-node'));
    expect(screen.getByTestId('otlp-exporter-snippet')).toHaveTextContent('OTLPTraceExporter');

    fireEvent.click(screen.getByTestId('snippet-tab-python'));
    expect(screen.getByTestId('otlp-exporter-snippet')).toHaveTextContent('from opentelemetry import trace');
  });

  it('ingests a loopback trace when Send Test Trace is clicked and updates live span & session counters', async () => {
    const onSessionsIngested = vi.fn();
    render(
      React.createElement(OtlpBridgePanel, {
        endpointBaseUrl: 'http://localhost:3000',
        pollIntervalMs: 0,
        onSessionsIngested,
      }),
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalled();
    });
    expect(screen.getByTestId('otlp-ingested-spans')).toHaveTextContent('0');

    fireEvent.click(screen.getByTestId('send-test-otlp'));

    await waitFor(() => {
      expect(screen.getByTestId('otlp-ingested-spans')).toHaveTextContent('2');
    });
    expect(screen.getByTestId('otlp-session-count')).toHaveTextContent('2');
    expect(screen.getByTestId('otlp-status-notice')).toHaveTextContent('Ingested 2 W3C OTLP spans');
    expect(onSessionsIngested).toHaveBeenCalled();
  });

  it('exports and downloads a valid OTLP Trace & Metrics JSON bundle on 1-click Download', async () => {
    const { agents, agentStates, events, stats } = createSampleHierarchy();
    const onDownloadBundle = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(
      React.createElement(OtlpBridgePanel, {
        agents,
        agentStates,
        events,
        stats,
        endpointBaseUrl: 'http://localhost:3000',
        pollIntervalMs: 0,
        onDownloadBundle,
      }),
    );

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByTestId('download-otlp-json'));

    await waitFor(() => {
      expect(onDownloadBundle).toHaveBeenCalledTimes(1);
    });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    const exportedBundle = onDownloadBundle.mock.calls[0][0];
    expect(exportedBundle.resourceSpans).toHaveLength(1);
    expect(exportedBundle.resourceMetrics).toHaveLength(1);
    expect(exportedBundle.summary.agentCount).toBe(3);
    expect(exportedBundle.summary.subagentCount).toBe(2);
    expect(screen.getByTestId('otlp-status-notice')).toHaveTextContent('Exported');
  });
});
