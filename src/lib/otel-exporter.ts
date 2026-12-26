// ============================================================================
// OpenTelemetry W3C / OTLP Bidirectional Trace & Metrics Bridge
// ============================================================================
// - Deterministic W3C traceId (32-hex) & spanId (16-hex) derivation across
//   Coordinator -> Subagent -> Task -> Tool Call hierarchies.
// - Standard OTLP/JSON ExportTraceServiceRequest & ExportMetricsServiceRequest
//   emission with OpenTelemetry GenAI Semantic Conventions.
// - Inbound OTLP/JSON resourceSpans parser normalizing external OTel agents
//   (LangGraph, CrewAI, AutoGen, OpenAI Agents SDK, Semantic Kernel) into
//   AgentMonitor agent/subagent session summaries.
// ============================================================================

import type {
  ActivityEvent,
  AgentAvatar,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentState,
  AgentTask,
  SystemStats,
} from './types';
import type { GatewaySessionInfo } from './gateway-client';
import { behaviorToOfficeState, summarizeExecution } from './state-mapper';

// ---------------------------------------------------------------------------
// GenAI & OpenInference Semantic Convention Attribute Keys
// ---------------------------------------------------------------------------

export const GEN_AI_ATTRS = {
  SYSTEM: 'gen_ai.system',
  REQUEST_MODEL: 'gen_ai.request.model',
  RESPONSE_MODEL: 'gen_ai.response.model',
  USAGE_INPUT_TOKENS: 'gen_ai.usage.input_tokens',
  USAGE_OUTPUT_TOKENS: 'gen_ai.usage.output_tokens',
  USAGE_TOTAL_TOKENS: 'gen_ai.usage.total_tokens',
  AGENT_ID: 'gen_ai.agent.id',
  AGENT_NAME: 'gen_ai.agent.name',
  AGENT_IS_SUBAGENT: 'gen_ai.agent.is_subagent',
  TOOL_NAME: 'gen_ai.tool.name',
  OPERATION_NAME: 'gen_ai.operation.name',
  TOKEN_TYPE: 'gen_ai.token.type',
  OPENINFERENCE_SPAN_KIND: 'openinference.span.kind',
} as const;

// ---------------------------------------------------------------------------
// Standard OTLP/JSON Protocol Types (Protobuf-JSON Encoding)
// ---------------------------------------------------------------------------

export type OtlpSpanKind = 0 | 1 | 2 | 3 | 4 | 5;

export const OTLP_SPAN_KIND = {
  UNSPECIFIED: 0 as OtlpSpanKind,
  INTERNAL: 1 as OtlpSpanKind,
  SERVER: 2 as OtlpSpanKind,
  CLIENT: 3 as OtlpSpanKind,
  PRODUCER: 4 as OtlpSpanKind,
  CONSUMER: 5 as OtlpSpanKind,
} as const;

export type OtlpStatusCode = 0 | 1 | 2;

export const OTLP_STATUS_CODE = {
  UNSET: 0 as OtlpStatusCode,
  OK: 1 as OtlpStatusCode,
  ERROR: 2 as OtlpStatusCode,
} as const;

export interface OtlpAnyValue {
  stringValue?: string;
  boolValue?: boolean;
  intValue?: string | number;
  doubleValue?: number;
  arrayValue?: { values: OtlpAnyValue[] };
  kvlistValue?: { values: OtlpKeyValue[] };
  bytesValue?: string;
}

export interface OtlpKeyValue {
  key: string;
  value: OtlpAnyValue;
}

export interface OtlpResource {
  attributes: OtlpKeyValue[];
  droppedAttributesCount?: number;
}

export interface OtlpInstrumentationScope {
  name: string;
  version?: string;
  attributes?: OtlpKeyValue[];
}

export interface OtlpSpanEvent {
  timeUnixNano: string;
  name: string;
  attributes?: OtlpKeyValue[];
  droppedAttributesCount?: number;
}

export interface OtlpSpanStatus {
  code: OtlpStatusCode | string;
  message?: string;
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  traceState?: string;
  parentSpanId?: string;
  name: string;
  kind?: OtlpSpanKind | string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes?: OtlpKeyValue[];
  droppedAttributesCount?: number;
  events?: OtlpSpanEvent[];
  droppedEventsCount?: number;
  status?: OtlpSpanStatus;
}

export interface OtlpScopeSpans {
  scope?: OtlpInstrumentationScope;
  spans: OtlpSpan[];
  schemaUrl?: string;
}

export interface OtlpResourceSpans {
  resource?: OtlpResource;
  scopeSpans: OtlpScopeSpans[];
  schemaUrl?: string;
}

export interface ExportTraceServiceRequest {
  resourceSpans: OtlpResourceSpans[];
}

export interface ExportTraceServiceResponse {
  partialSuccess?: {
    rejectedSpans?: string;
    errorMessage?: string;
  };
}

export interface OtlpNumberDataPoint {
  attributes?: OtlpKeyValue[];
  startTimeUnixNano?: string;
  timeUnixNano: string;
  asInt?: string;
  asDouble?: number;
}

export interface OtlpGauge {
  dataPoints: OtlpNumberDataPoint[];
}

export interface OtlpSum {
  dataPoints: OtlpNumberDataPoint[];
  aggregationTemporality: 1 | 2; // 1 = DELTA, 2 = CUMULATIVE
  isMonotonic: boolean;
}

export interface OtlpMetric {
  name: string;
  description?: string;
  unit?: string;
  gauge?: OtlpGauge;
  sum?: OtlpSum;
}

export interface OtlpScopeMetrics {
  scope?: OtlpInstrumentationScope;
  metrics: OtlpMetric[];
  schemaUrl?: string;
}

export interface OtlpResourceMetrics {
  resource?: OtlpResource;
  scopeMetrics: OtlpScopeMetrics[];
  schemaUrl?: string;
}

export interface ExportMetricsServiceRequest {
  resourceMetrics: OtlpResourceMetrics[];
}

export interface OtlpExportBundle extends ExportTraceServiceRequest, ExportMetricsServiceRequest {
  exportedAt: number;
  summary: {
    traceCount: number;
    spanCount: number;
    metricCount: number;
    agentCount: number;
    subagentCount: number;
  };
}

// ---------------------------------------------------------------------------
// W3C Trace Context & Deterministic Hex ID Derivation (Isomorphic Browser/Node)
// ---------------------------------------------------------------------------

export interface W3CTraceContext {
  version: string;
  traceId: string;
  spanId: string;
  traceFlags: string;
  sampled: boolean;
}

export interface HierarchyTraceContext {
  traceId: string;
  sessionSpanId: string;
  parentSessionSpanId: string | null;
  taskSpanId: string | null;
  toolSpanId: string | null;
  activeParentSpanId: string;
  traceparent: string;
}

const HEX_32_RE = /^[0-9a-f]{32}$/i;
const HEX_16_RE = /^[0-9a-f]{16}$/i;
const ALL_ZEROS_RE = /^0+$/;

/** Validate a W3C 32-hex traceId (must not be all zeros). */
export function isValidTraceId(value: string | null | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  return HEX_32_RE.test(value) && !ALL_ZEROS_RE.test(value);
}

/** Validate a W3C 16-hex spanId (must not be all zeros). */
export function isValidSpanId(value: string | null | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  return HEX_16_RE.test(value) && !ALL_ZEROS_RE.test(value);
}

/**
 * Deterministic 32-bit avalanche mixer (MurmurHash3-inspired finalizer over UTF-8 code units).
 * Pure TypeScript so identical IDs are derived in Browser, Edge, and Node runtimes.
 */
