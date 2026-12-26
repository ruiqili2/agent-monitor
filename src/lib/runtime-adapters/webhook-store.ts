// ============================================================================
// Webhook Subagent Farm Telemetry Store
// Bounded in-memory telemetry store for remote subagent farms, Python/TS
// scripts, LangGraph/CrewAI/AutoGen workflows, and Terminus workers.
// ============================================================================

import type { AgentBehavior } from '@/lib/types';
import {
  buildSessionStatusSummary,
  DEFAULT_ACTIVE_THRESHOLD_MS,
  DEFAULT_MAX_AGE_MS,
  inferModelProvider,
  isBehaviorActive,
  linkSessionHierarchy,
  mapToolToBehavior,
  normalizeBehavior,
  parseTimestampMs,
  sanitizeShortIdentifier,
  type RuntimeSessionRecord,
} from './types';

export type TelemetryEventType =
  | 'heartbeat'
  | 'session_start'
  | 'session_end'
  | 'tool_start'
  | 'tool_end'
  | 'token_update'
  | 'task_start'
  | 'task_complete'
  | 'error';

export interface TelemetryIngestEvent {
  // Identity
  sessionId?: string;
  agentId?: string;
  id?: string;
  name?: string;
  agentName?: string;
  emoji?: string;

  // Subagent Hierarchy & Workflow Metadata
  parentSessionId?: string | null;
  parentId?: string | null;
  parentAgentId?: string | null;
  isSubagent?: boolean;
  workflowId?: string | null;
  workflowName?: string | null;
  framework?: string | null;

  // Execution State & Tool Span
  eventType?: TelemetryEventType | string;
  behavior?: string;
  status?: string;
  toolName?: string | null;
  toolPhase?: string | null;
  statusSummary?: string | null;
  taskTitle?: string | null;

  // Model & Token Counters
  model?: string;
  modelProvider?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  contextTokens?: number;
  cacheReadTokens?: number;
  tokenMode?: 'cumulative' | 'delta';

  // Lifecycle & Timing
  timestamp?: number | string;
  aborted?: boolean;
}

export interface TelemetryEventLogEntry {
  seq: number;
  sessionId: string;
  eventType: string;
  behavior: AgentBehavior;
  toolName: string | null;
  totalTokens: number;
  timestamp: number;
}

export interface WebhookStoreOptions {
  maxSessions?: number;
  maxEventsLog?: number;
  sessionTtlMs?: number;
  staleActiveMs?: number;
}

export interface WebhookStoreStats {
  totalSessions: number;
  mainSessions: number;
  subagentSessions: number;
  activeSessions: number;
  totalTokens: number;
  ingestedEventsCount: number;
  lastIngestedAt: number | null;
}

function normalizeWebhookId(rawId: string): string {
  const clean = rawId.trim();
  return clean.startsWith('webhook:') ? clean : `webhook:${clean}`;
}

export class WebhookTelemetryStore {
  private readonly sessions = new Map<string, RuntimeSessionRecord>();
  private readonly eventLog: TelemetryEventLogEntry[] = [];
  private readonly maxSessions: number;
  private readonly maxEventsLog: number;
  private readonly sessionTtlMs: number;
  private readonly staleActiveMs: number;
  private seqCounter = 0;
  private lastIngestedAt: number | null = null;

  constructor(options: WebhookStoreOptions = {}) {
    this.maxSessions = Math.max(1, options.maxSessions ?? 250);
    this.maxEventsLog = Math.max(10, options.maxEventsLog ?? 500);
    this.sessionTtlMs = Math.max(1000, options.sessionTtlMs ?? DEFAULT_MAX_AGE_MS);
    this.staleActiveMs = Math.max(1000, options.staleActiveMs ?? DEFAULT_ACTIVE_THRESHOLD_MS);
  }

