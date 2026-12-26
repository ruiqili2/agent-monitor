// ============================================================================
// Multi-Agent Guardrails, Anomaly Detection & 429/Throughput Health Engine
// ============================================================================

import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
} from './types';
import { formatTokens, isActiveBehavior } from './state-mapper';

// ---------------------------------------------------------------------------
// Types & Policy Definitions
// ---------------------------------------------------------------------------

export type GuardrailSeverity = 'critical' | 'warning' | 'info';

export type GuardrailCategory =
  | 'rate_limit'
  | 'concurrency_saturation'
  | 'context_cliff'
  | 'runaway_tokens'
  | 'zombie_subagent'
  | 'error_cascade';

export type GuardrailRemediation =
  | 'compact'
  | 'restart'
  | 'pause_autowork'
  | 'throttle_fanout'
  | 'inspect';

export interface GuardrailPolicy {
  /** Safe concurrent active subagents before fan-out saturation */
  maxSafeConcurrency: number;
  /** Optional per-provider concurrency overrides (e.g. { anthropic: 3, openai: 5 }) */
  providerConcurrencyLimits: Record<string, number>;
  /** Rolling lookback window for 429 / rate-limit tracking (ms) */
  rateLimitWindowMs: number;
  /** Default provider cooldown window after a 429 when Retry-After is absent (ms) */
  rateLimitCooldownMs: number;
  /** Context utilization warning threshold (0–100) */
  contextWarningPercent: number;
  /** Context utilization critical threshold (0–100) */
  contextCriticalPercent: number;
  /** Fallback max context tokens when session metadata omits window size */
  defaultMaxContextTokens: number;
  /** Token burn threshold before flagging runaway burn with 0 completions */
  tokenAlertCap: number;
  /** Multiplier above tokenAlertCap that escalates runaway burn to critical */
  runawayCriticalMultiplier: number;
  /** Inactivity duration (ms) before an active subagent is flagged as stalled/zombie */
  zombieStaleMs: number;
  /** Minimum simultaneous failed children under one coordinator to flag an error cascade */
  errorCascadeMinFailedChildren: number;
}

export const DEFAULT_GUARDRAIL_POLICY: GuardrailPolicy = {
  maxSafeConcurrency: 4,
  providerConcurrencyLimits: {},
  rateLimitWindowMs: 5 * 60 * 1000,
  rateLimitCooldownMs: 60 * 1000,
  contextWarningPercent: 75,
  contextCriticalPercent: 90,
  defaultMaxContextTokens: 128_000,
  tokenAlertCap: 100_000,
  runawayCriticalMultiplier: 1.8,
  zombieStaleMs: 3 * 60 * 1000,
  errorCascadeMinFailedChildren: 2,
};

export interface ProviderRateLimitStatus {
  provider: string;
  hitCount: number;
  lastHitAt: number | null;
  cooldownUntil: number | null;
  cooldownRemainingMs: number;
  isCoolingDown: boolean;
  activeAgents: number;
  activeSubagents: number;
  maxSafeConcurrency: number;
  utilizationRatio: number;
  recommendedFanout: number;
  affectedAgentIds: string[];
  latestMessage: string | null;
}

export interface RateLimitSummary {
  total429Hits: number;
  isCoolingDown: boolean;
  maxCooldownRemainingMs: number;
  cooldownUntil: number | null;
  statusLabel: string;
  providers: ProviderRateLimitStatus[];
}

export interface ConcurrencyGauge {
  activeAgents: number;
  totalAgents: number;
  activeSubagents: number;
  totalSubagents: number;
  maxSafeConcurrency: number;
  /** Raw ratio activeSubagents / maxSafeConcurrency (may exceed 1 when oversaturated) */
  utilizationRatio: number;
  /** Unclamped percentage (e.g. 125 for 5/4) */
  utilizationPercent: number;
  /** Clamped 0–100 gauge bar percentage */
  gaugePercent: number;
  /** Safe additional subagents recommended for parallel fan-out right now */
  recommendedFanoutHeadroom: number;
  level: 'nominal' | 'elevated' | 'saturated' | 'throttled';
}

export interface AgentContextUsage {
  agentId: string;
  agentName: string;
  usedTokens: number;
  maxTokens: number;
  percent: number;
  headroomPercent: number;
  status: 'ok' | 'warning' | 'critical';
}

export interface ContextHealthSummary {
  peakUsagePercent: number;
  minHeadroomPercent: number;
  averageUsagePercent: number;
  peakAgentId: string | null;
  peakAgentName: string | null;
  atRiskAgentIds: string[];
  criticalAgentIds: string[];
  perAgent: Record<string, AgentContextUsage>;
}

export interface GuardrailAlert {
  id: string;
  severity: GuardrailSeverity;
  category: GuardrailCategory;
  title: string;
  message: string;
  metric?: string;
  affectedAgentIds: string[];
  provider?: string;
  remediation: GuardrailRemediation;
  remediationLabel: string;
  steerPrompt?: string;
  timestamp: number;
}

export interface GuardrailEvaluationOptions {
  policy?: Partial<GuardrailPolicy>;
  now?: number;
}

export interface GuardrailEvaluation {
  evaluatedAt: number;
  policy: GuardrailPolicy;
  swarmHealthScore: number;
  healthStatus: 'healthy' | 'degraded' | 'critical';
  concurrencyGauge: ConcurrencyGauge;
  rateLimits: RateLimitSummary;
  contextHealth: ContextHealthSummary;
  alerts: GuardrailAlert[];
  counts: {
    total: number;
    critical: number;
    warning: number;
    info: number;
  };
}

// ---------------------------------------------------------------------------
// Policy Normalization & LocalStorage Persistence
// ---------------------------------------------------------------------------