function hashLane32(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    let k = input.charCodeAt(i);
    k = Math.imul(k, 0xcc9e2d51);
    k = ((k << 15) | (k >>> 17)) >>> 0;
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = ((h << 13) | (h >>> 19)) >>> 0;
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  h ^= input.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function toHex8(uint32: number): string {
  return (uint32 >>> 0).toString(16).padStart(8, '0');
}

/**
 * Derive a deterministic W3C 32-character lowercase hex traceId from a root session key/ID.
 * If `rootIdentifier` is already a valid W3C traceId, it is normalized to lowercase and preserved.
 */
export function deriveTraceId(rootIdentifier: string): string {
  const normalized = (rootIdentifier || 'default-root').trim();
  if (isValidTraceId(normalized)) {
    return normalized.toLowerCase();
  }
  const key = `otlp:trace:v1:${normalized}`;
  const lane0 = hashLane32(key, 0x243f6a88);
  const lane1 = hashLane32(key, 0x85a308d3);
  const lane2 = hashLane32(key, 0x13198a2e);
  const lane3 = hashLane32(key, 0x03707344);
  const hex = `${toHex8(lane0)}${toHex8(lane1)}${toHex8(lane2)}${toHex8(lane3)}`;
  return ALL_ZEROS_RE.test(hex) ? `${hex.slice(0, 31)}1` : hex;
}

/**
 * Derive a deterministic W3C 16-character lowercase hex spanId from an entity key and optional namespace.
 * If no namespace is provided and `entityKey` is already a valid 16-hex spanId, it is preserved.
 */
export function deriveSpanId(entityKey: string, namespace?: string): string {
  const normalized = (entityKey || 'default-span').trim();
  if (!namespace && isValidSpanId(normalized)) {
    return normalized.toLowerCase();
  }
  const key = namespace
    ? `otlp:span:v1:${namespace}:${normalized}`
    : `otlp:span:v1:${normalized}`;
  const lane0 = hashLane32(key, 0x9e3779b9);
  const lane1 = hashLane32(key, 0x7f4a7c15);
  const hex = `${toHex8(lane0)}${toHex8(lane1)}`;
  return ALL_ZEROS_RE.test(hex) ? `${hex.slice(0, 15)}1` : hex;
}

/** Format a standard W3C `traceparent` header (`00-<traceId>-<spanId>-<flags>`). */
export function formatTraceparent(traceId: string, spanId: string, sampled = true): string {
  const safeTrace = isValidTraceId(traceId) ? traceId.toLowerCase() : deriveTraceId(traceId);
  const safeSpan = isValidSpanId(spanId) ? spanId.toLowerCase() : deriveSpanId(spanId);
  return `00-${safeTrace}-${safeSpan}-${sampled ? '01' : '00'}`;
}

/** Parse and validate an inbound W3C `traceparent` header. */
export function parseTraceparent(header: string | null | undefined): W3CTraceContext | null {
  if (!header || typeof header !== 'string') return null;
  const parts = header.trim().toLowerCase().split('-');
  if (parts.length !== 4) return null;
  const [version, traceId, spanId, traceFlags] = parts;
  if (!/^[0-9a-f]{2}$/.test(version) || version === 'ff') return null;
  if (!isValidTraceId(traceId) || !isValidSpanId(spanId)) return null;
  if (!/^[0-9a-f]{2}$/.test(traceFlags)) return null;
  const flagsInt = parseInt(traceFlags, 16);
  return {
    version,
    traceId,
    spanId,
    traceFlags,
    sampled: (flagsInt & 0x01) === 0x01,
  };
}

/**
 * Derive linked W3C IDs across a Coordinator -> Subagent -> Task -> Tool Call hierarchy
 * so every level shares the root coordinator's `traceId` and forms a valid parent-child chain.
 */
export function deriveHierarchyTraceContext(params: {
  rootSessionId: string;
  sessionId: string;
  parentSessionId?: string | null;
  taskId?: string | null;
  toolCallId?: string | null;
  sampled?: boolean;
}): HierarchyTraceContext {
  const traceId = deriveTraceId(params.rootSessionId || params.sessionId);
  const sessionSpanId = deriveSpanId(params.sessionId, 'session');
  const parentSessionSpanId = params.parentSessionId
    ? deriveSpanId(params.parentSessionId, 'session')
    : null;
  const taskSpanId = params.taskId
    ? deriveSpanId(`${params.sessionId}:${params.taskId}`, 'task')
    : null;
  const toolSpanId = params.toolCallId
    ? deriveSpanId(`${params.sessionId}:${params.taskId ?? 'session'}:${params.toolCallId}`, 'tool')
    : null;

  const activeLeafSpanId = toolSpanId ?? taskSpanId ?? sessionSpanId;
  const activeParentSpanId = toolSpanId
    ? (taskSpanId ?? sessionSpanId)
    : taskSpanId
      ? sessionSpanId
      : (parentSessionSpanId ?? sessionSpanId);

  return {
    traceId,
    sessionSpanId,
    parentSessionSpanId,
    taskSpanId,
    toolSpanId,
    activeParentSpanId,
    traceparent: formatTraceparent(traceId, activeLeafSpanId, params.sampled ?? true),
  };
}

// ---------------------------------------------------------------------------
// Attribute & Timestamp Helpers
// ---------------------------------------------------------------------------

export function msToUnixNano(ms: number): string {
  const clamped = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : 0;
  return (BigInt(clamped) * BigInt(1_000_000)).toString();
}

export function unixNanoToMs(nano: string | number | undefined | null): number {
  if (nano === undefined || nano === null || nano === '') return 0;
  try {
    if (typeof nano === 'number') {
      if (!Number.isFinite(nano) || nano <= 0) return 0;
      // Heuristic: values > 1e14 are nanoseconds; values > 1e11 are milliseconds; otherwise seconds
      if (nano > 1e14) return Math.round(nano / 1_000_000);
      if (nano > 1e11) return Math.round(nano);
      return Math.round(nano * 1_000);
    }
    const trimmed = String(nano).trim();
    if (!/^\d+$/.test(trimmed)) {
      const parsedFloat = Number(trimmed);
      return Number.isFinite(parsedFloat) ? unixNanoToMs(parsedFloat) : 0;
    }
    const big = BigInt(trimmed);
    if (big <= BigInt(0)) return 0;
    if (big > BigInt(100_000_000_000_000)) {
      return Number(big / BigInt(1_000_000));
    }
    if (big > BigInt(100_000_000_000)) {
      return Number(big);
    }
    return Number(big) * 1_000;
  } catch {
    return 0;
  }
}

export function strAttr(key: string, value: string): OtlpKeyValue {
  return { key, value: { stringValue: value } };
}

export function intAttr(key: string, value: number): OtlpKeyValue {
  return { key, value: { intValue: String(Math.max(0, Math.round(value))) } };
}

export function doubleAttr(key: string, value: number): OtlpKeyValue {
  return { key, value: { doubleValue: value } };
}

export function boolAttr(key: string, value: boolean): OtlpKeyValue {
  return { key, value: { boolValue: value } };
}

function inferGenAiSystem(agent: Pick<AgentConfig, 'modelProvider' | 'model'>): string {
  if (agent.modelProvider && agent.modelProvider.trim()) {
    return agent.modelProvider.trim().toLowerCase();
  }
  const model = (agent.model ?? '').toLowerCase();
  if (model.includes('claude') || model.includes('anthropic')) return 'anthropic';
  if (model.includes('gpt') || model.includes('o1') || model.includes('o3') || model.includes('o4')) return 'openai';
  if (model.includes('gemini')) return 'vertex_ai';
  if (model.includes('deepseek')) return 'deepseek';
  if (model.includes('llama') || model.includes('mistral')) return 'ollama';
  return 'openclaw';
}

function extractToolNameFromMessage(message: string): string {
  const callMatch = message.match(/^([a-zA-Z0-9_.:/-]+)\s*\(/);
  if (callMatch?.[1]) return callMatch[1];
  const colonMatch = message.match(/tool(?:\s+call)?:\s*([a-zA-Z0-9_.:/-]+)/i);
  if (colonMatch?.[1]) return colonMatch[1];
  return message.trim().slice(0, 64) || 'unknown_tool';
}

// ---------------------------------------------------------------------------
// Outbound OTLP/JSON Trace & Metrics Builders
// ---------------------------------------------------------------------------

export interface OtlpExportInput {
  agents: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
  now?: number;
}

export interface OtlpMetricsExportInput {
  agents: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  stats?: SystemStats;
  serviceName?: string;
  serviceVersion?: string;
  environment?: string;
  now?: number;
}

function canonicalAgentKey(agent: AgentConfig): string {
  return agent.sessionKey || agent.id;
}

function resolveRootAgentKey(
  agent: AgentConfig,
  byId: Map<string, AgentConfig>,
  bySessionKey: Map<string, AgentConfig>,
): string {
  if (agent.rootId) {
    const rootAgent = byId.get(agent.rootId) ?? bySessionKey.get(agent.rootId);
    return rootAgent ? canonicalAgentKey(rootAgent) : agent.rootId;
  }

  let cursor: AgentConfig | undefined = agent;
  const visited = new Set<string>();
  while (cursor) {
    const key = canonicalAgentKey(cursor);
    if (visited.has(key)) break;
    visited.add(key);

    const parentRef: string | null | undefined = cursor.parentId || cursor.parentSessionKey;
    if (!parentRef) {
      return key;
    }
    const parentAgent: AgentConfig | undefined = byId.get(parentRef) ?? bySessionKey.get(parentRef);
    if (!parentAgent) {
      return parentRef;
    }
    cursor = parentAgent;
  }

  return canonicalAgentKey(agent);
}

function resolveParentAgentKey(
  agent: AgentConfig,
  byId: Map<string, AgentConfig>,
  bySessionKey: Map<string, AgentConfig>,
): string | null {
  const parentRef = agent.parentId || agent.parentSessionKey;
  if (!parentRef) return null;
  const parentAgent = byId.get(parentRef) ?? bySessionKey.get(parentRef);
  return parentAgent ? canonicalAgentKey(parentAgent) : parentRef;
}

function resolveTokenCounts(state?: AgentDashboardState): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  if (!state) return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let inputTokens = typeof state.inputTokens === 'number' ? state.inputTokens : 0;
  let outputTokens = typeof state.outputTokens === 'number' ? state.outputTokens : 0;

  if (inputTokens === 0 && outputTokens === 0 && state.tokenUsage.length > 0) {
    inputTokens = state.tokenUsage.reduce((sum, item) => sum + (item.input || 0), 0);
    outputTokens = state.tokenUsage.reduce((sum, item) => sum + (item.output || 0), 0);
  }

  const totalTokens = Math.max(state.totalTokens || 0, inputTokens + outputTokens);
  return { inputTokens, outputTokens, totalTokens };
}

function buildResourceAttributes(
  serviceName = 'openclaw-agent-monitor',
  serviceVersion = '0.1.0',
  environment = 'development',
): OtlpResource {
  return {
    attributes: [
      strAttr('service.name', serviceName),
      strAttr('service.version', serviceVersion),
      strAttr('deployment.environment', environment),
      strAttr('telemetry.sdk.name', 'agent-monitor-otlp-bridge'),
      strAttr('telemetry.sdk.language', 'webjs'),
    ],
  };
}

/**
 * Build a standard OTLP/JSON `ExportTraceServiceRequest` from AgentMonitor sessions,
 * preserving Coordinator -> Subagent -> Task -> Tool Call distributed trace trees
 * with GenAI Semantic Conventions compatible with Tempo, Jaeger, Honeycomb, Phoenix, and Langfuse.
 */
export function buildOtlpTraceExport(input: OtlpExportInput): ExportTraceServiceRequest {
  const {
    agents,
    agentStates = {},
    events = [],
    serviceName = 'openclaw-agent-monitor',
    serviceVersion = '0.1.0',
    environment = 'development',
    now = Date.now(),
  } = input;

  const byId = new Map<string, AgentConfig>();
  const bySessionKey = new Map<string, AgentConfig>();
  for (const agent of agents) {
    byId.set(agent.id, agent);
    if (agent.sessionKey) {
      bySessionKey.set(agent.sessionKey, agent);
    }
  }

  const eventsByAgent = new Map<string, ActivityEvent[]>();
  for (const event of events) {
    const bucket = eventsByAgent.get(event.agentId) ?? [];
    bucket.push(event);
    eventsByAgent.set(event.agentId, bucket);
  }

  const spans: OtlpSpan[] = [];

  for (const agent of agents) {
    const state = agentStates[agent.id];
    const agentKey = canonicalAgentKey(agent);
    const rootKey = resolveRootAgentKey(agent, byId, bySessionKey);
    const parentKey = resolveParentAgentKey(agent, byId, bySessionKey);
    const isSubagent = Boolean(agent.isSubagent || parentKey);

    const traceId = deriveTraceId(rootKey);
    const sessionSpanId = deriveSpanId(agentKey, 'session');
    const parentSessionSpanId = parentKey && parentKey !== agentKey
      ? deriveSpanId(parentKey, 'session')
      : undefined;

    const { inputTokens, outputTokens, totalTokens } = resolveTokenCounts(state);
    const genAiSystem = inferGenAiSystem(agent);
    const modelName = agent.model || 'unknown';
    const behavior: AgentBehavior = state?.behavior ?? 'idle';
    const isError = behavior === 'panicking' || behavior === 'dead';

    const uptimeMs = state?.uptime ? Math.max(1_000, state.uptime) : 60_000;
    const endMs = Math.max(1, state?.lastActivity && state.lastActivity <= now ? now : now);
    const startMs = Math.max(1, endMs - uptimeMs);

    const agentEvents = eventsByAgent.get(agent.id) ?? [];
    const spanEvents: OtlpSpanEvent[] = agentEvents
      .filter((ev) => ev.type !== 'tool_call')
      .map((ev) => ({
        timeUnixNano: msToUnixNano(ev.timestamp || now),
        name: ev.type,
        attributes: [
          strAttr('event.id', ev.id),
          strAttr('event.message', ev.message),
          strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
          strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
        ],
      }));

    const sessionAttributes: OtlpKeyValue[] = [
      strAttr(GEN_AI_ATTRS.SYSTEM, genAiSystem),
      strAttr(GEN_AI_ATTRS.OPERATION_NAME, 'invoke_agent'),
      strAttr(GEN_AI_ATTRS.REQUEST_MODEL, modelName),
      intAttr(GEN_AI_ATTRS.USAGE_INPUT_TOKENS, inputTokens),
      intAttr(GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS, outputTokens),
      intAttr(GEN_AI_ATTRS.USAGE_TOTAL_TOKENS, totalTokens),
      strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
      strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
      boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, isSubagent),
      strAttr(GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND, 'AGENT'),
      strAttr('agent_monitor.behavior', behavior),
      strAttr('agent_monitor.office_state', state?.officeState ?? behaviorToOfficeState(behavior)),
      intAttr('agent_monitor.depth', agent.depth ?? (isSubagent ? 1 : 0)),
    ];

    if (agent.sessionKey) {
      sessionAttributes.push(strAttr('agent_monitor.session.key', agent.sessionKey));
    }
    if (parentKey) {
      sessionAttributes.push(strAttr('agent_monitor.parent.id', parentKey));
    }
    sessionAttributes.push(strAttr('agent_monitor.root.id', rootKey));
    if (state?.toolName) {
      sessionAttributes.push(strAttr(GEN_AI_ATTRS.TOOL_NAME, state.toolName));
    }

    const sessionSpan: OtlpSpan = {
      traceId,
      spanId: sessionSpanId,
      ...(parentSessionSpanId ? { parentSpanId: parentSessionSpanId } : {}),
      name: isSubagent ? `subagent.session ${agent.name}` : `agent.session ${agent.name}`,
      kind: OTLP_SPAN_KIND.INTERNAL,
      startTimeUnixNano: msToUnixNano(startMs),
      endTimeUnixNano: msToUnixNano(Math.max(startMs + 1, endMs)),
      attributes: sessionAttributes,
      ...(spanEvents.length > 0 ? { events: spanEvents } : {}),
      status: isError
        ? {
            code: OTLP_STATUS_CODE.ERROR,
            message: state?.statusSummary || `Agent entered ${behavior} state`,
          }
        : { code: OTLP_STATUS_CODE.OK },
    };
    spans.push(sessionSpan);

    // Collect deduplicated tasks (history + currentTask)
    const tasksMap = new Map<string, AgentTask>();
    for (const histTask of state?.taskHistory ?? []) {
      tasksMap.set(histTask.id, histTask);
    }
    if (state?.currentTask) {
      tasksMap.set(state.currentTask.id, state.currentTask);
    }

    let activeTaskSpanId: string | undefined;
    for (const task of tasksMap.values()) {
      const taskSpanId = deriveSpanId(`${agentKey}:${task.id}`, 'task');
      if (task.status === 'active' || state?.currentTask?.id === task.id) {
        activeTaskSpanId = taskSpanId;
      }
      const taskStartMs = Math.max(1, task.startedAt || startMs);
      const taskEndMs = Math.max(taskStartMs + 1, task.completedAt ?? now);

      const taskAttrs: OtlpKeyValue[] = [
        strAttr(GEN_AI_ATTRS.SYSTEM, genAiSystem),
        strAttr(GEN_AI_ATTRS.OPERATION_NAME, 'execute_task'),
        strAttr(GEN_AI_ATTRS.REQUEST_MODEL, modelName),
        strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
        strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
        boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, isSubagent),
        strAttr(GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND, 'CHAIN'),
        strAttr('agent_monitor.task.id', task.id),
        strAttr('agent_monitor.task.title', task.title),
        strAttr('agent_monitor.task.status', task.status),
      ];
      if (typeof task.tokenUsage === 'number') {
        taskAttrs.push(intAttr(GEN_AI_ATTRS.USAGE_TOTAL_TOKENS, task.tokenUsage));
      }

      spans.push({
        traceId,
        spanId: taskSpanId,
        parentSpanId: sessionSpanId,
        name: `agent.task ${task.title}`,
        kind: OTLP_SPAN_KIND.INTERNAL,
        startTimeUnixNano: msToUnixNano(taskStartMs),
        endTimeUnixNano: msToUnixNano(taskEndMs),
        attributes: taskAttrs,
        status: task.status === 'failed'
          ? { code: OTLP_STATUS_CODE.ERROR, message: `Task failed: ${task.title}` }
          : { code: OTLP_STATUS_CODE.OK },
      });
    }

    // Active live tool call span on AgentDashboardState
    if (state?.toolName) {
      const toolKey = `${agentKey}:${state.currentTask?.id ?? 'live'}:${state.toolName}:${state.lastRunId ?? 'active'}`;
      const toolSpanId = deriveSpanId(toolKey, 'tool');
      const toolStartMs = Math.max(1, (state.lastActivity || now) - 250);
      const toolEndMs = Math.max(toolStartMs + 1, now);

      spans.push({
        traceId,
        spanId: toolSpanId,
        parentSpanId: activeTaskSpanId ?? sessionSpanId,
        name: `execute_tool ${state.toolName}`,
        kind: OTLP_SPAN_KIND.CLIENT,
        startTimeUnixNano: msToUnixNano(toolStartMs),
        endTimeUnixNano: msToUnixNano(toolEndMs),
        attributes: [
          strAttr(GEN_AI_ATTRS.SYSTEM, genAiSystem),
          strAttr(GEN_AI_ATTRS.OPERATION_NAME, 'execute_tool'),
          strAttr(GEN_AI_ATTRS.REQUEST_MODEL, modelName),
          strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
          strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
          boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, isSubagent),
          strAttr(GEN_AI_ATTRS.TOOL_NAME, state.toolName),
          strAttr(GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND, 'TOOL'),
          ...(state.toolPhase ? [strAttr('agent_monitor.tool.phase', state.toolPhase)] : []),
        ],
        status: isError
          ? { code: OTLP_STATUS_CODE.ERROR, message: `Tool failed: ${state.toolName}` }
          : { code: OTLP_STATUS_CODE.OK },
      });
    }

    // Recorded tool_call events from activity feed
    for (const toolEvent of agentEvents.filter((ev) => ev.type === 'tool_call')) {
      const parsedToolName = extractToolNameFromMessage(toolEvent.message);
      const toolSpanId = deriveSpanId(`${agentKey}:event:${toolEvent.id}`, 'tool');
      const evStartMs = Math.max(1, (toolEvent.timestamp || now) - 100);
      const evEndMs = Math.max(evStartMs + 1, toolEvent.timestamp || now);

      // Match overlapping task span if one covers this event timestamp
      let parentSpanForTool = activeTaskSpanId ?? sessionSpanId;
      for (const task of tasksMap.values()) {
        const tEnd = task.completedAt ?? now;
        if (toolEvent.timestamp >= task.startedAt && toolEvent.timestamp <= tEnd) {
          parentSpanForTool = deriveSpanId(`${agentKey}:${task.id}`, 'task');
          break;
        }
      }

      spans.push({
        traceId,
        spanId: toolSpanId,
        parentSpanId: parentSpanForTool,
        name: `execute_tool ${parsedToolName}`,
        kind: OTLP_SPAN_KIND.CLIENT,
        startTimeUnixNano: msToUnixNano(evStartMs),
        endTimeUnixNano: msToUnixNano(evEndMs),
        attributes: [
          strAttr(GEN_AI_ATTRS.SYSTEM, genAiSystem),
          strAttr(GEN_AI_ATTRS.OPERATION_NAME, 'execute_tool'),
          strAttr(GEN_AI_ATTRS.REQUEST_MODEL, modelName),
          strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
          strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
          boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, isSubagent),
          strAttr(GEN_AI_ATTRS.TOOL_NAME, parsedToolName),
          strAttr(GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND, 'TOOL'),
          strAttr('agent_monitor.tool.invocation', toolEvent.message),
        ],
        status: { code: OTLP_STATUS_CODE.OK },
      });
    }
  }

  return {
    resourceSpans: [
      {
        resource: buildResourceAttributes(serviceName, serviceVersion, environment),
        scopeSpans: [
          {
            scope: {
              name: '@openclaw/agent-monitor/otlp-bridge',
              version: serviceVersion,
            },
            spans,
            schemaUrl: 'https://opentelemetry.io/schemas/1.27.0',
          },
        ],
        schemaUrl: 'https://opentelemetry.io/schemas/1.27.0',
      },
    ],
  };
}