  /**
   * Ingest a single remote agent/subagent telemetry event and return the
   * updated normalized session record.
   */
  ingest(event: TelemetryIngestEvent, now: number = Date.now()): RuntimeSessionRecord {
    const rawId = sanitizeShortIdentifier(
      event.sessionId ?? event.agentId ?? event.id,
      96,
    );
    if (!rawId) {
      throw new Error('Telemetry event requires sessionId, agentId, or id');
    }

    const sessionId = normalizeWebhookId(rawId);
    const eventTs = parseTimestampMs(event.timestamp, now);
    this.pruneExpired(now);

    const existing = this.sessions.get(sessionId);

    const rawParent = sanitizeShortIdentifier(
      event.parentSessionId ?? event.parentId ?? event.parentAgentId,
      96,
    );
    const parentSessionId = rawParent
      ? normalizeWebhookId(rawParent)
      : (existing?.parentSessionId ?? null);
    const isSubagent =
      typeof event.isSubagent === 'boolean'
        ? event.isSubagent
        : Boolean(parentSessionId || existing?.isSubagent);

    const framework =
      sanitizeShortIdentifier(event.framework, 32) ??
      existing?.framework ??
      'webhook';
    const workflowId =
      sanitizeShortIdentifier(event.workflowId, 64) ??
      existing?.workflowId ??
      null;
    const workflowName =
      sanitizeShortIdentifier(event.workflowName, 64) ??
      existing?.workflowName ??
      null;

    const cleanName =
      sanitizeShortIdentifier(event.name ?? event.agentName, 64) ??
      existing?.name ??
      (isSubagent ? `Sub-${rawId.slice(0, 8)}` : `Worker-${rawId.slice(0, 8)}`);

    const model =
      sanitizeShortIdentifier(event.model, 64) ?? existing?.model ?? 'unknown';
    const modelProvider =
      sanitizeShortIdentifier(event.modelProvider, 32) ??
      existing?.modelProvider ??
      inferModelProvider(model, framework);

    // Token counters (supports both cumulative snapshots and delta increments)
    const tokenMode = event.tokenMode === 'delta' ? 'delta' : 'cumulative';
    const prevInput = existing?.inputTokens ?? 0;
    const prevOutput = existing?.outputTokens ?? 0;
    const prevCacheRead = existing?.cacheReadTokens ?? 0;

    const evtInput =
      typeof event.inputTokens === 'number' && Number.isFinite(event.inputTokens)
        ? Math.max(0, Math.round(event.inputTokens))
        : null;
    const evtOutput =
      typeof event.outputTokens === 'number' && Number.isFinite(event.outputTokens)
        ? Math.max(0, Math.round(event.outputTokens))
        : null;
    const evtTotal =
      typeof event.totalTokens === 'number' && Number.isFinite(event.totalTokens)
        ? Math.max(0, Math.round(event.totalTokens))
        : null;
    const evtCacheRead =
      typeof event.cacheReadTokens === 'number' && Number.isFinite(event.cacheReadTokens)
        ? Math.max(0, Math.round(event.cacheReadTokens))
        : null;

    let inputTokens = prevInput;
    let outputTokens = prevOutput;
    let cacheReadTokens = prevCacheRead;
    let totalTokens = existing?.totalTokens ?? 0;

    if (tokenMode === 'delta') {
      inputTokens += evtInput ?? 0;
      outputTokens += evtOutput ?? 0;
      cacheReadTokens += evtCacheRead ?? 0;
      totalTokens =
        evtTotal !== null && evtInput === null && evtOutput === null
          ? totalTokens + evtTotal
          : inputTokens + outputTokens;
    } else {
      if (evtInput !== null) inputTokens = evtInput;
      if (evtOutput !== null) outputTokens = evtOutput;
      if (evtCacheRead !== null) cacheReadTokens = evtCacheRead;
      if (evtTotal !== null) {
        totalTokens = Math.max(evtTotal, inputTokens + outputTokens);
      } else if (evtInput !== null || evtOutput !== null) {
        totalTokens = inputTokens + outputTokens;
      }
    }

    const usageKnown =
      Boolean(existing?.usageKnown) ||
      evtInput !== null ||
      evtOutput !== null ||
      evtTotal !== null;

    const contextTokens =
      typeof event.contextTokens === 'number' && event.contextTokens > 0
        ? Math.round(event.contextTokens)
        : (existing?.contextTokens || totalTokens);

    // Tool span & behavior state machine
    const eventType = sanitizeShortIdentifier(event.eventType, 32) ?? 'heartbeat';
    const statusLower = event.status?.trim().toLowerCase() ?? '';
    const aborted =
      typeof event.aborted === 'boolean'
        ? event.aborted
        : statusLower === 'aborted';

    let currentToolName: string | null = existing?.currentToolName ?? null;
    let currentToolPhase: string | null = existing?.currentToolPhase ?? null;

    if (
      eventType === 'tool_end' ||
      eventType === 'session_end' ||
      eventType === 'task_complete' ||
      event.toolPhase === 'complete' ||
      event.toolName === null ||
      statusLower === 'completed' ||
      statusLower === 'idle'
    ) {
      currentToolName = null;
      currentToolPhase = null;
    } else if (typeof event.toolName === 'string' && event.toolName.trim().length > 0) {
      currentToolName = sanitizeShortIdentifier(event.toolName, 48);
      currentToolPhase = sanitizeShortIdentifier(event.toolPhase, 24) ?? 'running';
    }

    let behavior: AgentBehavior;
    if (aborted) {
      behavior = 'dead';
      currentToolName = null;
      currentToolPhase = null;
    } else if (event.behavior) {
      behavior = normalizeBehavior(event.behavior, 'working');
    } else if (eventType === 'error' || statusLower === 'error' || statusLower === 'failed') {
      behavior = 'panicking';
    } else if (currentToolName) {
      behavior = mapToolToBehavior(currentToolName);
    } else if (
      eventType === 'session_end' ||
      eventType === 'task_complete' ||
      statusLower === 'completed'
    ) {
      behavior = 'reporting';
    } else if (statusLower === 'idle') {
      behavior = 'idle';
    } else if (statusLower === 'thinking' || statusLower === 'planning') {
      behavior = 'thinking';
    } else if (
      eventType === 'task_start' ||
      eventType === 'session_start' ||
      statusLower === 'running' ||
      statusLower === 'working'
    ) {
      behavior = 'working';
    } else {
      behavior = (existing?.behavior as AgentBehavior | undefined) ?? 'working';
    }

    const cleanTaskTitle = sanitizeShortIdentifier(event.taskTitle, 72);
    const explicitSummary =
      sanitizeShortIdentifier(event.statusSummary, 96) ?? cleanTaskTitle;

    const previewSegments = [
      framework.toUpperCase(),
      workflowName ? `workflow:${workflowName}` : workflowId ? `wf:${workflowId}` : null,
      cleanTaskTitle ? `task:${cleanTaskTitle}` : null,
      currentToolName ? `tool:${currentToolName}` : null,
    ].filter(Boolean);

    const record: RuntimeSessionRecord = {
      id: sessionId,
      key: sessionId,
      name: cleanName,
      emoji:
        sanitizeShortIdentifier(event.emoji, 8) ??
        existing?.emoji ??
        (isSubagent ? '🐝' : '📡'),
      modelProvider,
      model,
      inputTokens,
      outputTokens,
      totalTokens,
      usageKnown,
      contextTokens,
      cacheReadTokens,
      channel: `webhook:${framework}`,
      kind: workflowId ? 'group' : 'direct',
      label: workflowName ?? framework,
      displayName: cleanName,
      derivedTitle: workflowName ? `${cleanName} (${workflowName})` : cleanName,
      lastMessagePreview: previewSegments.join(' • '),
      behavior,
      chatStatus: behavior === 'reporting' ? 'final' : isBehaviorActive(behavior) ? 'delta' : null,
      agentStatus: currentToolName ? 'tool' : isBehaviorActive(behavior) ? 'assistant' : null,
      agentEventData: currentToolName
        ? { name: currentToolName, phase: currentToolPhase }
        : null,
      currentToolName,
      currentToolPhase,
      statusSummary: buildSessionStatusSummary({
        behavior,
        isSubagent,
        currentToolName,
        currentToolPhase,
        explicitSummary,
      }),
      parentSessionId,
      parentSessionKey: parentSessionId,
      rootSessionId: parentSessionId ?? sessionId,
      childSessionIds: [],
      depth: isSubagent ? 1 : 0,
      sendPolicy: 'deny',
      isActive: isBehaviorActive(behavior),
      isSubagent,
      lastActivity: Math.max(existing?.lastActivity ?? 0, eventTs),
      updatedAt: existing?.updatedAt ?? eventTs,
      aborted,
      runtimeSource: 'webhook',
      framework,
      workflowId,
      workflowName,
    };

    // Enforce bounded capacity (evict oldest session when full)
    if (!this.sessions.has(sessionId) && this.sessions.size >= this.maxSessions) {
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of this.sessions.entries()) {
        if (v.lastActivity < oldestTs) {
          oldestTs = v.lastActivity;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        this.sessions.delete(oldestKey);
      }
    }

    this.sessions.set(sessionId, record);
    this.seqCounter += 1;
    this.lastIngestedAt = now;

    this.eventLog.push({
      seq: this.seqCounter,
      sessionId,
      eventType,
      behavior,
      toolName: currentToolName,
      totalTokens,
      timestamp: eventTs,
    });
    if (this.eventLog.length > this.maxEventsLog) {
      this.eventLog.splice(0, this.eventLog.length - this.maxEventsLog);
    }

    return record;
  }