const GUARDRAIL_STORAGE_KEY = 'agent-dashboard-guardrails';

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function normalizeGuardrailPolicy(partial?: Partial<GuardrailPolicy>): GuardrailPolicy {
  if (!partial) {
    return {
      ...DEFAULT_GUARDRAIL_POLICY,
      providerConcurrencyLimits: { ...DEFAULT_GUARDRAIL_POLICY.providerConcurrencyLimits },
    };
  }

  const contextWarningPercent = clampNumber(
    partial.contextWarningPercent,
    DEFAULT_GUARDRAIL_POLICY.contextWarningPercent,
    25,
    98,
  );
  const rawCritical = clampNumber(
    partial.contextCriticalPercent,
    DEFAULT_GUARDRAIL_POLICY.contextCriticalPercent,
    30,
    100,
  );
  const contextCriticalPercent = Math.max(contextWarningPercent + 1, rawCritical);

  const normalizedProviderLimits: Record<string, number> = {};
  if (partial.providerConcurrencyLimits && typeof partial.providerConcurrencyLimits === 'object') {
    for (const [provider, limit] of Object.entries(partial.providerConcurrencyLimits)) {
      if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 1) {
        normalizedProviderLimits[provider.trim().toLowerCase()] = Math.round(limit);
      }
    }
  }

  return {
    maxSafeConcurrency: Math.round(
      clampNumber(partial.maxSafeConcurrency, DEFAULT_GUARDRAIL_POLICY.maxSafeConcurrency, 1, 64),
    ),
    providerConcurrencyLimits: normalizedProviderLimits,
    rateLimitWindowMs: Math.round(
      clampNumber(partial.rateLimitWindowMs, DEFAULT_GUARDRAIL_POLICY.rateLimitWindowMs, 5_000, 3_600_000),
    ),
    rateLimitCooldownMs: Math.round(
      clampNumber(partial.rateLimitCooldownMs, DEFAULT_GUARDRAIL_POLICY.rateLimitCooldownMs, 1_000, 900_000),
    ),
    contextWarningPercent,
    contextCriticalPercent,
    defaultMaxContextTokens: Math.round(
      clampNumber(
        partial.defaultMaxContextTokens,
        DEFAULT_GUARDRAIL_POLICY.defaultMaxContextTokens,
        4_096,
        4_000_000,
      ),
    ),
    tokenAlertCap: Math.round(
      clampNumber(partial.tokenAlertCap, DEFAULT_GUARDRAIL_POLICY.tokenAlertCap, 1_000, 50_000_000),
    ),
    runawayCriticalMultiplier: clampNumber(
      partial.runawayCriticalMultiplier,
      DEFAULT_GUARDRAIL_POLICY.runawayCriticalMultiplier,
      1.1,
      10,
    ),
    zombieStaleMs: Math.round(
      clampNumber(partial.zombieStaleMs, DEFAULT_GUARDRAIL_POLICY.zombieStaleMs, 5_000, 86_400_000),
    ),
    errorCascadeMinFailedChildren: Math.round(
      clampNumber(
        partial.errorCascadeMinFailedChildren,
        DEFAULT_GUARDRAIL_POLICY.errorCascadeMinFailedChildren,
        2,
        20,
      ),
    ),
  };
}

function getSafeStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    const store = globalThis.localStorage;
    if (store && typeof store.getItem === 'function') {
      return store;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadGuardrailPolicy(): GuardrailPolicy {
  const store = getSafeStorage();
  if (!store) {
    return normalizeGuardrailPolicy();
  }
  try {
    const raw = store.getItem(GUARDRAIL_STORAGE_KEY);
    if (!raw) return normalizeGuardrailPolicy();
    const parsed = JSON.parse(raw) as Partial<GuardrailPolicy>;
    return normalizeGuardrailPolicy(parsed);
  } catch {
    return normalizeGuardrailPolicy();
  }
}

export function saveGuardrailPolicy(patch: Partial<GuardrailPolicy>): GuardrailPolicy {
  const merged = normalizeGuardrailPolicy({
    ...loadGuardrailPolicy(),
    ...patch,
  });
  const store = getSafeStorage();
  if (store) {
    try {
      store.setItem(GUARDRAIL_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors in restricted browser contexts.
    }
  }
  return merged;
}

export function resetGuardrailPolicy(): GuardrailPolicy {
  const defaults = normalizeGuardrailPolicy();
  const store = getSafeStorage();
  if (store) {
    try {
      store.removeItem(GUARDRAIL_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
  }
  return defaults;
}

// ---------------------------------------------------------------------------
// Classification & Parsing Helpers
// ---------------------------------------------------------------------------

const RATE_LIMIT_PATTERNS: RegExp[] = [
  /\b429\b/i,
  /rate[\s_-]*limit/i,
  /too\s+many\s+requests/i,
  /quota\s+exceeded/i,
  /insufficient[\s_-]*quota/i,
  /resource[\s_-]*exhausted/i,
  /tokens?\s+per\s+min(ute)?\s+(limit|exceeded)/i,
  /requests?\s+per\s+min(ute)?\s+(limit|exceeded)/i,
  /\b(tpm|rpm)\s+(limit|exceeded)/i,
  /throttl(ed|ing)/i,
  /overloaded[\s_-]*error/i,
  /retry[\s_-]*after/i,
];

/** Detect whether an event message or log line indicates an HTTP 429 / quota / rate-limit condition. */
export function isRateLimitText(text: string): boolean {
  if (!text) return false;
  // Avoid matching unrelated configuration titles like "New task: Add rate limiting middleware"
  if (
    /^(?:new task:|completed:|implement\b|add\b|build\b|design\b|refactor\b)/i.test(text.trim()) &&
    !/\b429\b/i.test(text)
  ) {
    return false;
  }
  return RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text));
}

/** Extract an explicit Retry-After / backoff duration (in ms) from an error or log message when present. */
export function parseRetryAfterMs(text: string): number | null {
  if (!text) return null;

  const msMatch = text.match(/(?:retry[\s_-]*after|backoff|wait|reset\s+in)[:=\s]+(\d+(?:\.\d+)?)\s*ms\b/i);
  if (msMatch) {
    const val = Math.round( Number(msMatch[1]) );
    if (val > 0) return val;
  }

  const secMatch = text.match(
    /(?:retry[\s_-]*after|try\s+again\s+in|backoff|cooldown|wait|reset\s+in)[:=\s(]+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds)?\b/i,
  );
  if (secMatch) {
    const secs = Number(secMatch[1]);
    if (secs > 0) {
      return secs > 1000 ? Math.round(secs) : Math.round(secs * 1000);
    }
  }

  return null;
}

/** Format a millisecond cooldown duration into a compact human-readable label (e.g. "42s", "1m 15s"). */
export function formatCooldownSeconds(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

/** Infer a normalized provider name from agent metadata or session logs. */
export function resolveAgentProvider(
  agent?: Pick<AgentConfig, 'modelProvider' | 'model'>,
  sessionLog?: string[],
): string {
  if (agent?.modelProvider && agent.modelProvider.trim()) {
    return agent.modelProvider.trim().toLowerCase();
  }

  const rawModel = (agent?.model ?? '').trim().toLowerCase();
  const validModel = rawModel && rawModel !== 'unknown' ? rawModel : '';
  const modelLine =
    sessionLog?.find((line) => line.startsWith('Model:'))?.slice(6).trim().toLowerCase() ?? '';
  const candidate = validModel || modelLine;

  if (candidate.includes('/')) {
    const prefix = candidate.split('/')[0]?.trim();
    if (prefix) return prefix;
  }

  if (candidate.includes('claude') || candidate.includes('anthropic')) return 'anthropic';
  if (
    candidate.includes('gpt') ||
    candidate.startsWith('o1') ||
    candidate.startsWith('o3') ||
    candidate.startsWith('o4') ||
    candidate.includes('codex') ||
    candidate.includes('openai')
  ) {
    return 'openai';
  }
  if (candidate.includes('gemini') || candidate.includes('google')) return 'google';
  if (candidate.includes('deepseek')) return 'deepseek';
  if (candidate.includes('grok') || candidate.includes('xai')) return 'xai';
  if (candidate.includes('llama') || candidate.includes('meta')) return 'meta';
  if (candidate && candidate !== 'unknown') return candidate;

  return 'default';
}

/** Determine whether an AgentConfig represents a subagent in a multi-agent hierarchy. */
export function isSubagentConfig(agent: AgentConfig): boolean {
  return Boolean(
    agent.isSubagent ||
      agent.parentId ||
      agent.parentSessionKey ||
      (typeof agent.depth === 'number' && agent.depth > 0) ||
      agent.sessionKey?.includes('subagent'),
  );
}

/** Compute normalized context-window utilization and headroom for an agent. */
export function getAgentContextUsage(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  policyOverride?: Partial<GuardrailPolicy>,
): AgentContextUsage {
  const warnPct = policyOverride?.contextWarningPercent ?? DEFAULT_GUARDRAIL_POLICY.contextWarningPercent;
  const critPct = Math.max(
    warnPct + 1,
    policyOverride?.contextCriticalPercent ?? DEFAULT_GUARDRAIL_POLICY.contextCriticalPercent,
  );
  const fallbackMax = policyOverride?.defaultMaxContextTokens ?? DEFAULT_GUARDRAIL_POLICY.defaultMaxContextTokens;

  if (!state) {
    return {
      agentId: agent.id,
      agentName: agent.name,
      usedTokens: 0,
      maxTokens: fallbackMax,
      percent: 0,
      headroomPercent: 100,
      status: 'ok',
    };
  }

  let usedTokens = 0;
  let maxTokens = fallbackMax;

  const hasContext = typeof state.contextTokens === 'number' && state.contextTokens >= 0;
  const hasMaxContext = typeof state.maxContextTokens === 'number' && state.maxContextTokens > 0;

  if (hasContext && hasMaxContext) {
    maxTokens = state.maxContextTokens!;
    // Handle baseline gateway mapping where sess.contextTokens (window capacity) was copied into both
    // contextTokens and maxContextTokens while totalTokens holds actual session usage.
    const looksLikeWindowCapacityEcho =
      state.contextTokens === state.maxContextTokens &&
      state.totalTokens > 0 &&
      state.totalTokens < state.maxContextTokens! &&
      state.behavior !== 'overloaded' &&
      Array.isArray(state.sessionLog) &&
      state.sessionLog.some((line) => line.startsWith('Model: '));

    usedTokens = looksLikeWindowCapacityEcho ? state.totalTokens : state.contextTokens!;
  } else if (hasContext && state.contextTokens! > 0) {
    usedTokens = state.contextTokens!;
    maxTokens = fallbackMax;
  } else if (hasMaxContext && state.totalTokens > 0) {
    usedTokens = state.totalTokens;
    maxTokens = state.maxContextTokens!;
  }

  let percent = maxTokens > 0 ? (usedTokens / maxTokens) * 100 : 0;
  if (state.behavior === 'overloaded' && percent < critPct) {
    percent = critPct;
    usedTokens = Math.max(usedTokens, Math.round((critPct / 100) * maxTokens));
  }

  const roundedPercent = Math.round(percent * 10) / 10;
  const headroomPercent = Math.max(0, Math.round((100 - roundedPercent) * 10) / 10);
  const status: AgentContextUsage['status'] =
    roundedPercent >= critPct ? 'critical' : roundedPercent >= warnPct ? 'warning' : 'ok';

  return {
    agentId: agent.id,
    agentName: agent.name,
    usedTokens,
    maxTokens,
    percent: roundedPercent,
    headroomPercent,
    status,
  };
}

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

export function getRemediationLabel(remediation: GuardrailRemediation): string {
  switch (remediation) {
    case 'compact':
      return 'Compact Context';
    case 'restart':
      return 'Restart Session';
    case 'pause_autowork':
      return 'Pause Autowork';
    case 'throttle_fanout':
      return 'Throttle Fan-out';
    case 'inspect':
      return 'Inspect Agent';
  }
}

function isInactiveCoordinatorBehavior(behavior: AgentBehavior): boolean {
  return (
    behavior === 'idle' ||
    behavior === 'coffee' ||
    behavior === 'snacking' ||
    behavior === 'toilet' ||
    behavior === 'sleeping' ||
    behavior === 'napping'
  );
}

function isCrashedOrErrorBehavior(behavior: AgentBehavior): boolean {
  return behavior === 'dead' || behavior === 'panicking';
}

function hasAbortedRunSignal(state: AgentDashboardState | undefined): boolean {
  if (!state) return false;
  if (state.behavior === 'dead') return true;
  return state.sessionLog.some((line) => /last run aborted|\baborted\b/i.test(line));
}

function findParentCoordinator(
  subagent: AgentConfig,
  agentsById: Map<string, AgentConfig>,
  agentsByKey: Map<string, AgentConfig>,
  allAgents: AgentConfig[],
): AgentConfig | undefined {
  if (subagent.parentId && agentsById.has(subagent.parentId)) {
    return agentsById.get(subagent.parentId);
  }
  if (subagent.parentSessionKey && agentsByKey.has(subagent.parentSessionKey)) {
    return agentsByKey.get(subagent.parentSessionKey);
  }
  return allAgents.find((candidate) => candidate.subagentIds?.includes(subagent.id));
}

function resolveCoordinatorGroupKey(
  subagent: AgentConfig,
  agentsById: Map<string, AgentConfig>,
  agentsByKey: Map<string, AgentConfig>,
  allAgents: AgentConfig[],
): { coordinatorId: string; coordinatorName: string; isKnownAgent: boolean } | null {
  if (subagent.rootId && agentsById.has(subagent.rootId)) {
    const root = agentsById.get(subagent.rootId)!;
    return { coordinatorId: root.id, coordinatorName: root.name, isKnownAgent: true };
  }
  const parent = findParentCoordinator(subagent, agentsById, agentsByKey, allAgents);
  if (parent) {
    return { coordinatorId: parent.id, coordinatorName: parent.name, isKnownAgent: true };
  }
  const fallbackId = subagent.rootId ?? subagent.parentId ?? subagent.parentSessionKey ?? null;
  if (fallbackId) {
    return { coordinatorId: fallbackId, coordinatorName: fallbackId, isKnownAgent: agentsById.has(fallbackId) };
  }
  return null;
}

interface RateLimitIncident {
  provider: string;
  agentId: string;
  timestamp: number;
  cooldownUntil: number;
  message: string;
}

const SEVERITY_RANK: Record<GuardrailSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

const CATEGORY_RANK: Record<GuardrailCategory, number> = {
  error_cascade: 0,
  rate_limit: 1,
  context_cliff: 2,
  zombie_subagent: 3,
  runaway_tokens: 4,
  concurrency_saturation: 5,
};

function sortAlerts(alerts: GuardrailAlert[]): GuardrailAlert[] {
  return [...alerts].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const catDiff = CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category];
    if (catDiff !== 0) return catDiff;
    if (b.timestamp !== a.timestamp) return b.timestamp - a.timestamp;
    return a.id.localeCompare(b.id);
  });
}

