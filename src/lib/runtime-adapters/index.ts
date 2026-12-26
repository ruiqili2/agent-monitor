// ============================================================================
// Universal Multi-Runtime Discovery & Normalization Registry
// Aggregates OpenClaw Gateway, Claude Code, GitHub Copilot CLI, OpenAI Codex,
// and Remote Webhook Subagent Farms into unified GatewaySessionInfo records.
// ============================================================================

import {
  getGatewayConnection,
  readOpenClawConfig,
  type SessionsListResult,
} from '@/lib/gateway-connection';
import {
  executionStateToBehavior,
  getToolSnapshot,
  isActiveBehavior,
  summarizeExecution,
} from '@/lib/state-mapper';
import { discoverClaudeCodeSessions } from './claude-code-adapter';
import { discoverCodexSessions } from './codex-adapter';
import { discoverCopilotCliSessions } from './copilot-cli-adapter';
import {
  ALL_RUNTIME_SOURCE_IDS,
  DEFAULT_MAX_AGE_MS,
  linkSessionHierarchy,
  type RuntimeAdapterResult,
  type RuntimeHealthStatus,
  type RuntimeSessionRecord,
  type RuntimesDiscoveryResponse,
  type RuntimeSourceId,
  type RuntimeSourceSummary,
} from './types';
import {
  getWebhookTelemetryStore,
  WebhookTelemetryStore,
} from './webhook-store';

export * from './types';
export * from './claude-code-adapter';
export * from './copilot-cli-adapter';
export * from './codex-adapter';
export * from './webhook-store';

export interface RuntimeSourceMetadata {
  id: RuntimeSourceId;
  label: string;
  emoji: string;
  description: string;
}

export const RUNTIME_SOURCE_METADATA: Record<RuntimeSourceId, RuntimeSourceMetadata> = {
  openclaw: {
    id: 'openclaw',
    label: 'OpenClaw Gateway',
    emoji: '🦞',
    description: 'Local OpenClaw WebSocket gateway & subagent sessions',
  },
  'claude-code': {
    id: 'claude-code',
    label: 'Claude Code',
    emoji: '🟠',
    description: 'Local ~/.claude/projects transcripts & sidechain subagents (<= 24h)',
  },
  'copilot-cli': {
    id: 'copilot-cli',
    label: 'GitHub Copilot',
    emoji: '🐙',
    description: 'Local ~/.copilot/session-state events, tools & background agents (<= 24h)',
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    emoji: '🟢',
    description: 'Local ~/.codex/sessions rollouts, shell spans & token usage (<= 24h)',
  },
  webhook: {
    id: 'webhook',
    label: 'Webhook Subagent Farm',
    emoji: '📡',
    description: 'Remote HTTP push ingest for LangGraph, CrewAI, AutoGen & worker farms',
  },
};

export interface RuntimeRegistryState {
  enabledSources: Record<RuntimeSourceId, boolean>;
  pathOverrides: Partial<Record<'claude-code' | 'copilot-cli' | 'codex', string | null>>;
  openclawResolver: (() => Promise<RuntimeAdapterResult>) | null;
}

const GLOBAL_RUNTIME_REGISTRY_KEY = '__agentMonitorRuntimeRegistry__';

function createInitialEnabledSources(): Record<RuntimeSourceId, boolean> {
  return {
    openclaw: process.env.AGENT_MONITOR_DISABLE_OPENCLAW !== '1',
    'claude-code': process.env.AGENT_MONITOR_DISABLE_CLAUDE_CODE !== '1',
    'copilot-cli': process.env.AGENT_MONITOR_DISABLE_COPILOT_CLI !== '1',
    codex: process.env.AGENT_MONITOR_DISABLE_CODEX !== '1',
    webhook: process.env.AGENT_MONITOR_DISABLE_WEBHOOK !== '1',
  };
}