  /** Ingest a batch of telemetry events atomically. */
  ingestBatch(
    events: TelemetryIngestEvent[],
    now: number = Date.now(),
  ): RuntimeSessionRecord[] {
    const updatedIds = new Set<string>();
    for (const evt of events) {
      const rec = this.ingest(evt, now);
      updatedIds.add(rec.id);
    }
    const all = this.getSessions({ now });
    return all.filter((s) => updatedIds.has(s.id));
  }

  /**
   * Retrieve normalized sessions with parent-child links resolved and stale
   * active sessions decayed to `idle` if no heartbeat arrived within `staleActiveMs`.
   */
  getSessions(
    filter: {
      framework?: string | null;
      workflowId?: string | null;
      activeOnly?: boolean;
      now?: number;
    } = {},
  ): RuntimeSessionRecord[] {
    const now = filter.now ?? Date.now();
    this.pruneExpired(now);

    const cloned: RuntimeSessionRecord[] = [];
    for (const sess of this.sessions.values()) {
      const copy: RuntimeSessionRecord = {
        ...sess,
        childSessionIds: [...(sess.childSessionIds ?? [])],
      };

      // Decay un-heartbeated active workers gracefully to idle
      if (copy.isActive && now - copy.lastActivity > this.staleActiveMs) {
        copy.behavior = 'idle';
        copy.isActive = false;
        copy.currentToolName = null;
        copy.currentToolPhase = null;
        copy.chatStatus = null;
        copy.agentStatus = null;
        copy.statusSummary = buildSessionStatusSummary({
          behavior: 'idle',
          isSubagent: copy.isSubagent,
        });
      }

      if (filter.framework && copy.framework !== filter.framework) continue;
      if (filter.workflowId && copy.workflowId !== filter.workflowId) continue;
      if (filter.activeOnly && !copy.isActive) continue;

      cloned.push(copy);
    }

    return linkSessionHierarchy(cloned).sort(
      (a, b) => b.lastActivity - a.lastActivity,
    );
  }