/**
 * Build a standard OTLP/JSON `ExportMetricsServiceRequest` with GenAI token usage,
 * active agent counts, task status totals, and context utilization metrics.
 */
export function buildOtlpMetricsExport(input: OtlpMetricsExportInput): ExportMetricsServiceRequest {
  const {
    agents,
    agentStates = {},
    stats,
    serviceName = 'openclaw-agent-monitor',
    serviceVersion = '0.1.0',
    environment = 'development',
    now = Date.now(),
  } = input;

  const timeUnixNano = msToUnixNano(now);
  const startTimeUnixNano = msToUnixNano(Math.max(1, now - (stats?.uptime ? stats.uptime * 1000 : 60_000)));

  const tokenDataPoints: OtlpNumberDataPoint[] = [];
  const contextDataPoints: OtlpNumberDataPoint[] = [];
  let activeMainCount = 0;
  let activeSubagentCount = 0;
  let completedTasks = 0;
  let failedTasks = 0;
  let activeTasks = 0;

  for (const agent of agents) {
    const state = agentStates[agent.id];
    const isSubagent = Boolean(agent.isSubagent || agent.parentId || agent.parentSessionKey);
    const genAiSystem = inferGenAiSystem(agent);
    const modelName = agent.model || 'unknown';
    const { inputTokens, outputTokens } = resolveTokenCounts(state);

    const baseAttrs: OtlpKeyValue[] = [
      strAttr(GEN_AI_ATTRS.SYSTEM, genAiSystem),
      strAttr(GEN_AI_ATTRS.REQUEST_MODEL, modelName),
      strAttr(GEN_AI_ATTRS.AGENT_ID, agent.id),
      strAttr(GEN_AI_ATTRS.AGENT_NAME, agent.name),
      boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, isSubagent),
    ];

    tokenDataPoints.push({
      attributes: [...baseAttrs, strAttr(GEN_AI_ATTRS.TOKEN_TYPE, 'input')],
      startTimeUnixNano,
      timeUnixNano,
      asInt: String(inputTokens),
    });

    tokenDataPoints.push({
      attributes: [...baseAttrs, strAttr(GEN_AI_ATTRS.TOKEN_TYPE, 'output')],
      startTimeUnixNano,
      timeUnixNano,
      asInt: String(outputTokens),
    });

    if (typeof state?.contextTokens === 'number' && state.contextTokens > 0) {
      contextDataPoints.push({
        attributes: baseAttrs,
        timeUnixNano,
        asInt: String(state.contextTokens),
      });
    }

    const behavior = state?.behavior ?? 'idle';
    if (
      behavior === 'working' ||
      behavior === 'thinking' ||
      behavior === 'researching' ||
      behavior === 'meeting' ||
      behavior === 'deploying' ||
      behavior === 'debugging' ||
      behavior === 'receiving_task' ||
      behavior === 'reporting'
    ) {
      if (isSubagent) activeSubagentCount += 1;
      else activeMainCount += 1;
    }

    if (state?.currentTask?.status === 'active') {
      activeTasks += 1;
    }
    for (const t of state?.taskHistory ?? []) {
      if (t.status === 'completed') completedTasks += 1;
      else if (t.status === 'failed') failedTasks += 1;
    }
  }

  if (stats) {
    completedTasks = Math.max(completedTasks, stats.completedTasks || 0);
    failedTasks = Math.max(failedTasks, stats.failedTasks || 0);
  }

  const metrics: OtlpMetric[] = [
    {
      name: 'gen_ai.client.token.usage',
      description: 'Cumulative input and output tokens consumed by monitored AI agents',
      unit: 'token',
      sum: {
        aggregationTemporality: 2,
        isMonotonic: true,
        dataPoints: tokenDataPoints,
      },
    },
    {
      name: 'gen_ai.agent.active_count',
      description: 'Number of currently active primary agents and subagents',
      unit: '{agent}',
      gauge: {
        dataPoints: [
          {
            attributes: [boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, false)],
            timeUnixNano,
            asInt: String(activeMainCount),
          },
          {
            attributes: [boolAttr(GEN_AI_ATTRS.AGENT_IS_SUBAGENT, true)],
            timeUnixNano,
            asInt: String(activeSubagentCount),
          },
        ],
      },
    },
    {
      name: 'gen_ai.agent.task.count',
      description: 'Task count partitioned by task execution status',
      unit: '{task}',
      sum: {
        aggregationTemporality: 2,
        isMonotonic: true,
        dataPoints: [
          {
            attributes: [strAttr('task.status', 'completed')],
            startTimeUnixNano,
            timeUnixNano,
            asInt: String(completedTasks),
          },
          {
            attributes: [strAttr('task.status', 'failed')],
            startTimeUnixNano,
            timeUnixNano,
            asInt: String(failedTasks),
          },
          {
            attributes: [strAttr('task.status', 'active')],
            startTimeUnixNano,
            timeUnixNano,
            asInt: String(activeTasks),
          },
        ],
      },
    },
  ];

  if (contextDataPoints.length > 0) {
    metrics.push({
      name: 'gen_ai.agent.context.tokens',
      description: 'Current context window token count per agent session',
      unit: 'token',
      gauge: { dataPoints: contextDataPoints },
    });
  }

  return {
    resourceMetrics: [
      {
        resource: buildResourceAttributes(serviceName, serviceVersion, environment),
        scopeMetrics: [
          {
            scope: {
              name: '@openclaw/agent-monitor/otlp-bridge',
              version: serviceVersion,
            },
            metrics,
            schemaUrl: 'https://opentelemetry.io/schemas/1.27.0',
          },
        ],
        schemaUrl: 'https://opentelemetry.io/schemas/1.27.0',
      },
    ],
  };
}