function getRegistryState(): RuntimeRegistryState {
  const g = globalThis as unknown as Record<string, RuntimeRegistryState | undefined>;
  if (!g[GLOBAL_RUNTIME_REGISTRY_KEY]) {
    g[GLOBAL_RUNTIME_REGISTRY_KEY] = {
      enabledSources: createInitialEnabledSources(),
      pathOverrides: {},
      openclawResolver: null,
    };
  }
  return g[GLOBAL_RUNTIME_REGISTRY_KEY]!;
}

export function isValidRuntimeSourceId(value: unknown): value is RuntimeSourceId {
  return (
    typeof value === 'string' &&
    (ALL_RUNTIME_SOURCE_IDS as readonly string[]).includes(value)
  );
}

export function getRuntimeSourcePreferences(): Record<RuntimeSourceId, boolean> {
  return { ...getRegistryState().enabledSources };
}

export function setRuntimeSourceEnabled(
  source: RuntimeSourceId,
  enabled: boolean,
): Record<RuntimeSourceId, boolean> {
  const state = getRegistryState();
  state.enabledSources[source] = Boolean(enabled);
  return { ...state.enabledSources };
}

export function setRuntimeSourcesConfig(
  patch: Partial<Record<RuntimeSourceId, boolean>>,
): Record<RuntimeSourceId, boolean> {
  const state = getRegistryState();
  for (const source of ALL_RUNTIME_SOURCE_IDS) {
    if (typeof patch[source] === 'boolean') {
      state.enabledSources[source] = patch[source]!;
    }
  }
  return { ...state.enabledSources };
}

/**
 * Configure adapter directory overrides or custom OpenClaw resolver
 * (used for isolated testing without touching real user home directories).
 */
export function configureRuntimeAdapters(options: {
  enabledSources?: Partial<Record<RuntimeSourceId, boolean>>;
  pathOverrides?: Partial<Record<'claude-code' | 'copilot-cli' | 'codex', string | null>>;
  openclawResolver?: (() => Promise<RuntimeAdapterResult>) | null;
}): void {
  const state = getRegistryState();
  if (options.enabledSources) {
    setRuntimeSourcesConfig(options.enabledSources);
  }
  if (options.pathOverrides) {
    state.pathOverrides = {
      ...state.pathOverrides,
      ...options.pathOverrides,
    };
  }
  if (options.openclawResolver !== undefined) {
    state.openclawResolver = options.openclawResolver;
  }
}

export function resetRuntimeAdaptersConfig(): void {
  const g = globalThis as unknown as Record<string, RuntimeRegistryState | undefined>;
  g[GLOBAL_RUNTIME_REGISTRY_KEY] = {
    enabledSources: createInitialEnabledSources(),
    pathOverrides: {},
    openclawResolver: null,
  };
}

function canonicalOpenClawKey(key: string): string {
  if (key.includes('subagent')) return key;
  const parts = key.split(':');
  if (parts[0] === 'agent' && parts[1]) {
    return parts.slice(0, 2).join(':');
  }
  return key;
}

function inferOpenClawParentKey(key: string): string | null {
  const parts = key.split(':');
  const idx = parts.lastIndexOf('subagent');
  if (idx <= 1) return null;
  return parts.slice(0, idx).join(':');
}

/**
 * Safely probe OpenClaw Gateway sessions with a fast timeout so multi-runtime
 * discovery never blocks when OpenClaw is unconfigured or offline.
 */