function isEvaluationOptions(
  input: GuardrailEvaluationOptions | Partial<GuardrailPolicy> | undefined,
): input is GuardrailEvaluationOptions {
  if (!input || typeof input !== 'object') return false;
  return 'policy' in input || 'now' in input;
}

// ---------------------------------------------------------------------------
// Core Guardrail Evaluation Engine
// ---------------------------------------------------------------------------

export function evaluateGuardrails(
  agents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState>,
  events: ActivityEvent[],
  options?: GuardrailEvaluationOptions | Partial<GuardrailPolicy>,
): GuardrailEvaluation {
  const resolvedOptions: GuardrailEvaluationOptions = isEvaluationOptions(options)
    ? options
    : { policy: options };

  const now = resolvedOptions.now ?? Date.now();
  const policy = normalizeGuardrailPolicy(resolvedOptions.policy);

  const agentsById = new Map<string, AgentConfig>();
  const agentsByKey = new Map<string, AgentConfig>();
  for (const agent of agents) {
    agentsById.set(agent.id, agent);
    if (agent.sessionKey) {
      agentsByKey.set(agent.sessionKey, agent);
    }
  }

  const alerts: GuardrailAlert[] = [];

  // -------------------------------------------------------------------------
  // 1. Concurrency & HTTP 429 / Provider Rate-Limit Tracker
  // -------------------------------------------------------------------------

  let activeAgentsCount = 0;
  let totalSubagentsCount = 0;
  let activeSubagentsCount = 0;
  const activeSubagentIds: string[] = [];

  const providerAgentMap = new Map<
    string,
    { activeAgents: number; activeSubagents: number; agentIds: string[] }
  >();

  for (const agent of agents) {
    const state = agentStates[agent.id];
    const provider = resolveAgentProvider(agent, state?.sessionLog);
    const active = state ? isActiveBehavior(state.behavior) : false;
    const subagent = isSubagentConfig(agent);

    if (active) activeAgentsCount++;
    if (subagent) {
      totalSubagentsCount++;
      if (active) {
        activeSubagentsCount++;
        activeSubagentIds.push(agent.id);
      }
    }

    const bucket = providerAgentMap.get(provider) ?? {
      activeAgents: 0,
      activeSubagents: 0,
      agentIds: [],
    };
    bucket.agentIds.push(agent.id);
    if (active) bucket.activeAgents++;
    if (subagent && active) bucket.activeSubagents++;
    providerAgentMap.set(provider, bucket);
  }

  const rateLimitIncidents: RateLimitIncident[] = [];
  const seenAgentIncidentKeys = new Set<string>();

  for (const event of events) {
    if (now - event.timestamp > policy.rateLimitWindowMs || event.timestamp > now + 60_000) {
      continue;
    }
    if (!isRateLimitText(event.message)) {
      continue;
    }

    const agent = agentsById.get(event.agentId);
    const state = agent ? agentStates[agent.id] : undefined;
    const provider = resolveAgentProvider(agent, state?.sessionLog);
    const retryMs = parseRetryAfterMs(event.message) ?? policy.rateLimitCooldownMs;
    const dedupeKey = `${event.agentId}:${event.message.trim().toLowerCase()}`;
    seenAgentIncidentKeys.add(dedupeKey);

    rateLimitIncidents.push({
      provider,
      agentId: event.agentId,
      timestamp: event.timestamp,
      cooldownUntil: event.timestamp + retryMs,
      message: event.message,
    });
  }

  // Also scan session logs, statusSummary, lastMessagePreview, and failed tasks
  for (const agent of agents) {
    const state = agentStates[agent.id];
    if (!state) continue;

    const withinWindow =
      state.lastActivity > 0
        ? now - state.lastActivity <= policy.rateLimitWindowMs
        : state.behavior === 'panicking' || state.behavior === 'overloaded';

    if (!withinWindow && state.behavior !== 'panicking' && state.behavior !== 'overloaded') {
      continue;
    }

    const candidateTexts: string[] = [
      ...(state.sessionLog ?? []),
      state.statusSummary ?? '',
      state.lastMessagePreview ?? '',
      agent.lastMessagePreview ?? '',
      ...state.taskHistory
        .filter(
          (t) =>
            t.status === 'failed' &&
            (!t.completedAt || now - t.completedAt <= policy.rateLimitWindowMs),
        )
        .map((t) => t.title),
    ].filter(Boolean);

    const matchedLine = candidateTexts.find((line) => isRateLimitText(line));
    if (matchedLine) {
      const normalizedLine = matchedLine.replace(/^\[[^\]]+\]\s*/, '').trim().toLowerCase();
      const alreadyCountedForAgent = Array.from(seenAgentIncidentKeys).some(
        (key) => key.startsWith(`${agent.id}:`) && (key.includes(normalizedLine) || normalizedLine.includes(key.slice(agent.id.length + 1))),
      );
      if (!alreadyCountedForAgent) {
        const provider = resolveAgentProvider(agent, state.sessionLog);
        const ts = state.lastActivity > 0 && state.lastActivity <= now ? state.lastActivity : now;
        const retryMs = parseRetryAfterMs(matchedLine) ?? policy.rateLimitCooldownMs;
        rateLimitIncidents.push({
          provider,
          agentId: agent.id,
          timestamp: ts,
          cooldownUntil: ts + retryMs,
          message: matchedLine,
        });
      }
    }
  }

  const allProviderNames = new Set<string>([
    ...providerAgentMap.keys(),
    ...rateLimitIncidents.map((inc) => inc.provider),
  ]);

  const providers: ProviderRateLimitStatus[] = [];
  for (const provider of allProviderNames) {
    const bucket = providerAgentMap.get(provider) ?? {
      activeAgents: 0,
      activeSubagents: 0,
      agentIds: [],
    };
    const incidents = rateLimitIncidents.filter((inc) => inc.provider === provider);
    const providerLimit = policy.providerConcurrencyLimits[provider] ?? policy.maxSafeConcurrency;

    let lastHitAt: number | null = null;
    let cooldownUntil: number | null = null;
    let latestMessage: string | null = null;
    const affectedSet = new Set<string>();

    for (const inc of incidents) {
      if (inc.agentId && inc.agentId !== 'system') {
        affectedSet.add(inc.agentId);
      }
      if (lastHitAt === null || inc.timestamp >= lastHitAt) {
        lastHitAt = inc.timestamp;
        latestMessage = inc.message;
      }
      if (cooldownUntil === null || inc.cooldownUntil > cooldownUntil) {
        cooldownUntil = inc.cooldownUntil;
      }
    }

    const cooldownRemainingMs = cooldownUntil ? Math.max(0, cooldownUntil - now) : 0;
    const isCoolingDown = cooldownRemainingMs > 0;
    const activeCooldownUntil = isCoolingDown ? cooldownUntil : null;
    const utilizationRatio = providerLimit > 0 ? bucket.activeSubagents / providerLimit : 0;

    let recommendedFanout = Math.max(0, providerLimit - bucket.activeSubagents);
    if (isCoolingDown) {
      recommendedFanout = 0;
    } else if (incidents.length > 0) {
      recommendedFanout = Math.max(0, Math.floor((providerLimit - bucket.activeSubagents) / 2));
    }

    const affectedAgentIds =
      affectedSet.size > 0 ? Array.from(affectedSet) : bucket.agentIds.slice(0, 3);

    providers.push({
      provider,
      hitCount: incidents.length,
      lastHitAt,
      cooldownUntil: activeCooldownUntil,
      cooldownRemainingMs,
      isCoolingDown,
      activeAgents: bucket.activeAgents,
      activeSubagents: bucket.activeSubagents,
      maxSafeConcurrency: providerLimit,
      utilizationRatio,
      recommendedFanout,
      affectedAgentIds,
      latestMessage,
    });

    if (incidents.length > 0) {
      const isStorm = incidents.length >= 3;
      const severity: GuardrailSeverity =
        isStorm || (isCoolingDown && (incidents.length >= 2 || bucket.activeSubagents >= providerLimit))
          ? 'critical'
          : 'warning';
      const remediation: GuardrailRemediation = isStorm ? 'pause_autowork' : 'throttle_fanout';

      alerts.push({
        id: `rate-limit:${provider}`,
        severity,
        category: 'rate_limit',
        title: isCoolingDown
          ? `HTTP 429 cooldown on ${provider}`
          : `Recent rate-limit pressure on ${provider}`,
        message: isCoolingDown
          ? `${incidents.length}× rate-limit/429 hit${incidents.length === 1 ? '' : 's'} detected. Provider cooling down for ${formatCooldownSeconds(cooldownRemainingMs)} — recommended fan-out headroom is 0.`
          : `${incidents.length}× rate-limit/429 hit${incidents.length === 1 ? '' : 's'} in the last ${Math.round(policy.rateLimitWindowMs / 60_000)}m. Keep fan-out capped at +${recommendedFanout}.`,
        metric: isCoolingDown
          ? `${incidents.length}× 429 · ${formatCooldownSeconds(cooldownRemainingMs)}`
          : `${incidents.length}× 429 · +${recommendedFanout} safe`,
        affectedAgentIds,
        provider,
        remediation,
        remediationLabel: getRemediationLabel(remediation),
        steerPrompt: isStorm
          ? `Provider "${provider}" hit ${incidents.length} HTTP 429 / rate-limit errors. Pause autonomous subagent spawning and wait ${formatCooldownSeconds(cooldownRemainingMs || policy.rateLimitCooldownMs)} before retrying.`
          : `Provider "${provider}" is rate-limited. Throttle parallel subagent fan-out and serialize tool/model requests until cooldown clears.`,
        timestamp: lastHitAt ?? now,
      });
    }
  }

  providers.sort((a, b) => {
    if (Number(b.isCoolingDown) !== Number(a.isCoolingDown)) {
      return Number(b.isCoolingDown) - Number(a.isCoolingDown);
    }
    if (b.hitCount !== a.hitCount) return b.hitCount - a.hitCount;
    return a.provider.localeCompare(b.provider);
  });

  const total429Hits = rateLimitIncidents.length;
  const maxCooldownRemainingMs = providers.reduce(
    (max, p) => Math.max(max, p.cooldownRemainingMs),
    0,
  );
  const isAnyCoolingDown = maxCooldownRemainingMs > 0;
  const maxCooldownUntil = isAnyCoolingDown ? now + maxCooldownRemainingMs : null;

  const rateLimitStatusLabel = isAnyCoolingDown
    ? `${total429Hits}× 429 · Cooldown ${formatCooldownSeconds(maxCooldownRemainingMs)}`
    : total429Hits > 0
      ? `${total429Hits}× 429 · Recent`
      : '0× 429 · Clear';

  const rateLimits: RateLimitSummary = {
    total429Hits,
    isCoolingDown: isAnyCoolingDown,
    maxCooldownRemainingMs,
    cooldownUntil: maxCooldownUntil,
    statusLabel: rateLimitStatusLabel,
    providers,
  };

  // Global Concurrency Gauge & Fan-out Headroom
  const utilizationRatio =
    policy.maxSafeConcurrency > 0 ? activeSubagentsCount / policy.maxSafeConcurrency : 0;
  const utilizationPercent = Math.round(utilizationRatio * 100);
  const gaugePercent = Math.min(100, Math.max(0, utilizationPercent));

  let recommendedFanoutHeadroom = Math.max(0, policy.maxSafeConcurrency - activeSubagentsCount);
  if (isAnyCoolingDown) {
    recommendedFanoutHeadroom = 0;
  } else if (total429Hits > 0) {
    recommendedFanoutHeadroom = Math.max(
      0,
      Math.floor((policy.maxSafeConcurrency - activeSubagentsCount) / 2),
    );
  }

  const concurrencyLevel: ConcurrencyGauge['level'] = isAnyCoolingDown
    ? 'throttled'
    : utilizationRatio > 1
      ? 'saturated'
      : utilizationRatio >= 0.75
        ? 'elevated'
        : 'nominal';

  const concurrencyGauge: ConcurrencyGauge = {
    activeAgents: activeAgentsCount,
    totalAgents: agents.length,
    activeSubagents: activeSubagentsCount,
    totalSubagents: totalSubagentsCount,
    maxSafeConcurrency: policy.maxSafeConcurrency,
    utilizationRatio,
    utilizationPercent,
    gaugePercent,
    recommendedFanoutHeadroom,
    level: concurrencyLevel,
  };

  if (activeSubagentsCount > policy.maxSafeConcurrency) {
    const severity: GuardrailSeverity =
      activeSubagentsCount >= Math.ceil(policy.maxSafeConcurrency * 1.5) ? 'critical' : 'warning';
    alerts.push({
      id: 'concurrency:oversaturated',
      severity,
      category: 'concurrency_saturation',
      title: `Subagent fan-out exceeds safe concurrency (${activeSubagentsCount}/${policy.maxSafeConcurrency})`,
      message: `${activeSubagentsCount} subagents are running simultaneously (${utilizationPercent}% of ${policy.maxSafeConcurrency} max safe concurrency), raising HTTP 429 risk.`,
      metric: `${activeSubagentsCount}/${policy.maxSafeConcurrency} subagents`,
      affectedAgentIds: activeSubagentIds,
      remediation: 'throttle_fanout',
      remediationLabel: getRemediationLabel('throttle_fanout'),
      steerPrompt: `Active subagent parallelism (${activeSubagentsCount}) exceeds safe limit (${policy.maxSafeConcurrency}). Hold new subagent spawns until running workers finish.`,
      timestamp: now,
    });
  } else if (
    activeSubagentsCount === policy.maxSafeConcurrency &&
    policy.maxSafeConcurrency > 0 &&
    !isAnyCoolingDown
  ) {
    alerts.push({
      id: 'concurrency:at-capacity',
      severity: 'info',
      category: 'concurrency_saturation',
      title: `Concurrency ceiling reached (${activeSubagentsCount}/${policy.maxSafeConcurrency})`,
      message: `Swarm is operating at 100% of configured subagent concurrency with 0 additional fan-out headroom.`,
      metric: '0 headroom',
      affectedAgentIds: activeSubagentIds,
      remediation: 'inspect',
      remediationLabel: getRemediationLabel('inspect'),
      timestamp: now,
    });
  }

  // -------------------------------------------------------------------------
  // 2. Context Cliff & Overflow Guard
  // -------------------------------------------------------------------------

  const perAgentContext: Record<string, AgentContextUsage> = {};
  const atRiskAgentIds: string[] = [];
  const criticalContextAgentIds: string[] = [];
  let peakUsagePercent = 0;
  let peakAgentId: string | null = null;
  let peakAgentName: string | null = null;
  let sumUsagePercent = 0;

  for (const agent of agents) {
    const state = agentStates[agent.id];
    const ctx = getAgentContextUsage(agent, state, policy);
    perAgentContext[agent.id] = ctx;
    sumUsagePercent += ctx.percent;

    if (ctx.percent > peakUsagePercent || peakAgentId === null) {
      peakUsagePercent = ctx.percent;
      peakAgentId = agent.id;
      peakAgentName = agent.name;
    }

    if (ctx.status === 'critical') {
      atRiskAgentIds.push(agent.id);
      criticalContextAgentIds.push(agent.id);
      alerts.push({
        id: `context-cliff:${agent.id}`,
        severity: 'critical',
        category: 'context_cliff',
        title: `Critical context cliff on ${agent.name} (${ctx.percent.toFixed(0)}%)`,
        message: `${agent.name} has consumed ${formatTokens(ctx.usedTokens)} of ${formatTokens(ctx.maxTokens)} context window (${ctx.headroomPercent.toFixed(0)}% headroom left). Compact immediately to avoid truncation or overflow.`,
        metric: `${ctx.percent.toFixed(0)}% ctx`,
        affectedAgentIds: [agent.id],
        remediation: 'compact',
        remediationLabel: 'Compact Context',
        steerPrompt: '/compact Summarize completed work and key state into a concise checkpoint, drop verbose tool outputs, and continue.',
        timestamp: state?.lastActivity || now,
      });
    } else if (ctx.status === 'warning') {
      atRiskAgentIds.push(agent.id);
      alerts.push({
        id: `context-cliff:${agent.id}`,
        severity: 'warning',
        category: 'context_cliff',
        title: `Context window warning on ${agent.name} (${ctx.percent.toFixed(0)}%)`,
        message: `${agent.name} crossed the ${policy.contextWarningPercent}% context threshold (${formatTokens(ctx.usedTokens)} / ${formatTokens(ctx.maxTokens)}). Consider compacting context before starting large tasks.`,
        metric: `${ctx.percent.toFixed(0)}% ctx`,
        affectedAgentIds: [agent.id],
        remediation: 'compact',
        remediationLabel: 'Compact Context',
        steerPrompt: '/compact Checkpoint current context and prune intermediate logs to free context headroom.',
        timestamp: state?.lastActivity || now,
      });
    }
  }

  const contextHealth: ContextHealthSummary = {
    peakUsagePercent: agents.length > 0 ? Math.round(peakUsagePercent * 10) / 10 : 0,
    minHeadroomPercent:
      agents.length > 0 ? Math.max(0, Math.round((100 - peakUsagePercent) * 10) / 10) : 100,
    averageUsagePercent:
      agents.length > 0 ? Math.round((sumUsagePercent / agents.length) * 10) / 10 : 0,
    peakAgentId: agents.length > 0 ? peakAgentId : null,
    peakAgentName: agents.length > 0 ? peakAgentName : null,
    atRiskAgentIds,
    criticalAgentIds: criticalContextAgentIds,
    perAgent: perAgentContext,
  };

  // -------------------------------------------------------------------------
  // 3. Runaway Token Burn & Zombie / Orphaned Subagent Detector
  // -------------------------------------------------------------------------

  const completedEventsByAgent = new Map<string, number>();
  for (const event of events) {
    if (event.type === 'task_complete') {
      completedEventsByAgent.set(
        event.agentId,
        (completedEventsByAgent.get(event.agentId) ?? 0) + 1,
      );
    }
  }

  for (const agent of agents) {
    const state = agentStates[agent.id];
    if (!state) continue;

    const subagent = isSubagentConfig(agent);
    const active = isActiveBehavior(state.behavior);

    // 3a. Orphaned or Zombie Subagent detection
    if (subagent && active) {
      const parent = findParentCoordinator(agent, agentsById, agentsByKey, agents);
      const parentState = parent ? agentStates[parent.id] : undefined;
      const staleDurationMs = state.lastActivity > 0 ? Math.max(0, now - state.lastActivity) : 0;
      const isStale = state.lastActivity > 0 && staleDurationMs >= policy.zombieStaleMs;

      if (parent && parentState && isCrashedOrErrorBehavior(parentState.behavior)) {
        alerts.push({
          id: `zombie-subagent:${agent.id}`,
          severity: 'critical',
          category: 'zombie_subagent',
          title: `Orphaned subagent ${agent.name} after coordinator crash`,
          message: `${agent.name} is still ${state.behavior} while parent coordinator ${parent.name} is ${parentState.behavior === 'dead' ? 'crashed' : 'in an error state'}.`,
          metric: `parent ${parentState.behavior}`,
          affectedAgentIds: [agent.id, parent.id],
          remediation: 'restart',
          remediationLabel: getRemediationLabel('restart'),
          timestamp: state.lastActivity || now,
        });
      } else if (parent && parentState && isInactiveCoordinatorBehavior(parentState.behavior)) {
        const severity: GuardrailSeverity = isStale ? 'critical' : 'warning';
        const remediation: GuardrailRemediation = isStale ? 'restart' : 'inspect';
        alerts.push({
          id: `zombie-subagent:${agent.id}`,
          severity,
          category: 'zombie_subagent',
          title: `Orphaned subagent ${agent.name} (coordinator ${parent.name} is ${parentState.behavior})`,
          message: `${agent.name} remains active (${state.behavior}) after parent coordinator ${parent.name} went ${parentState.behavior}${isStale ? ` and has not reported progress for ${formatCooldownSeconds(staleDurationMs)}` : ''}.`,
          metric: isStale ? `stale ${formatCooldownSeconds(staleDurationMs)}` : `parent ${parentState.behavior}`,
          affectedAgentIds: [agent.id, parent.id],
          remediation,
          remediationLabel: getRemediationLabel(remediation),
          steerPrompt: `Parent coordinator ${parent.name} is currently ${parentState.behavior}. Wrap up current step and report final status.`,
          timestamp: state.lastActivity || now,
        });
      } else if ((agent.parentId || agent.parentSessionKey) && !parent) {
        alerts.push({
          id: `zombie-subagent:${agent.id}`,
          severity: isStale ? 'critical' : 'warning',
          category: 'zombie_subagent',
          title: `Orphaned subagent ${agent.name} (missing parent coordinator)`,
          message: `${agent.name} is still ${state.behavior}, but its parent coordinator (${agent.parentId ?? agent.parentSessionKey}) is no longer present in active sessions.`,
          metric: 'missing parent',
          affectedAgentIds: [agent.id],
          remediation: 'restart',
          remediationLabel: getRemediationLabel('restart'),
          timestamp: state.lastActivity || now,
        });
      } else if (isStale) {
        alerts.push({
          id: `zombie-subagent:${agent.id}`,
          severity: staleDurationMs >= policy.zombieStaleMs * 2 ? 'critical' : 'warning',
          category: 'zombie_subagent',
          title: `Zombie subagent ${agent.name} stalled while ${state.behavior}`,
          message: `${agent.name} has stayed in "${state.behavior}" with no activity update for ${formatCooldownSeconds(staleDurationMs)}.`,
          metric: `stalled ${formatCooldownSeconds(staleDurationMs)}`,
          affectedAgentIds: [agent.id],
          remediation: 'restart',
          remediationLabel: getRemediationLabel('restart'),
          timestamp: state.lastActivity || now,
        });
      }
    }

    // 3b. Runaway Token Burn detection
    const completedInHistory = state.taskHistory.filter((t) => t.status === 'completed').length;
    const completedInEvents = completedEventsByAgent.get(agent.id) ?? 0;
    const completedCount = Math.max(completedInHistory, completedInEvents);
    const activeTaskTokens = state.currentTask?.tokenUsage ?? 0;
    const burnedTokens = Math.max(state.totalTokens ?? 0, activeTaskTokens);

    const isUnproductiveHighBurn = burnedTokens >= policy.tokenAlertCap && completedCount === 0;
    const isSingleTaskRunaway = activeTaskTokens >= policy.tokenAlertCap;

    if (isUnproductiveHighBurn || isSingleTaskRunaway) {
      const criticalCap = policy.tokenAlertCap * policy.runawayCriticalMultiplier;
      const severity: GuardrailSeverity = burnedTokens >= criticalCap ? 'critical' : 'warning';
      const actorLabel = subagent ? 'Subagent' : 'Agent';
      const remediation: GuardrailRemediation =
        severity === 'critical' || subagent ? 'pause_autowork' : 'inspect';

      alerts.push({
        id: `runaway-tokens:${agent.id}`,
        severity,
        category: 'runaway_tokens',
        title: `Runaway token burn on ${agent.name} (${formatTokens(burnedTokens)})`,
        message: `${actorLabel} ${agent.name} burned ${formatTokens(burnedTokens)} tokens (cap: ${formatTokens(policy.tokenAlertCap)}) with ${completedCount} completed tasks.`,
        metric: `${formatTokens(burnedTokens)} / ${completedCount} done`,
        affectedAgentIds: [agent.id],
        remediation,
        remediationLabel: getRemediationLabel(remediation),
        steerPrompt: `Token usage (${formatTokens(burnedTokens)}) exceeded alert cap (${formatTokens(policy.tokenAlertCap)}) without completing a task. Stop looping, summarize blockers, and await guidance.`,
        timestamp: state.lastActivity || now,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. Error Cascade & Crash Loop Detector
  // -------------------------------------------------------------------------

  const recentErrorEventsByAgent = new Map<string, ActivityEvent[]>();
  for (const event of events) {
    if (
      (event.type === 'error' || event.type === 'task_fail') &&
      now - event.timestamp <= policy.rateLimitWindowMs &&
      event.timestamp <= now + 60_000
    ) {
      const list = recentErrorEventsByAgent.get(event.agentId) ?? [];
      list.push(event);
      recentErrorEventsByAgent.set(event.agentId, list);
    }
  }

  const coordinatorFailures = new Map<
    string,
    { coordinatorName: string; isKnownAgent: boolean; failedChildren: AgentConfig[]; latestTs: number }
  >();

  for (const agent of agents) {
    if (!isSubagentConfig(agent)) continue;
    const state = agentStates[agent.id];
    const recentErrors = recentErrorEventsByAgent.get(agent.id) ?? [];
    const hasRecentFailedTask = Boolean(
      state?.currentTask?.status === 'failed' ||
        state?.taskHistory.some(
          (t) =>
            t.status === 'failed' &&
            (!t.completedAt || now - t.completedAt <= policy.rateLimitWindowMs),
        ),
    );
    const isFailedChild = Boolean(
      (state && isCrashedOrErrorBehavior(state.behavior)) ||
        hasAbortedRunSignal(state) ||
        recentErrors.length > 0 ||
        hasRecentFailedTask,
    );

    if (!isFailedChild) continue;

    const group = resolveCoordinatorGroupKey(agent, agentsById, agentsByKey, agents);
    if (!group) continue;

    const existing = coordinatorFailures.get(group.coordinatorId) ?? {
      coordinatorName: group.coordinatorName,
      isKnownAgent: group.isKnownAgent,
      failedChildren: [],
      latestTs: 0,
    };
    existing.failedChildren.push(agent);
    const latestChildTs = Math.max(
      state?.lastActivity ?? 0,
      ...recentErrors.map((e) => e.timestamp),
    );
    existing.latestTs = Math.max(existing.latestTs, latestChildTs || now);
    coordinatorFailures.set(group.coordinatorId, existing);
  }

  const cascadedChildIds = new Set<string>();
  for (const [coordinatorId, group] of coordinatorFailures.entries()) {
    if (group.failedChildren.length >= policy.errorCascadeMinFailedChildren) {
      for (const child of group.failedChildren) {
        cascadedChildIds.add(child.id);
      }
      const childNames = group.failedChildren.map((c) => c.name).join(', ');
      const affectedIds = [
        ...group.failedChildren.map((c) => c.id),
        ...(group.isKnownAgent ? [coordinatorId] : []),
      ];

      alerts.push({
        id: `error-cascade:${coordinatorId}`,
        severity: 'critical',
        category: 'error_cascade',
        title: `Error cascade under ${group.coordinatorName} (${group.failedChildren.length} failed subagents)`,
        message: `${group.failedChildren.length} subagents (${childNames}) failed or crashed simultaneously under coordinator ${group.coordinatorName}. Reset affected sessions and inspect root cause.`,
        metric: `${group.failedChildren.length} failed children`,
        affectedAgentIds: affectedIds,
        remediation: 'restart',
        remediationLabel: getRemediationLabel('restart'),
        steerPrompt: `${group.failedChildren.length} child subagents (${childNames}) failed simultaneously. Halt retries, diagnose the shared failure cause, and recover cleanly.`,
        timestamp: group.latestTs || now,
      });
    }
  }

  // Standalone Aborted Runs & Crash Loops
  for (const agent of agents) {
    if (cascadedChildIds.has(agent.id)) continue;
    const state = agentStates[agent.id];
    const recentErrors = recentErrorEventsByAgent.get(agent.id) ?? [];
    const recentFailedTasks =
      state?.taskHistory.filter(
        (t) =>
          t.status === 'failed' &&
          (!t.completedAt || now - t.completedAt <= policy.rateLimitWindowMs),
      ).length ?? 0;

    const aborted = hasAbortedRunSignal(state);
    const isCrashLoop =
      recentErrors.length >= 2 ||
      recentFailedTasks >= 2 ||
      (state?.behavior === 'panicking' && (recentErrors.length >= 1 || recentFailedTasks >= 1));

    if (aborted || isCrashLoop) {
      const failureCount = Math.max(recentErrors.length, recentFailedTasks, 1);
      const severity: GuardrailSeverity =
        state?.behavior === 'dead' || isCrashLoop || !isSubagentConfig(agent)
          ? 'critical'
          : 'warning';

      alerts.push({
        id: `crash-loop:${agent.id}`,
        severity,
        category: 'error_cascade',
        title: aborted
          ? `Aborted session on ${agent.name} needs reset`
          : `Crash loop detected on ${agent.name}`,
        message: aborted
          ? `${agent.name} terminated in an aborted/crashed state and requires a session reset before accepting new work.`
          : `${agent.name} recorded ${failureCount} errors/failed runs within the monitoring window.`,
        metric: aborted ? 'aborted run' : `${failureCount}× errors`,
        affectedAgentIds: [agent.id],
        remediation: 'restart',
        remediationLabel: getRemediationLabel('restart'),
        timestamp: state?.lastActivity || recentErrors[0]?.timestamp || now,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5. Prioritized Alerts & Swarm Health Score (0–100)
  // -------------------------------------------------------------------------

  const prioritizedAlerts = sortAlerts(alerts);

  const counts = {
    total: prioritizedAlerts.length,
    critical: prioritizedAlerts.filter((a) => a.severity === 'critical').length,
    warning: prioritizedAlerts.filter((a) => a.severity === 'warning').length,
    info: prioritizedAlerts.filter((a) => a.severity === 'info').length,
  };

  let penalty = 0;

  // Rate-limit penalty (capped at 35)
  if (isAnyCoolingDown) {
    penalty += Math.min(35, 18 + Math.max(0, total429Hits - 1) * 6);
  } else if (total429Hits > 0) {
    penalty += Math.min(18, 6 + (total429Hits - 1) * 4);
  }

  // Concurrency oversaturation penalty (capped at 15)
  if (utilizationRatio > 1) {
    penalty += Math.min(15, Math.round((utilizationRatio - 1) * 20));
  }

  // Alert-driven category penalties with per-domain caps
  let cascadePenalty = 0;
  let contextPenalty = 0;
  let zombieRunawayPenalty = 0;

  for (const alert of prioritizedAlerts) {
    if (alert.category === 'error_cascade') {
      cascadePenalty += alert.severity === 'critical' ? 22 : 10;
    } else if (alert.category === 'context_cliff') {
      contextPenalty += alert.severity === 'critical' ? 16 : 8;
    } else if (alert.category === 'zombie_subagent' || alert.category === 'runaway_tokens') {
      zombieRunawayPenalty += alert.severity === 'critical' ? 15 : 8;
    }
  }

  penalty += Math.min(40, cascadePenalty);
  penalty += Math.min(30, contextPenalty);
  penalty += Math.min(30, zombieRunawayPenalty);

  const swarmHealthScore = Math.max(0, Math.min(100, Math.round(100 - penalty)));

  const healthStatus: GuardrailEvaluation['healthStatus'] =
    swarmHealthScore < 60 || counts.critical >= 2 || (counts.critical >= 1 && swarmHealthScore <= 75)
      ? 'critical'
      : swarmHealthScore < 88 || counts.critical >= 1 || counts.warning >= 1
        ? 'degraded'
        : 'healthy';

  return {
    evaluatedAt: now,
    policy,
    swarmHealthScore,
    healthStatus,
    concurrencyGauge,
    rateLimits,
    contextHealth,
    alerts: prioritizedAlerts,
    counts,
  };
}