/**
 * Build a complete OTLP export bundle combining `resourceSpans` (both dashboard
 * agents and any buffered external OTLP spans) and `resourceMetrics`.
 */
export function buildOtlpExportBundle(
  input: OtlpExportInput & {
    stats?: SystemStats;
    additionalResourceSpans?: OtlpResourceSpans[];
  },
): OtlpExportBundle {
  const now = input.now ?? Date.now();
  const traceExport = input.agents.length > 0
    ? buildOtlpTraceExport({ ...input, now })
    : { resourceSpans: [] };
  const metricsExport = buildOtlpMetricsExport({ ...input, now });

  const combinedResourceSpans = [
    ...traceExport.resourceSpans,
    ...(input.additionalResourceSpans ?? []),
  ];

  const traceIds = new Set<string>();
  let spanCount = 0;
  for (const rs of combinedResourceSpans) {
    for (const ss of rs.scopeSpans ?? []) {
      for (const span of ss.spans ?? []) {
        spanCount += 1;
        if (span.traceId) traceIds.add(span.traceId);
      }
    }
  }

  let metricCount = 0;
  for (const rm of metricsExport.resourceMetrics) {
    for (const sm of rm.scopeMetrics ?? []) {
      metricCount += sm.metrics.length;
    }
  }

  const subagentCount = input.agents.filter(
    (a) => Boolean(a.isSubagent || a.parentId || a.parentSessionKey),
  ).length;

  return {
    exportedAt: now,
    resourceSpans: combinedResourceSpans,
    resourceMetrics: metricsExport.resourceMetrics,
    summary: {
      traceCount: traceIds.size,
      spanCount,
      metricCount,
      agentCount: input.agents.length,
      subagentCount,
    },
  };
}