  getRecentEvents(limit = 50): TelemetryEventLogEntry[] {
    return this.eventLog.slice(-Math.max(1, limit)).reverse();
  }

  getStats(now: number = Date.now()): WebhookStoreStats {
    const sessions = this.getSessions({ now });
    let subagentSessions = 0;
    let activeSessions = 0;
    let totalTokens = 0;

    for (const s of sessions) {
      if (s.isSubagent) subagentSessions += 1;
      if (s.isActive) activeSessions += 1;
      totalTokens += s.totalTokens;
    }

    return {
      totalSessions: sessions.length,
      mainSessions: sessions.length - subagentSessions,
      subagentSessions,
      activeSessions,
      totalTokens,
      ingestedEventsCount: this.seqCounter,
      lastIngestedAt: this.lastIngestedAt,
    };
  }

  removeSession(idOrRawId: string): boolean {
    const normalized = normalizeWebhookId(idOrRawId);
    return this.sessions.delete(normalized) || this.sessions.delete(idOrRawId);
  }

  removeWorkflow(workflowId: string): number {
    let removed = 0;
    for (const [k, v] of this.sessions.entries()) {
      if (v.workflowId === workflowId) {
        this.sessions.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): number {
    const count = this.sessions.size;
    this.sessions.clear();
    this.eventLog.length = 0;
    return count;
  }

  private pruneExpired(now: number): void {
    for (const [key, sess] of this.sessions.entries()) {
      if (now - sess.lastActivity > this.sessionTtlMs) {
        this.sessions.delete(key);
      }
    }
  }
}

const GLOBAL_WEBHOOK_STORE_KEY = '__agentMonitorWebhookTelemetryStore__';

export function getWebhookTelemetryStore(): WebhookTelemetryStore {
  const g = globalThis as unknown as Record<string, WebhookTelemetryStore | undefined>;
  if (!g[GLOBAL_WEBHOOK_STORE_KEY]) {
    g[GLOBAL_WEBHOOK_STORE_KEY] = new WebhookTelemetryStore();
  }
  return g[GLOBAL_WEBHOOK_STORE_KEY]!;
}