export async function discoverOpenClawSessions(options: {
  enabled?: boolean;
  timeoutMs?: number;
} = {}): Promise<RuntimeAdapterResult> {
  const state = getRegistryState();
  const enabled = options.enabled ?? state.enabledSources.openclaw;

  if (state.openclawResolver) {
    const custom = await state.openclawResolver();
    return {
      ...custom,
      enabled,
      sessions: enabled ? custom.sessions : [],
    };
  }

  const config = readOpenClawConfig();
  if (!config) {
    return {
      source: 'openclaw',
      available: false,
      enabled,
      detectedPath: null,
      sessions: [],
    };
  }

  if (!enabled) {
    return {
      source: 'openclaw',
      available: true,
      enabled: false,
      detectedPath: config.url,
      sessions: [],
    };
  }

  const timeoutMs = options.timeoutMs ?? 1500;
  try {
    const gw = getGatewayConnection();
    const result = await Promise.race<SessionsListResult>([
      gw.request<SessionsListResult>('sessions.list', {}),
      new Promise<SessionsListResult>((_, reject) => {
        setTimeout(() => reject(new Error('OpenClaw gateway probe timed out')), timeoutMs);
      }),
    ]);

    const liveStates = gw.getSessionStates();
    const knownAgents = gw.getAgents();
    const now = Date.now();

    const mapped: RuntimeSessionRecord[] = (result.sessions ?? []).map((s) => {
      const isSubagent = s.key.includes('subagent');
      const liveState = liveStates.get(s.key);
      const behavior = executionStateToBehavior(liveState, s.abortedLastRun);
      const isActive = isActiveBehavior(behavior);
      const { toolName, toolPhase } = getToolSnapshot(liveState?.agentEventData);

      const keyParts = s.key.split(':');
      const agentId = keyParts[0] === 'agent' && keyParts[1] ? keyParts[1] : 'main';
      const agentInfo = liveState?.agent ?? knownAgents.get(agentId);

      let agentName: string;
      if (agentInfo?.identity?.name ?? agentInfo?.name) {
        agentName = (agentInfo.identity?.name ?? agentInfo.name)!;
      } else if (isSubagent) {
        const subId = keyParts[keyParts.length - 1] ?? '';
        agentName = `Sub-${subId.slice(0, 6)}`;
      } else {
        agentName = agentId.charAt(0).toUpperCase() + agentId.slice(1);
      }

      const usageKnown =
        typeof s.inputTokens === 'number' ||
        typeof s.outputTokens === 'number' ||
        typeof s.totalTokens === 'number';
      const ts = s.updatedAt ?? now;

      return {
        id: s.sessionId ?? s.key,
        key: s.key,
        name: agentName,
        emoji: agentInfo?.identity?.emoji ?? '🦞',
        modelProvider: s.modelProvider ?? null,
        model: s.model ?? 'unknown',
        inputTokens: s.inputTokens ?? 0,
        outputTokens: s.outputTokens ?? 0,
        totalTokens: s.totalTokens ?? 0,
        usageKnown,
        contextTokens: s.contextTokens ?? 0,
        channel: s.lastChannel ?? s.channel ?? 'openclaw',
        kind: s.kind ?? 'unknown',
        label: s.label ?? null,
        displayName: s.displayName ?? null,
        derivedTitle: s.derivedTitle ?? null,
        lastMessagePreview: s.lastMessagePreview ?? null,
        chatStatus: liveState?.chatStatus ?? null,
        agentStatus: liveState?.agentStatus ?? null,
        agentEventData: liveState?.agentEventData ?? null,
        currentToolName: toolName,
        currentToolPhase: toolPhase,
        statusSummary: summarizeExecution({
          behavior,
          agentStatus: liveState?.agentStatus ?? null,
          chatStatus: liveState?.chatStatus ?? null,
          agentEventData: liveState?.agentEventData ?? null,
          isSubagent,
        }),
        parentSessionId: null,
        parentSessionKey: inferOpenClawParentKey(s.key),
        rootSessionId: null,
        childSessionIds: [],
        depth: s.key.split(':').filter((part) => part === 'subagent').length,
        sendPolicy: s.sendPolicy ?? null,
        thinkingLevel: s.thinkingLevel ?? null,
        verboseLevel: s.verboseLevel ?? null,
        reasoningLevel: s.reasoningLevel ?? null,
        elevatedLevel: s.elevatedLevel ?? null,
        avatarUrl: agentInfo?.identity?.avatarUrl ?? null,
        identityTheme: agentInfo?.identity?.theme ?? null,
        lastRunId: liveState?.lastRunId ?? null,
        behavior,
        isActive,
        isSubagent,
        lastActivity: ts,
        updatedAt: ts,
        aborted: s.abortedLastRun ?? false,
        runtimeSource: 'openclaw',
        framework: 'openclaw',
      };
    });

    // Deduplicate primary sessions by canonical key
    const dedupMap = new Map<string, RuntimeSessionRecord>();
    for (const sess of mapped) {
      const groupKey = sess.isSubagent ? sess.key : canonicalOpenClawKey(sess.key);
      const existing = dedupMap.get(groupKey);
      if (
        !existing ||
        sess.totalTokens > existing.totalTokens ||
        (sess.totalTokens === existing.totalTokens && sess.lastActivity > existing.lastActivity)
      ) {
        dedupMap.set(groupKey, sess);
      }
    }

    const deduped = Array.from(dedupMap.values());
    const byCanonical = new Map<string, RuntimeSessionRecord>();
    for (const sess of deduped) {
      byCanonical.set(sess.key, sess);
      byCanonical.set(canonicalOpenClawKey(sess.key), sess);
    }
    for (const sess of deduped) {
      if (sess.parentSessionKey) {
        const parent =
          byCanonical.get(sess.parentSessionKey) ??
          byCanonical.get(canonicalOpenClawKey(sess.parentSessionKey));
        if (parent) {
          sess.parentSessionId = parent.id;
          sess.parentSessionKey = parent.key;
        }
      }
    }

    return {
      source: 'openclaw',
      available: true,
      enabled: true,
      detectedPath: config.url,
      sessions: linkSessionHierarchy(deduped),
    };
  } catch (err) {
    return {
      source: 'openclaw',
      available: false,
      enabled: true,
      detectedPath: config.url,
      sessions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface DiscoverAllRuntimesOptions {
  includeSessions?: boolean;
  onlySources?: RuntimeSourceId[];
  enabledSourcesOverride?: Partial<Record<RuntimeSourceId, boolean>>;
  maxAgeMs?: number;
  now?: number;
  pathOverrides?: Partial<Record<'claude-code' | 'copilot-cli' | 'codex', string>>;
  webhookStore?: WebhookTelemetryStore;
  openclawResolver?: () => Promise<RuntimeAdapterResult>;
}

function buildSourceSummary(result: RuntimeAdapterResult): RuntimeSourceSummary {
  const meta = RUNTIME_SOURCE_METADATA[result.source];
  let subagentCount = 0;
  let activeSessionCount = 0;
  let totalTokens = 0;
  let lastUpdatedAt: number | null = null;

  for (const sess of result.sessions) {
    if (sess.isSubagent) subagentCount += 1;
    if (sess.isActive) activeSessionCount += 1;
    totalTokens += sess.totalTokens;
    if (lastUpdatedAt === null || sess.lastActivity > lastUpdatedAt) {
      lastUpdatedAt = sess.lastActivity;
    }
  }

  let status: RuntimeHealthStatus;
  if (!result.enabled) {
    status = 'disabled';
  } else if (result.error && result.source !== 'openclaw') {
    status = 'error';
  } else if (!result.available) {
    status = 'unavailable';
  } else if (result.sessions.length > 0) {
    status = 'online';
  } else {
    status = 'idle';
  }

  return {
    id: result.source,
    label: meta.label,
    emoji: meta.emoji,
    description: meta.description,
    available: result.available,
    enabled: result.enabled,
    status,
    sessionCount: result.sessions.length,
    mainSessionCount: result.sessions.length - subagentCount,
    subagentCount,
    activeSessionCount,
    totalTokens,
    detectedPath: result.detectedPath,
    lastUpdatedAt,
    error: result.error ?? null,
  };
}

/**
 * Discover availability, session/subagent counts, and (optionally) merged
 * normalized `GatewaySessionInfo[]` across all 5 runtime sources.
 */
export async function discoverAllRuntimes(
  options: DiscoverAllRuntimesOptions = {},
): Promise<RuntimesDiscoveryResponse> {
  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const registry = getRegistryState();

  const effectiveEnabled: Record<RuntimeSourceId, boolean> = {
    ...registry.enabledSources,
    ...(options.enabledSourcesOverride ?? {}),
  };

  if (options.onlySources && options.onlySources.length > 0) {
    const allowed = new Set<RuntimeSourceId>(options.onlySources);
    for (const id of ALL_RUNTIME_SOURCE_IDS) {
      effectiveEnabled[id] = allowed.has(id);
    }
  }

  const claudePath =
    options.pathOverrides?.['claude-code'] ??
    registry.pathOverrides['claude-code'] ??
    undefined;
  const copilotPath =
    options.pathOverrides?.['copilot-cli'] ??
    registry.pathOverrides['copilot-cli'] ??
    undefined;
  const codexPath =
    options.pathOverrides?.codex ??
    registry.pathOverrides.codex ??
    undefined;

  const openclawPromise = options.openclawResolver
    ? options.openclawResolver().then((res) => ({
        ...res,
        enabled: effectiveEnabled.openclaw,
        sessions: effectiveEnabled.openclaw ? res.sessions : [],
      }))
    : discoverOpenClawSessions({ enabled: effectiveEnabled.openclaw });

  const claudeResult = discoverClaudeCodeSessions({
    baseDir: claudePath,
    optIn: effectiveEnabled['claude-code'],
    maxAgeMs,
    now,
  });
  if (!effectiveEnabled['claude-code']) {
    claudeResult.enabled = false;
    claudeResult.sessions = [];
  }

  const copilotResult = discoverCopilotCliSessions({
    baseDir: copilotPath,
    optIn: effectiveEnabled['copilot-cli'],
    maxAgeMs,
    now,
  });
  if (!effectiveEnabled['copilot-cli']) {
    copilotResult.enabled = false;
    copilotResult.sessions = [];
  }

  const codexResult = discoverCodexSessions({
    baseDir: codexPath,
    optIn: effectiveEnabled.codex,
    maxAgeMs,
    now,
  });
  if (!effectiveEnabled.codex) {
    codexResult.enabled = false;
    codexResult.sessions = [];
  }

  const webhookStore = options.webhookStore ?? getWebhookTelemetryStore();
  const webhookResult: RuntimeAdapterResult = {
    source: 'webhook',
    available: true,
    enabled: effectiveEnabled.webhook,
    detectedPath: '/api/telemetry/ingest',
    sessions: effectiveEnabled.webhook ? webhookStore.getSessions({ now }) : [],
  };

  const openclawResult = await openclawPromise;

  const orderedResults: RuntimeAdapterResult[] = [
    openclawResult,
    claudeResult,
    copilotResult,
    codexResult,
    webhookResult,
  ];

  const sources = orderedResults.map(buildSourceSummary);

  const totals = {
    availableSources: sources.filter((s) => s.available).length,
    enabledSources: sources.filter((s) => s.enabled).length,
    totalSessions: sources.reduce((sum, s) => sum + s.sessionCount, 0),
    mainSessions: sources.reduce((sum, s) => sum + s.mainSessionCount, 0),
    subagentSessions: sources.reduce((sum, s) => sum + s.subagentCount, 0),
    activeSessions: sources.reduce((sum, s) => sum + s.activeSessionCount, 0),
    totalTokens: sources.reduce((sum, s) => sum + s.totalTokens, 0),
  };

  const response: RuntimesDiscoveryResponse = {
    ok: true,
    timestamp: now,
    sources,
    totals,
  };

  if (options.includeSessions) {
    const merged: RuntimeSessionRecord[] = [];
    for (const res of orderedResults) {
      if (res.enabled) {
        merged.push(...res.sessions);
      }
    }
    merged.sort((a, b) => {
      if (a.isActive !== b.isActive) return Number(b.isActive) - Number(a.isActive);
      return b.lastActivity - a.lastActivity;
    });
    response.sessions = merged;
  }

  return response;
}