// ---------------------------------------------------------------------------
// Inbound OTLP/JSON Parser -> Normalized Agent / Subagent Session Summaries
// ---------------------------------------------------------------------------

export type DetectedAgentFramework =
  | 'langgraph'
  | 'crewai'
  | 'autogen'
  | 'openai-agents'
  | 'semantic-kernel'
  | 'openclaw'
  | 'generic-otlp';

export interface NormalizedOtlpSessionSummary {
  id: string;
  sessionKey: string;
  name: string;
  emoji: string;
  framework: DetectedAgentFramework;
  system: string;
  serviceName: string;
  sdkLanguage: string;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  traceparent: string;
  model: string;
  modelProvider: string;
  behavior: AgentBehavior;
  officeState: AgentState;
  status: 'ok' | 'error' | 'in_progress';
  statusSummary: string;
  isSubagent: boolean;
  parentSessionId: string | null;
  rootSessionId: string;
  childSessionIds: string[];
  depth: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  spanCount: number;
  toolCalls: string[];
  currentToolName: string | null;
  startedAt: number;
  updatedAt: number;
  durationMs: number;
}

interface FlattenedSpanRecord {
  span: OtlpSpan;
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  attrs: Record<string, string | number | boolean>;
  resourceAttrs: Record<string, string | number | boolean>;
  scopeName: string;
  startMs: number;
  endMs: number;
  isError: boolean;
  isInProgress: boolean;
}

function readAnyValue(val?: OtlpAnyValue): string | number | boolean | undefined {
  if (!val || typeof val !== 'object') return undefined;
  if (typeof val.stringValue === 'string') return val.stringValue;
  if (typeof val.boolValue === 'boolean') return val.boolValue;
  if (val.intValue !== undefined) {
    const parsed = Number(val.intValue);
    return Number.isFinite(parsed) ? parsed : String(val.intValue);
  }
  if (typeof val.doubleValue === 'number') return val.doubleValue;
  if (val.arrayValue?.values) {
    return val.arrayValue.values
      .map((item) => readAnyValue(item))
      .filter((v) => v !== undefined)
      .join(',');
  }
  return undefined;
}

function attributesToRecord(attrs?: OtlpKeyValue[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  if (!Array.isArray(attrs)) return out;
  for (const item of attrs) {
    if (!item || typeof item.key !== 'string') continue;
    const v = readAnyValue(item.value);
    if (v !== undefined) {
      out[item.key] = v;
    }
  }
  return out;
}

function getStringAttr(
  attrs: Record<string, string | number | boolean>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const v = attrs[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return null;
}

function getNumberAttr(
  attrs: Record<string, string | number | boolean>,
  keys: string[],
): number {
  for (const key of keys) {
    const v = attrs[key];
    if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, v);
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return Math.max(0, n);
    }
  }
  return 0;
}

function getBoolAttr(
  attrs: Record<string, string | number | boolean>,
  keys: string[],
): boolean | null {
  for (const key of keys) {
    const v = attrs[key];
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return null;
}

function detectFramework(
  attrs: Record<string, string | number | boolean>,
  resourceAttrs: Record<string, string | number | boolean>,
  scopeName: string,
): DetectedAgentFramework {
  const combined = [
    scopeName,
    String(attrs[GEN_AI_ATTRS.SYSTEM] ?? ''),
    String(resourceAttrs['service.name'] ?? ''),
    Object.keys(attrs).join(' '),
  ]
    .join(' ')
    .toLowerCase();

  if (combined.includes('openclaw') || combined.includes('agent-monitor')) return 'openclaw';
  if (combined.includes('langgraph') || combined.includes('langchain')) return 'langgraph';
  if (combined.includes('crewai')) return 'crewai';
  if (combined.includes('autogen')) return 'autogen';
  if (combined.includes('semantic_kernel') || combined.includes('semantic-kernel')) return 'semantic-kernel';
  if (combined.includes('openai.agents') || combined.includes('openai_agents') || combined.includes('openai-agents')) {
    return 'openai-agents';
  }
  return 'generic-otlp';
}

const FRAMEWORK_EMOJI: Record<DetectedAgentFramework, string> = {
  langgraph: '🦜',
  crewai: '🚣',
  autogen: '🤖',
  'openai-agents': '✨',
  'semantic-kernel': '🧠',
  openclaw: '⚡',
  'generic-otlp': '🛰️',
};

function isSpanError(span: OtlpSpan, attrs: Record<string, string | number | boolean>): boolean {
  const code = span.status?.code;
  if (code === 2 || code === 'STATUS_CODE_ERROR' || code === 'ERROR') return true;
  if (attrs['error'] === true || attrs['otel.status_code'] === 'ERROR') return true;
  return false;
}

function extractExplicitAgentIdentity(
  rec: FlattenedSpanRecord,
): { agentKey: string; agentName: string; explicitSubagent: boolean | null } | null {
  const { attrs, span } = rec;
  const explicitSubagent = getBoolAttr(attrs, [
    GEN_AI_ATTRS.AGENT_IS_SUBAGENT,
    'agent.is_subagent',
    'is_subagent',
  ]);

  const explicitId = getStringAttr(attrs, [
    GEN_AI_ATTRS.AGENT_ID,
    'crewai.agent.id',
    'autogen.agent.id',
    'agent.id',
  ]);

  const explicitName = getStringAttr(attrs, [
    GEN_AI_ATTRS.AGENT_NAME,
    'crewai.agent.role',
    'autogen.agent.name',
    'recipient_agent.name',
    'semantic_kernel.agent.name',
    'sk.agent.name',
    'langchain.agent.name',
    'langgraph.node',
    'metadata.langgraph_node',
    'agent.name',
    'agent.role',
  ]);

  if (explicitId || explicitName) {
    const name = explicitName ?? explicitId!;
    // Ignore LangGraph synthetic __start__ / __end__ bookend nodes
    if (name === '__start__' || name === '__end__') return null;
    const key = explicitId ?? `${rec.traceId}:${name}`;
    return { agentKey: key, agentName: name, explicitSubagent };
  }

  const openInferenceKind = getStringAttr(attrs, [GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND])?.toUpperCase();
  const opName = getStringAttr(attrs, [GEN_AI_ATTRS.OPERATION_NAME])?.toLowerCase();
  const spanName = (span.name || '').trim();

  if (openInferenceKind === 'AGENT' || opName === 'invoke_agent' || /^agent[:.\s]/i.test(spanName)) {
    const cleanedName = spanName
      .replace(/^(?:sub)?agent(?:\.session)?[:\s]+/i, '')
      .trim() || spanName || 'OTel Agent';
    return {
      agentKey: `${rec.traceId}:${cleanedName}`,
      agentName: cleanedName,
      explicitSubagent: explicitSubagent ?? /^subagent/i.test(spanName),
    };
  }

  return null;
}

function extractSpanToolName(rec: FlattenedSpanRecord): string | null {
  const explicitTool = getStringAttr(rec.attrs, [
    GEN_AI_ATTRS.TOOL_NAME,
    'tool.name',
    'llm.tool.name',
  ]);
  if (explicitTool) return explicitTool;

  const openInferenceKind = getStringAttr(rec.attrs, [GEN_AI_ATTRS.OPENINFERENCE_SPAN_KIND])?.toUpperCase();
  const opName = getStringAttr(rec.attrs, [GEN_AI_ATTRS.OPERATION_NAME])?.toLowerCase();
  const traceloopKind = getStringAttr(rec.attrs, ['traceloop.span.kind'])?.toLowerCase();

  if (openInferenceKind === 'TOOL' || opName === 'execute_tool' || traceloopKind === 'tool') {
    const entityName = getStringAttr(rec.attrs, ['traceloop.entity.name']);
    if (entityName) return entityName;
    return (rec.span.name || '').replace(/^execute_tool\s+/i, '').trim() || 'tool_call';
  }

  return null;
}

function mapInboundBehavior(params: {
  hasError: boolean;
  isInProgress: boolean;
  latestToolName: string | null;
  explicitBehavior: string | null;
  spanNames: string[];
}): AgentBehavior {
  if (params.hasError) return 'panicking';

  if (params.explicitBehavior) {
    const valid: AgentBehavior[] = [
      'working', 'thinking', 'researching', 'meeting', 'deploying', 'debugging',
      'receiving_task', 'reporting', 'idle', 'coffee', 'snacking', 'toilet',
      'sleeping', 'napping', 'panicking', 'dead', 'overloaded', 'reviving',
    ];
    if (valid.includes(params.explicitBehavior as AgentBehavior)) {
      return params.explicitBehavior as AgentBehavior;
    }
  }

  if (params.latestToolName) {
    const lowered = params.latestToolName.toLowerCase();
    if (
      lowered.includes('search') ||
      lowered.includes('fetch') ||
      lowered.includes('read') ||
      lowered.includes('retriev') ||
      lowered.includes('browse')
    ) {
      return 'researching';
    }
    if (lowered.includes('debug') || lowered.includes('test') || lowered.includes('lint')) {
      return 'debugging';
    }
    if (lowered.includes('deploy') || lowered.includes('publish') || lowered.includes('release')) {
      return 'deploying';
    }
    if (params.isInProgress) return 'working';
  }

  const joinedNames = params.spanNames.join(' ').toLowerCase();
  if (joinedNames.includes('handoff') || joinedNames.includes('delegate') || joinedNames.includes('groupchat')) {
    return 'meeting';
  }
  if (joinedNames.includes('plan') || joinedNames.includes('reason') || joinedNames.includes('reflect')) {
    return params.isInProgress ? 'thinking' : 'reporting';
  }

  return params.isInProgress ? 'working' : 'reporting';
}

/**
 * Parse an inbound OTLP/JSON `ExportTraceServiceRequest` (`resourceSpans`) into
 * normalized AgentMonitor agent & subagent session summaries.
 */
export function parseOtlpTracePayload(
  payload: unknown,
  options: { now?: number } = {},
): NormalizedOtlpSessionSummary[] {
  const now = options.now ?? Date.now();
  if (!payload || typeof payload !== 'object') return [];

  const resourceSpans = (payload as Partial<ExportTraceServiceRequest>).resourceSpans;
  if (!Array.isArray(resourceSpans) || resourceSpans.length === 0) return [];

  // 1. Flatten all valid spans grouped by traceId
  const recordsByTrace = new Map<string, FlattenedSpanRecord[]>();

  for (const rs of resourceSpans) {
    if (!rs || typeof rs !== 'object') continue;
    const resourceAttrs = attributesToRecord(rs.resource?.attributes);
    for (const ss of rs.scopeSpans ?? []) {
      if (!ss || typeof ss !== 'object') continue;
      const scopeName = ss.scope?.name ?? '';
      for (const span of ss.spans ?? []) {
        if (!span || typeof span !== 'object') continue;
        const rawTraceId = typeof span.traceId === 'string' ? span.traceId.trim() : '';
        const rawSpanId = typeof span.spanId === 'string' ? span.spanId.trim() : '';
        if (!rawTraceId && !rawSpanId && !span.name) continue;

        const traceId = isValidTraceId(rawTraceId) ? rawTraceId.toLowerCase() : deriveTraceId(rawTraceId || 'otlp-trace');
        const spanId = isValidSpanId(rawSpanId) ? rawSpanId.toLowerCase() : deriveSpanId(rawSpanId || span.name || 'otlp-span');
        const rawParent = typeof span.parentSpanId === 'string' ? span.parentSpanId.trim() : '';
        const parentSpanId = rawParent && !ALL_ZEROS_RE.test(rawParent)
          ? (isValidSpanId(rawParent) ? rawParent.toLowerCase() : deriveSpanId(rawParent))
          : null;

        const attrs = attributesToRecord(span.attributes);
        const startMs = unixNanoToMs(span.startTimeUnixNano) || now;
        const parsedEndMs = unixNanoToMs(span.endTimeUnixNano);
        const isInProgress = parsedEndMs === 0;
        const endMs = isInProgress ? Math.max(startMs, now) : Math.max(startMs, parsedEndMs);

        const rec: FlattenedSpanRecord = {
          span,
          traceId,
          spanId,
          parentSpanId,
          attrs,
          resourceAttrs,
          scopeName,
          startMs,
          endMs,
          isError: isSpanError(span, attrs),
          isInProgress,
        };

        const list = recordsByTrace.get(traceId) ?? [];
        list.push(rec);
        recordsByTrace.set(traceId, list);
      }
    }
  }

  interface MutableSessionBucket {
    id: string;
    name: string;
    framework: DetectedAgentFramework;
    system: string;
    serviceName: string;
    sdkLanguage: string;
    traceId: string;
    anchorSpanId: string;
    anchorParentSpanId: string | null;
    explicitSubagent: boolean | null;
    explicitParentRef: string | null;
    explicitBehavior: string | null;
    model: string;
    anchorInputTokens: number;
    anchorOutputTokens: number;
    anchorTotalTokens: number;
    childInputTokens: number;
    childOutputTokens: number;
    childTotalTokens: number;
    spanCount: number;
    toolCalls: string[];
    latestToolName: string | null;
    latestToolEndMs: number;
    spanNames: string[];
    hasError: boolean;
    isInProgress: boolean;
    startedAt: number;
    updatedAt: number;
  }

  const summaries: NormalizedOtlpSessionSummary[] = [];

  // 2. Process each distributed trace to reconstruct Coordinator -> Subagent trees
  for (const [traceId, traceRecords] of recordsByTrace.entries()) {
    const spanById = new Map<string, FlattenedSpanRecord>();
    for (const rec of traceRecords) {
      spanById.set(rec.spanId, rec);
    }

    // Identify direct agent ownership per span
    const directAgentBySpanId = new Map<string, { agentKey: string; agentName: string; explicitSubagent: boolean | null }>();
    for (const rec of traceRecords) {
      const identity = extractExplicitAgentIdentity(rec);
      if (identity) {
        directAgentBySpanId.set(rec.spanId, identity);
      }
    }

    // Fallback: if no span in the trace carried explicit agent attributes, treat the root span / service as an agent
    if (directAgentBySpanId.size === 0 && traceRecords.length > 0) {
      const rootRec =
        traceRecords.find((r) => !r.parentSpanId || !spanById.has(r.parentSpanId)) ??
        traceRecords[0];
      const fallbackServiceName =
        getStringAttr(rootRec.resourceAttrs, ['service.name']) ??
        (rootRec.span.name || 'otlp-agent');
      directAgentBySpanId.set(rootRec.spanId, {
        agentKey: `${traceId}:${fallbackServiceName}`,
        agentName: fallbackServiceName,
        explicitSubagent: false,
      });
    }

    // Resolve owning agent for any span (walking parentSpanId chain)
    const resolveOwningAgentKey = (rec: FlattenedSpanRecord): string => {
      const direct = directAgentBySpanId.get(rec.spanId);
      if (direct) return direct.agentKey;

      let cursorParentId = rec.parentSpanId;
      const visited = new Set<string>([rec.spanId]);
      while (cursorParentId && !visited.has(cursorParentId)) {
        visited.add(cursorParentId);
        const ancestorIdentity = directAgentBySpanId.get(cursorParentId);
        if (ancestorIdentity) return ancestorIdentity.agentKey;
        cursorParentId = spanById.get(cursorParentId)?.parentSpanId ?? null;
      }

      // Attach unparented auxiliary spans to the first agent in this trace
      const firstIdentity = directAgentBySpanId.values().next().value as { agentKey: string } | undefined;
      return firstIdentity ? firstIdentity.agentKey : `${traceId}:default`;
    };

    const buckets = new Map<string, MutableSessionBucket>();
    // Map agentKey -> parent agentKey discovered via span hierarchy
    const parentAgentKeyMap = new Map<string, string>();

    for (const rec of traceRecords) {
      const ownerKey = resolveOwningAgentKey(rec);
      const directIdentity = directAgentBySpanId.get(rec.spanId);
      const framework = detectFramework(rec.attrs, rec.resourceAttrs, rec.scopeName);
      const serviceName = getStringAttr(rec.resourceAttrs, ['service.name']) ?? 'external-otel-agent';
      const sdkLanguage = getStringAttr(rec.resourceAttrs, ['telemetry.sdk.language']) ?? 'unknown';
      const system =
        getStringAttr(rec.attrs, [GEN_AI_ATTRS.SYSTEM, 'llm.system', 'llm.provider']) ??
        (framework !== 'generic-otlp' ? framework : 'opentelemetry');

      let bucket = buckets.get(ownerKey);
      if (!bucket) {
        bucket = {
          id: ownerKey,
          name: directIdentity?.agentName ?? serviceName,
          framework,
          system,
          serviceName,
          sdkLanguage,
          traceId,
          anchorSpanId: rec.spanId,
          anchorParentSpanId: rec.parentSpanId,
          explicitSubagent: directIdentity?.explicitSubagent ?? null,
          explicitParentRef: getStringAttr(rec.attrs, ['agent_monitor.parent.id', 'graph.node.parent_id']),
          explicitBehavior: getStringAttr(rec.attrs, ['agent_monitor.behavior']),
          model: 'unknown',
          anchorInputTokens: 0,
          anchorOutputTokens: 0,
          anchorTotalTokens: 0,
          childInputTokens: 0,
          childOutputTokens: 0,
          childTotalTokens: 0,
          spanCount: 0,
          toolCalls: [],
          latestToolName: null,
          latestToolEndMs: 0,
          spanNames: [],
          hasError: false,
          isInProgress: false,
          startedAt: rec.startMs,
          updatedAt: rec.endMs,
        };
        buckets.set(ownerKey, bucket);
      } else if (directIdentity && bucket.name === bucket.serviceName) {
        bucket.name = directIdentity.agentName;
      }

      if (directIdentity) {
        // Check if an ancestor span belongs to a DIFFERENT agent -> establishes Coordinator -> Subagent link!
        let cursorParentId = rec.parentSpanId;
        const visited = new Set<string>([rec.spanId]);
        while (cursorParentId && !visited.has(cursorParentId)) {
          visited.add(cursorParentId);
          const ancestorIdentity = directAgentBySpanId.get(cursorParentId);
          if (ancestorIdentity && ancestorIdentity.agentKey !== ownerKey) {
            if (!parentAgentKeyMap.has(ownerKey)) {
              parentAgentKeyMap.set(ownerKey, ancestorIdentity.agentKey);
            }
            break;
          }
          cursorParentId = spanById.get(cursorParentId)?.parentSpanId ?? null;
        }
      }

      if (bucket.framework === 'generic-otlp' && framework !== 'generic-otlp') {
        bucket.framework = framework;
      }
      if (bucket.system === 'opentelemetry' && system !== 'opentelemetry') {
        bucket.system = system;
      }

      const detectedModel = getStringAttr(rec.attrs, [
        GEN_AI_ATTRS.REQUEST_MODEL,
        GEN_AI_ATTRS.RESPONSE_MODEL,
        'llm.model_name',
        'ai.model.id',
      ]);
      if (detectedModel && (bucket.model === 'unknown' || detectedModel !== 'unknown')) {
        bucket.model = detectedModel;
      }

      const spanInput = getNumberAttr(rec.attrs, [
        GEN_AI_ATTRS.USAGE_INPUT_TOKENS,
        'gen_ai.usage.prompt_tokens',
        'llm.token_count.prompt',
        'ai.usage.promptTokens',
      ]);
      const spanOutput = getNumberAttr(rec.attrs, [
        GEN_AI_ATTRS.USAGE_OUTPUT_TOKENS,
        'gen_ai.usage.completion_tokens',
        'llm.token_count.completion',
        'ai.usage.completionTokens',
      ]);
      const spanTotal = getNumberAttr(rec.attrs, [
        GEN_AI_ATTRS.USAGE_TOTAL_TOKENS,
        'llm.token_count.total',
      ]);

      if (directIdentity && rec.spanId === bucket.anchorSpanId) {
        bucket.anchorInputTokens = Math.max(bucket.anchorInputTokens, spanInput);
        bucket.anchorOutputTokens = Math.max(bucket.anchorOutputTokens, spanOutput);
        bucket.anchorTotalTokens = Math.max(bucket.anchorTotalTokens, spanTotal);
      } else {
        bucket.childInputTokens += spanInput;
        bucket.childOutputTokens += spanOutput;
        bucket.childTotalTokens += spanTotal;
      }

      const toolName = extractSpanToolName(rec);
      if (toolName) {
        if (!bucket.toolCalls.includes(toolName)) {
          bucket.toolCalls.push(toolName);
        }
        if (rec.endMs >= bucket.latestToolEndMs) {
          bucket.latestToolEndMs = rec.endMs;
          bucket.latestToolName = toolName;
        }
      }

      bucket.spanCount += 1;
      if (rec.span.name) bucket.spanNames.push(rec.span.name);
      if (rec.isError) bucket.hasError = true;
      if (rec.isInProgress) bucket.isInProgress = true;
      bucket.startedAt = Math.min(bucket.startedAt, rec.startMs);
      bucket.updatedAt = Math.max(bucket.updatedAt, rec.endMs);
    }

    // Link explicit parent refs when matching another bucket in this trace
    for (const [key, bucket] of buckets.entries()) {
      if (!parentAgentKeyMap.has(key) && bucket.explicitParentRef) {
        if (buckets.has(bucket.explicitParentRef) && bucket.explicitParentRef !== key) {
          parentAgentKeyMap.set(key, bucket.explicitParentRef);
        }
      }
    }

    // Compute children & depth per bucket
    const childrenMap = new Map<string, string[]>();
    for (const [childKey, parentKey] of parentAgentKeyMap.entries()) {
      const list = childrenMap.get(parentKey) ?? [];
      list.push(childKey);
      childrenMap.set(parentKey, list);
    }

    const computeRootAndDepth = (key: string): { rootId: string; depth: number } => {
      let current = key;
      let depth = 0;
      const visited = new Set<string>([key]);
      while (parentAgentKeyMap.has(current)) {
        const next = parentAgentKeyMap.get(current)!;
        if (visited.has(next)) break;
        visited.add(next);
        current = next;
        depth += 1;
      }
      return { rootId: current, depth };
    };

    for (const [key, bucket] of buckets.entries()) {
      const parentSessionId = parentAgentKeyMap.get(key) ?? null;
      const { rootId, depth } = computeRootAndDepth(key);
      const isSubagent = Boolean(bucket.explicitSubagent || parentSessionId || depth > 0);

      const inputTokens = bucket.anchorInputTokens > 0
        ? Math.max(bucket.anchorInputTokens, bucket.childInputTokens)
        : bucket.childInputTokens;
      const outputTokens = bucket.anchorOutputTokens > 0
        ? Math.max(bucket.anchorOutputTokens, bucket.childOutputTokens)
        : bucket.childOutputTokens;
      const rawTotal = bucket.anchorTotalTokens > 0
        ? Math.max(bucket.anchorTotalTokens, bucket.childTotalTokens)
        : bucket.childTotalTokens;
      const totalTokens = Math.max(rawTotal, inputTokens + outputTokens);

      const behavior = mapInboundBehavior({
        hasError: bucket.hasError,
        isInProgress: bucket.isInProgress,
        latestToolName: bucket.latestToolName,
        explicitBehavior: bucket.explicitBehavior,
        spanNames: bucket.spanNames,
      });

      const status: NormalizedOtlpSessionSummary['status'] = bucket.hasError
        ? 'error'
        : bucket.isInProgress
          ? 'in_progress'
          : 'ok';

      const statusSummary = summarizeExecution({
        behavior,
        agentStatus: bucket.hasError ? 'error' : bucket.latestToolName ? 'tool' : undefined,
        agentEventData: bucket.latestToolName ? { name: bucket.latestToolName } : undefined,
        isSubagent,
      });

      summaries.push({
        id: key,
        sessionKey: `otlp:${bucket.framework}:${traceId.slice(0, 12)}:${key}`,
        name: bucket.name,
        emoji: FRAMEWORK_EMOJI[bucket.framework],
        framework: bucket.framework,
        system: bucket.system,
        serviceName: bucket.serviceName,
        sdkLanguage: bucket.sdkLanguage,
        traceId,
        spanId: bucket.anchorSpanId,
        parentSpanId: bucket.anchorParentSpanId,
        traceparent: formatTraceparent(traceId, bucket.anchorSpanId, true),
        model: bucket.model,
        modelProvider: bucket.system,
        behavior,
        officeState: behaviorToOfficeState(behavior),
        status,
        statusSummary,
        isSubagent,
        parentSessionId,
        rootSessionId: rootId,
        childSessionIds: childrenMap.get(key) ?? [],
        depth: isSubagent ? Math.max(1, depth) : 0,
        inputTokens,
        outputTokens,
        totalTokens,
        spanCount: bucket.spanCount,
        toolCalls: bucket.toolCalls,
        currentToolName: bucket.latestToolName,
        startedAt: bucket.startedAt,
        updatedAt: bucket.updatedAt,
        durationMs: Math.max(0, bucket.updatedAt - bucket.startedAt),
      });
    }
  }

  return summaries.sort((a, b) => b.updatedAt - a.updatedAt || a.depth - b.depth);
}

const AVATAR_PALETTE: AgentAvatar[] = ['robot', 'glasses', 'hoodie', 'wizard', 'alien', 'duckbot'];
const COLOR_PALETTE = ['#4FC3F7', '#66BB6A', '#FFCA28', '#AB47BC', '#26C6DA', '#FFA726'];

/**
 * Convert a normalized inbound OTLP session summary into AgentMonitor's native
 * `AgentConfig`, `AgentDashboardState`, and `GatewaySessionInfo` structures.
 */
export function otlpSummaryToAgentView(summary: NormalizedOtlpSessionSummary): {
  agent: AgentConfig;
  state: AgentDashboardState;
  gatewaySession: GatewaySessionInfo;
} {
  const hashIdx = hashLane32(summary.id, 0x12345678);
  const avatar = AVATAR_PALETTE[hashIdx % AVATAR_PALETTE.length];
  const color = COLOR_PALETTE[hashIdx % COLOR_PALETTE.length];

  const agent: AgentConfig = {
    id: summary.id,
    name: summary.name,
    emoji: summary.emoji,
    color,
    avatar,
    model: summary.model,
    modelProvider: summary.modelProvider,
    channel: `otlp/${summary.framework}`,
    sessionKey: summary.sessionKey,
    sessionKind: 'direct',
    isSubagent: summary.isSubagent,
    parentId: summary.parentSessionId,
    rootId: summary.rootSessionId,
    depth: summary.depth,
    subagentIds: summary.childSessionIds,
  };

  const state: AgentDashboardState = {
    behavior: summary.behavior,
    officeState: summary.officeState,
    currentTask: summary.status === 'in_progress'
      ? {
          id: `otlp-task-${summary.spanId}`,
          title: summary.currentToolName ? `Running ${summary.currentToolName}` : `${summary.framework} trace`,
          status: 'active',
          startedAt: summary.startedAt,
          tokenUsage: summary.totalTokens,
        }
      : null,
    taskHistory: summary.status !== 'in_progress'
      ? [
          {
            id: `otlp-task-${summary.spanId}`,
            title: `${summary.framework} trace (${summary.spanCount} spans)`,
            status: summary.status === 'error' ? 'failed' : 'completed',
            startedAt: summary.startedAt,
            completedAt: summary.updatedAt,
            tokenUsage: summary.totalTokens,
          },
        ]
      : [],
    tokenUsage: [
      {
        timestamp: summary.updatedAt,
        input: summary.inputTokens,
        output: summary.outputTokens,
        total: summary.totalTokens,
      },
    ],
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    totalTokens: summary.totalTokens,
    usageKnown: summary.totalTokens > 0,
    totalTasks: 1,
    lastActivity: summary.updatedAt,
    sessionLog: [
      `[OTLP] traceparent=${summary.traceparent}`,
      `[OTLP] framework=${summary.framework} service=${summary.serviceName} spans=${summary.spanCount}`,
      ...(summary.toolCalls.length > 0 ? [`[OTLP] tools=${summary.toolCalls.join(', ')}`] : []),
    ],
    toolName: summary.currentToolName,
    statusSummary: summary.statusSummary,
    uptime: summary.durationMs,
  };

  const gatewaySession: GatewaySessionInfo = {
    id: summary.id,
    key: summary.sessionKey,
    name: summary.name,
    emoji: summary.emoji,
    modelProvider: summary.modelProvider,
    model: summary.model,
    inputTokens: summary.inputTokens,
    outputTokens: summary.outputTokens,
    totalTokens: summary.totalTokens,
    usageKnown: summary.totalTokens > 0,
    contextTokens: summary.totalTokens,
    channel: `otlp/${summary.framework}`,
    kind: 'direct',
    behavior: summary.behavior,
    currentToolName: summary.currentToolName,
    statusSummary: summary.statusSummary,
    parentSessionId: summary.parentSessionId,
    rootSessionId: summary.rootSessionId,
    childSessionIds: summary.childSessionIds,
    depth: summary.depth,
    isActive: summary.status === 'in_progress',
    isSubagent: summary.isSubagent,
    lastActivity: summary.updatedAt,
    updatedAt: summary.updatedAt,
    aborted: false,
  };

  return { agent, state, gatewaySession };
}

// ---------------------------------------------------------------------------
// Bounded In-Memory OTLP Span Ring Buffer
// ---------------------------------------------------------------------------

export interface OtlpBufferStats {
  bufferedSpans: number;
  maxSpans: number;
  evictedSpans: number;
  totalSpansReceived: number;
  totalBatchesReceived: number;
  activeTraces: number;
  lastIngestedAt: number | null;
}

export interface OtlpIngestResult {
  acceptedSpans: number;
  rejectedSpans: number;
  evictedSpans: number;
  stats: OtlpBufferStats;
  sessions: NormalizedOtlpSessionSummary[];
}

interface BufferedSpanEntry {
  resource?: OtlpResource;
  scope?: OtlpInstrumentationScope;
  span: OtlpSpan;
  ingestedAt: number;
}

export class OtlpSpanRingBuffer {
  private readonly maxSpans: number;
  private entries: BufferedSpanEntry[] = [];
  private evictedSpans = 0;
  private totalSpansReceived = 0;
  private totalBatchesReceived = 0;
  private lastIngestedAt: number | null = null;

  constructor(maxSpans = 1000) {
    this.maxSpans = Math.max(1, Math.floor(maxSpans));
  }

  ingest(payload: ExportTraceServiceRequest, now = Date.now()): OtlpIngestResult {
    let acceptedSpans = 0;
    let rejectedSpans = 0;
    let evictedThisCall = 0;

    if (!payload || !Array.isArray(payload.resourceSpans)) {
      return {
        acceptedSpans: 0,
        rejectedSpans: 0,
        evictedSpans: 0,
        stats: this.getStats(),
        sessions: this.getSessions({ now }),
      };
    }

    this.totalBatchesReceived += 1;

    for (const rs of payload.resourceSpans) {
      if (!rs || typeof rs !== 'object' || !Array.isArray(rs.scopeSpans)) {
        rejectedSpans += 1;
        continue;
      }
      for (const ss of rs.scopeSpans) {
        if (!ss || typeof ss !== 'object' || !Array.isArray(ss.spans)) {
          rejectedSpans += 1;
          continue;
        }
        for (const span of ss.spans) {
          if (!span || typeof span !== 'object' || (!span.traceId && !span.spanId && !span.name)) {
            rejectedSpans += 1;
            continue;
          }
          const normalizedSpan: OtlpSpan = {
            ...span,
            traceId: isValidTraceId(span.traceId)
              ? span.traceId.toLowerCase()
              : deriveTraceId(span.traceId || 'otlp-trace'),
            spanId: isValidSpanId(span.spanId)
              ? span.spanId.toLowerCase()
              : deriveSpanId(span.spanId || span.name || 'otlp-span'),
            startTimeUnixNano: span.startTimeUnixNano || msToUnixNano(now),
            endTimeUnixNano: span.endTimeUnixNano || msToUnixNano(now),
          };

          this.entries.push({
            resource: rs.resource,
            scope: ss.scope,
            span: normalizedSpan,
            ingestedAt: now,
          });
          acceptedSpans += 1;
          this.totalSpansReceived += 1;
        }
      }
    }

    if (this.entries.length > this.maxSpans) {
      evictedThisCall = this.entries.length - this.maxSpans;
      this.entries.splice(0, evictedThisCall);
      this.evictedSpans += evictedThisCall;
    }

    if (acceptedSpans > 0) {
      this.lastIngestedAt = now;
    }

    return {
      acceptedSpans,
      rejectedSpans,
      evictedSpans: evictedThisCall,
      stats: this.getStats(),
      sessions: this.getSessions({ now }),
    };
  }

  getResourceSpans(filter?: { traceId?: string; limit?: number }): OtlpResourceSpans[] {
    const targetTrace = filter?.traceId?.trim().toLowerCase();
    let selected = targetTrace
      ? this.entries.filter((e) => e.span.traceId.toLowerCase() === targetTrace)
      : [...this.entries];

    if (filter?.limit && filter.limit > 0 && selected.length > filter.limit) {
      selected = selected.slice(-filter.limit);
    }

    if (selected.length === 0) return [];

    // Group by service.name + scope.name to keep compact, valid OTLP structure
    const grouped = new Map<string, { resource?: OtlpResource; scope?: OtlpInstrumentationScope; spans: OtlpSpan[] }>();
    for (const item of selected) {
      const serviceKey = JSON.stringify(item.resource?.attributes ?? []);
      const scopeKey = `${item.scope?.name ?? ''}@${item.scope?.version ?? ''}`;
      const compositeKey = `${serviceKey}::${scopeKey}`;
      const existing = grouped.get(compositeKey);
      if (existing) {
        existing.spans.push(item.span);
      } else {
        grouped.set(compositeKey, {
          resource: item.resource,
          scope: item.scope,
          spans: [item.span],
        });
      }
    }

    return Array.from(grouped.values()).map((group) => ({
      ...(group.resource ? { resource: group.resource } : {}),
      scopeSpans: [
        {
          ...(group.scope ? { scope: group.scope } : {}),
          spans: group.spans,
        },
      ],
    }));
  }

  getSessions(filter?: { traceId?: string; now?: number }): NormalizedOtlpSessionSummary[] {
    const resourceSpans = this.getResourceSpans({ traceId: filter?.traceId });
    if (resourceSpans.length === 0) return [];
    return parseOtlpTracePayload({ resourceSpans }, { now: filter?.now });
  }

  getStats(): OtlpBufferStats {
    const traceSet = new Set<string>();
    for (const entry of this.entries) {
      traceSet.add(entry.span.traceId);
    }
    return {
      bufferedSpans: this.entries.length,
      maxSpans: this.maxSpans,
      evictedSpans: this.evictedSpans,
      totalSpansReceived: this.totalSpansReceived,
      totalBatchesReceived: this.totalBatchesReceived,
      activeTraces: traceSet.size,
      lastIngestedAt: this.lastIngestedAt,
    };
  }

  clear(): void {
    this.entries = [];
    this.evictedSpans = 0;
    this.totalSpansReceived = 0;
    this.totalBatchesReceived = 0;
    this.lastIngestedAt = null;
  }
}

declare global {
  var __agentMonitorOtlpRingBuffer: OtlpSpanRingBuffer | undefined;
}

export function getGlobalOtlpRingBuffer(): OtlpSpanRingBuffer {
  if (!globalThis.__agentMonitorOtlpRingBuffer) {
    globalThis.__agentMonitorOtlpRingBuffer = new OtlpSpanRingBuffer(1000);
  }
  return globalThis.__agentMonitorOtlpRingBuffer;
}

// ---------------------------------------------------------------------------
// Ready-to-Use OpenTelemetry SDK Exporter Snippets (Python / Node / Collector)
// ---------------------------------------------------------------------------

export function buildPythonOtlpSnippet(origin = 'http://localhost:3000'): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const endpoint = `${cleanOrigin}/api/telemetry/otlp`;
  return `from opentelemetry import trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter

# Stream LangGraph / CrewAI / AutoGen / OpenAI Agents traces into AgentMonitor
provider = TracerProvider(resource=Resource.create({"service.name": "langgraph-team"}))
exporter = OTLPSpanExporter(
    endpoint="${endpoint}",
    headers={"Origin": "${cleanOrigin}", "Content-Type": "application/json"},
)
provider.add_span_processor(BatchSpanProcessor(exporter))
trace.set_tracer_provider(provider)`;
}

export function buildNodeOtlpSnippet(origin = 'http://localhost:3000'): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const endpoint = `${cleanOrigin}/api/telemetry/otlp`;
  return `import { NodeSDK } from '@opentelemetry/sdk-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';

// Stream TypeScript / Mastra / LangChain.js / Semantic Kernel spans into AgentMonitor
const sdk = new NodeSDK({
  resource: resourceFromAttributes({ 'service.name': 'ts-multi-agent' }),
  traceExporter: new OTLPTraceExporter({
    url: '${endpoint}',
    headers: { Origin: '${cleanOrigin}' },
  }),
});
sdk.start();`;
}
