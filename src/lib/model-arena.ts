// ============================================================================
// Multi-Model Efficiency Arena & Smart Subagent Routing Advisor
// Aggregates live + historical performance by (modelProvider, model) and role,
// computes 4-axis efficiency scores, and recommends quantified routing shifts.
// ============================================================================

import { isActiveBehavior } from '@/lib/state-mapper';
import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
} from '@/lib/types';

// ---------------------------------------------------------------------------
// Core Arena Types
// ---------------------------------------------------------------------------

export type AgentArenaRole = 'coordinator' | 'subagent';

export type ModelTier = 'frontier' | 'balanced' | 'economy';

export type WorkloadComplexity =
  | 'light_lookup'
  | 'standard_execution'
  | 'complex_reasoning';

export interface ModelPricingProfile {
  provider: string;
  model: string;
  key: string;
  displayName: string;
  tier: ModelTier;
  inputCostPer1MUsd: number;
  outputCostPer1MUsd: number;
}

export interface MultiAxisScores {
  throughput: number;
  reliability: number;
  tokenEfficiency: number;
  costEfficiency: number;
  composite: number;
}

export interface RolePerformanceSummary {
  role: AgentArenaRole;
  agentCount: number;
  activeAgents: number;
  anomalyAgents: number;
  completedTasks: number;
  failedTasks: number;
  abortedRuns: number;
  activeTasks: number;
  totalTasks: number;
  completionRatePct: number;
  failureRatePct: number;
  avgTaskDurationMs: number;
  avgTaskDurationSec: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  avgTokensPerCompletedTask: number;
  outputToInputRatio: number;
  activeConcurrencySharePct: number;
  totalEstimatedCostUsd: number;
  estimatedCostPerCompletedTaskUsd: number;
  workloadMix: Record<WorkloadComplexity, number>;
}

export interface ModelScorecard {
  key: string;
  modelProvider: string;
  model: string;
  displayName: string;
  tier: ModelTier;
  pricing: {
    inputCostPer1MUsd: number;
    outputCostPer1MUsd: number;
  };
  agentIds: string[];
  agentNames: string[];
  agentCount: number;
  coordinatorCount: number;
  subagentCount: number;
  activeAgents: number;
  anomalyAgents: number;
  completedTasks: number;
  failedTasks: number;
  abortedRuns: number;
  activeTasks: number;
  totalTasks: number;
  completionRatePct: number;
  failureRatePct: number;
  avgTaskDurationMs: number;
  avgTaskDurationSec: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  avgTokensPerCompletedTask: number;
  outputToInputRatio: number;
  activeConcurrencySharePct: number;
  totalEstimatedCostUsd: number;
  estimatedCostPerCompletedTaskUsd: number;
  workloadMix: Record<WorkloadComplexity, number>;
  axes: MultiAxisScores;
  roleBreakdown: {
    coordinator: RolePerformanceSummary;
    subagent: RolePerformanceSummary;
  };
}

export type RoutingRecommendationCategory =
  | 'cost_optimization'
  | 'reliability_escalation'
  | 'bottleneck_relief'
  | 'token_hygiene'
  | 'role_alignment';

export type RecommendationPriority = 'high' | 'medium' | 'low';

export interface RoutingRecommendation {
  id: string;
  category: RoutingRecommendationCategory;
  priority: RecommendationPriority;
  title: string;
  summary: string;
  rationale: string;
  sourceModelKey: string;
  recommendedModelKey: string;
  targetRole: AgentArenaRole | 'both';
  affectedAgentIds: string[];
  affectedAgentNames: string[];
  estimatedCostReductionPct: number;
  estimatedThroughputGainPct: number;
  estimatedSavingsUsd: number;
  confidenceScore: number;
  actionLabel: string;
}

export interface ModelArenaInput {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  activityFeed?: ActivityEvent[];
}

export interface ModelArenaTotals {
  distinctModels: number;
  totalAgents: number;
  activeAgents: number;
  completedTasks: number;
  failedTasks: number;
  abortedRuns: number;
  totalTasks: number;
  overallCompletionRatePct: number;
  overallFailureRatePct: number;
  avgTaskDurationSec: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  avgTokensPerCompletedTask: number;
  overallOutputToInputRatio: number;
  totalEstimatedCostUsd: number;
  avgCostPerCompletedTaskUsd: number;
}

export interface ModelArenaReport {
  models: ModelScorecard[];
  roleSummaries: {
    coordinator: RolePerformanceSummary;
    subagent: RolePerformanceSummary;
  };
  recommendations: RoutingRecommendation[];
  totals: ModelArenaTotals;
  topOverallModelKey: string | null;
  bestValueModelKey: string | null;
}

export interface RoutingSimulationResult {
  selectedIds: string[];
  baselineCostUsd: number;
  projectedCostUsd: number;
  projectedCostReductionPct: number;
  projectedSavingsUsd: number;
  projectedThroughputGainPct: number;
  affectedAgentCount: number;
}

// ---------------------------------------------------------------------------
// Constants & Pricing Heuristics
// ---------------------------------------------------------------------------

const MAX_VALID_DURATION_MS = 24 * 60 * 60 * 1000; // 24 hours sanity cap

const ANOMALY_BEHAVIORS: ReadonlySet<AgentBehavior> = new Set([
  'panicking',
  'dead',
  'overloaded',
  'reviving',
]);

const LIGHT_LOOKUP_KEYWORDS = [
  'search',
  'fetch',
  'read',
  'grep',
  'glob',
  'list',
  'view',
  'lookup',
  'summarize',
  'summary',
  'doc',
  'scan',
  'find',
  'browse',
  'inspect',
  'status',
  'check',
];

const COMPLEX_REASONING_KEYWORDS = [
  'debug',
  'memory leak',
  'race',
  'deadlock',
  'refactor',
  'architect',
  'security',
  'deploy',
  'migrate',
  'optimize',
  'root cause',
  'incident',
  'crash',
  'panic',
  'vulnerability',
  'consensus',
  'compiler',
  'fix ',
  'bug',
];

interface PricingRule {
  match: RegExp;
  defaultProvider: string;
  tier: ModelTier;
  inputCostPer1MUsd: number;
  outputCostPer1MUsd: number;
}

const PRICING_RULES: PricingRule[] = [
  // Economy / Fast Subagent Models (evaluate mini/nano/haiku/flash first!)
  {
    match: /gpt-4\.1-nano|gpt-5-nano/i,
    defaultProvider: 'openai',
    tier: 'economy',
    inputCostPer1MUsd: 0.1,
    outputCostPer1MUsd: 0.4,
  },
  {
    match: /gpt-4o-mini|gpt-5-mini/i,
    defaultProvider: 'openai',
    tier: 'economy',
    inputCostPer1MUsd: 0.15,
    outputCostPer1MUsd: 0.6,
  },
  {
    match: /gpt-4\.1-mini|codex-mini/i,
    defaultProvider: 'openai',
    tier: 'economy',
    inputCostPer1MUsd: 0.4,
    outputCostPer1MUsd: 1.6,
  },
  {
    match: /haiku/i,
    defaultProvider: 'anthropic',
    tier: 'economy',
    inputCostPer1MUsd: 0.8,
    outputCostPer1MUsd: 4.0,
  },
  {
    match: /flash-lite|gemini.*lite/i,
    defaultProvider: 'google',
    tier: 'economy',
    inputCostPer1MUsd: 0.08,
    outputCostPer1MUsd: 0.3,
  },
  {
    match: /flash/i,
    defaultProvider: 'google',
    tier: 'economy',
    inputCostPer1MUsd: 0.15,
    outputCostPer1MUsd: 0.6,
  },
  {
    match: /qwen.*(turbo|coder|7b|14b|mini)|qwen2\.5-coder/i,
    defaultProvider: 'qwen',
    tier: 'economy',
    inputCostPer1MUsd: 0.2,
    outputCostPer1MUsd: 0.6,
  },
  {
    match: /deepseek-(chat|v3|coder)/i,
    defaultProvider: 'deepseek',
    tier: 'economy',
    inputCostPer1MUsd: 0.27,
    outputCostPer1MUsd: 1.1,
  },
  {
    match: /llama.*(8b|3b|1b|mini)|phi-|mistral-small|gemma/i,
    defaultProvider: 'meta',
    tier: 'economy',
    inputCostPer1MUsd: 0.12,
    outputCostPer1MUsd: 0.36,
  },
  {
    match: /ollama|local|vllm|lmstudio|gguf/i,
    defaultProvider: 'local',
    tier: 'economy',
    inputCostPer1MUsd: 0.02,
    outputCostPer1MUsd: 0.06,
  },

  // Balanced / Mid-Tier Models
  {
    match: /o3-mini|o4-mini|o1-mini/i,
    defaultProvider: 'openai',
    tier: 'balanced',
    inputCostPer1MUsd: 1.1,
    outputCostPer1MUsd: 4.4,
  },
  {
    match: /gpt-4\.1(?!-mini|-nano)/i,
    defaultProvider: 'openai',
    tier: 'balanced',
    inputCostPer1MUsd: 2.0,
    outputCostPer1MUsd: 8.0,
  },
  {
    match: /deepseek-r1|qwq/i,
    defaultProvider: 'deepseek',
    tier: 'balanced',
    inputCostPer1MUsd: 0.55,
    outputCostPer1MUsd: 2.19,
  },
  {
    match: /qwen/i,
    defaultProvider: 'qwen',
    tier: 'balanced',
    inputCostPer1MUsd: 0.8,
    outputCostPer1MUsd: 2.4,
  },
  {
    match: /llama.*(70b|405b)|mistral-large/i,
    defaultProvider: 'meta',
    tier: 'balanced',
    inputCostPer1MUsd: 0.9,
    outputCostPer1MUsd: 2.7,
  },

  // Frontier / Heavy Reasoning Models
  {
    match: /opus/i,
    defaultProvider: 'anthropic',
    tier: 'frontier',
    inputCostPer1MUsd: 15.0,
    outputCostPer1MUsd: 75.0,
  },
  {
    match: /sonnet|claude-3-5|claude-3-7|claude-4/i,
    defaultProvider: 'anthropic',
    tier: 'frontier',
    inputCostPer1MUsd: 3.0,
    outputCostPer1MUsd: 15.0,
  },
  {
    match: /\bo1\b|\bo3\b(?!-mini)/i,
    defaultProvider: 'openai',
    tier: 'frontier',
    inputCostPer1MUsd: 10.0,
    outputCostPer1MUsd: 40.0,
  },
  {
    match: /gpt-4\.5/i,
    defaultProvider: 'openai',
    tier: 'frontier',
    inputCostPer1MUsd: 15.0,
    outputCostPer1MUsd: 60.0,
  },
  {
    match: /gpt-5|gpt-4o|gpt-4-turbo|\bgpt-4\b|codex/i,
    defaultProvider: 'openai',
    tier: 'frontier',
    inputCostPer1MUsd: 2.5,
    outputCostPer1MUsd: 10.0,
  },
  {
    match: /gemini.*pro|gemini-2\.5-pro|gemini-1\.5-pro/i,
    defaultProvider: 'google',
    tier: 'frontier',
    inputCostPer1MUsd: 1.25,
    outputCostPer1MUsd: 10.0,
  },
];

// ---------------------------------------------------------------------------
// Identity, Role & Pricing Helpers
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

/**
 * Classify an agent into `coordinator` vs `subagent`.
 */
export function resolveAgentRole(
  agent: Pick<AgentConfig, 'isSubagent' | 'parentId' | 'parentSessionKey' | 'depth'>,
): AgentArenaRole {
  if (
    agent.isSubagent ||
    Boolean(agent.parentId) ||
    Boolean(agent.parentSessionKey) ||
    (typeof agent.depth === 'number' && agent.depth > 0)
  ) {
    return 'subagent';
  }
  return 'coordinator';
}

function inferProviderFromModel(model: string): string {
  const lower = model.toLowerCase();
  if (lower.includes('claude') || lower.includes('sonnet') || lower.includes('opus') || lower.includes('haiku')) {
    return 'anthropic';
  }
  if (lower.includes('gpt') || lower.includes('codex') || /^o[134](-|$)/.test(lower)) {
    return 'openai';
  }
  if (lower.includes('gemini') || lower.includes('gemma')) {
    return 'google';
  }
  if (lower.includes('qwen') || lower.includes('qwq')) {
    return 'qwen';
  }
  if (lower.includes('deepseek')) {
    return 'deepseek';
  }
  if (lower.includes('llama') || lower.includes('mistral') || lower.includes('phi-')) {
    return 'meta';
  }
  if (lower.includes('ollama') || lower.includes('local') || lower.includes('vllm')) {
    return 'local';
  }
  return 'unknown';
}

function extractModelFromSessionLog(sessionLog?: string[]): string | null {
  if (!sessionLog || sessionLog.length === 0) return null;
  for (const line of sessionLog) {
    const match = /^Model:\s*(.+)$/i.exec(line.trim());
    if (match && match[1]) {
      const candidate = match[1].trim();
      if (candidate && candidate.toLowerCase() !== 'unknown') {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Normalize `(modelProvider, model)` from agent config or session log fallback.
 */
export function normalizeModelIdentity(
  agent: Pick<AgentConfig, 'model' | 'modelProvider'>,
  sessionLog?: string[],
): { provider: string; model: string; key: string } {
  let rawProvider = (agent.modelProvider ?? '').trim();
  let rawModel = (agent.model ?? '').trim();

  if (!rawModel) {
    const fromLog = extractModelFromSessionLog(sessionLog);
    if (fromLog) {
      rawModel = fromLog;
    }
  }

  if (rawModel.includes('/')) {
    const slashIdx = rawModel.indexOf('/');
    const prefix = rawModel.slice(0, slashIdx).trim();
    const rest = rawModel.slice(slashIdx + 1).trim();
    if (!rawProvider) {
      rawProvider = prefix;
      rawModel = rest;
    } else if (prefix.toLowerCase() === rawProvider.toLowerCase()) {
      rawModel = rest;
    }
  }

  const normalizedModel = rawModel ? rawModel.toLowerCase() : 'unassigned';
  const normalizedProvider = rawProvider
    ? rawProvider.toLowerCase()
    : normalizedModel === 'unassigned'
      ? 'unknown'
      : inferProviderFromModel(normalizedModel);

  return {
    provider: normalizedProvider,
    model: normalizedModel,
    key: `${normalizedProvider}/${normalizedModel}`,
  };
}

/**
 * Resolve model tier and per-1M token USD pricing for cost-efficiency analysis.
 */
export function resolveModelPricing(
  provider: string,
  model: string,
): ModelPricingProfile {
  const normProvider = (provider || 'unknown').toLowerCase().trim() || 'unknown';
  const normModel = (model || 'unassigned').toLowerCase().trim() || 'unassigned';
  const combined = `${normProvider}/${normModel}`;

  for (const rule of PRICING_RULES) {
    if (rule.match.test(normModel) || rule.match.test(combined)) {
      const resolvedProvider =
        normProvider === 'unknown' ? rule.defaultProvider : normProvider;
      return {
        provider: resolvedProvider,
        model: normModel,
        key: `${resolvedProvider}/${normModel}`,
        displayName: `${resolvedProvider}/${normModel}`,
        tier: rule.tier,
        inputCostPer1MUsd: rule.inputCostPer1MUsd,
        outputCostPer1MUsd: rule.outputCostPer1MUsd,
      };
    }
  }

  // Fallback heuristics for custom/unknown model identifiers
  const isMiniLike = /mini|nano|small|tiny|lite|fast|7b|8b/i.test(normModel);
  const isProLike = /pro|ultra|max|large|frontier|reasoner/i.test(normModel);

  if (isMiniLike || normProvider === 'local' || normProvider === 'ollama') {
    return {
      provider: normProvider,
      model: normModel,
      key: `${normProvider}/${normModel}`,
      displayName: `${normProvider}/${normModel}`,
      tier: 'economy',
      inputCostPer1MUsd: 0.25,
      outputCostPer1MUsd: 1.0,
    };
  }

  if (isProLike) {
    return {
      provider: normProvider,
      model: normModel,
      key: `${normProvider}/${normModel}`,
      displayName: `${normProvider}/${normModel}`,
      tier: 'frontier',
      inputCostPer1MUsd: 3.5,
      outputCostPer1MUsd: 14.0,
    };
  }

  return {
    provider: normProvider,
    model: normModel,
    key: `${normProvider}/${normModel}`,
    displayName: `${normProvider}/${normModel}`,
    tier: 'balanced',
    inputCostPer1MUsd: 1.25,
    outputCostPer1MUsd: 5.0,
  };
}

function suggestEconomyTargetModel(provider: string): ModelPricingProfile {
  switch (provider.toLowerCase()) {
    case 'anthropic':
      return resolveModelPricing('anthropic', 'claude-3-5-haiku');
    case 'google':
      return resolveModelPricing('google', 'gemini-2.5-flash');
    case 'qwen':
      return resolveModelPricing('qwen', 'qwen2.5-coder');
    case 'deepseek':
      return resolveModelPricing('deepseek', 'deepseek-chat');
    default:
      return resolveModelPricing('openai', 'gpt-4o-mini');
  }
}

function suggestFrontierTargetModel(provider: string): ModelPricingProfile {
  switch (provider.toLowerCase()) {
    case 'anthropic':
      return resolveModelPricing('anthropic', 'claude-sonnet-4');
    case 'google':
      return resolveModelPricing('google', 'gemini-2.5-pro');
    default:
      return resolveModelPricing('openai', 'gpt-4o');
  }
}

function suggestSecondaryProviderEconomyModel(primaryProvider: string): ModelPricingProfile {
  const p = primaryProvider.toLowerCase();
  if (p === 'openai') {
    return resolveModelPricing('google', 'gemini-2.5-flash');
  }
  if (p === 'anthropic') {
    return resolveModelPricing('anthropic', 'claude-3-5-haiku');
  }
  return resolveModelPricing('openai', 'gpt-4o-mini');
}

// ---------------------------------------------------------------------------
// Workload & Per-Agent Telemetry Extraction
// ---------------------------------------------------------------------------

function classifyTextSignal(text: string): WorkloadComplexity | null {
  const lower = text.toLowerCase();
  if (COMPLEX_REASONING_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'complex_reasoning';
  }
  if (LIGHT_LOOKUP_KEYWORDS.some((kw) => lower.includes(kw))) {
    return 'light_lookup';
  }
  return null;
}

/**
 * Inspect an agent's current behavior, active tools, task history, and events
 * to determine its workload complexity distribution.
 */
export function classifyAgentWorkload(
  agent: AgentConfig,
  state?: AgentDashboardState,
  events: ActivityEvent[] = [],
): {
  dominant: WorkloadComplexity;
  counts: Record<WorkloadComplexity, number>;
} {
  const counts: Record<WorkloadComplexity, number> = {
    light_lookup: 0,
    standard_execution: 0,
    complex_reasoning: 0,
  };

  if (state) {
    if (state.behavior === 'researching' || state.behavior === 'receiving_task' || state.behavior === 'reporting') {
      counts.light_lookup += 2;
    } else if (
      state.behavior === 'debugging' ||
      state.behavior === 'deploying' ||
      state.behavior === 'thinking' ||
      state.behavior === 'panicking' ||
      state.behavior === 'dead'
    ) {
      counts.complex_reasoning += 2;
    } else if (state.behavior === 'working' || state.behavior === 'meeting') {
      counts.standard_execution += 1;
    }

    if (state.toolName) {
      const sig = classifyTextSignal(state.toolName);
      if (sig) counts[sig] += 2;
    }

    if (state.statusSummary) {
      const sig = classifyTextSignal(state.statusSummary);
      if (sig) counts[sig] += 1;
    }

    const allTasks: AgentTask[] = [
      ...(state.currentTask ? [state.currentTask] : []),
      ...(state.taskHistory ?? []),
    ];
    const seenTaskIds = new Set<string>();
    for (const task of allTasks) {
      if (seenTaskIds.has(task.id)) continue;
      seenTaskIds.add(task.id);
      const sig = classifyTextSignal(task.title);
      if (sig) {
        counts[sig] += 2;
      } else {
        counts.standard_execution += 1;
      }
    }
  }

  for (const ev of events) {
    if (ev.agentId !== agent.id) continue;
    if (ev.type === 'tool_call' || ev.type === 'task_start' || ev.type === 'task_complete' || ev.type === 'task_fail') {
      const sig = classifyTextSignal(ev.message);
      if (sig) {
        counts[sig] += 1;
      } else if (ev.type === 'task_start' || ev.type === 'task_complete') {
        counts.standard_execution += 1;
      }
    }
  }

  if (agent.derivedTitle) {
    const sig = classifyTextSignal(agent.derivedTitle);
    if (sig) counts[sig] += 1;
  }

  const total = counts.light_lookup + counts.standard_execution + counts.complex_reasoning;
  if (total === 0) {
    counts.standard_execution = 1;
  }

  let dominant: WorkloadComplexity = 'standard_execution';
  if (
    counts.light_lookup > counts.complex_reasoning &&
    counts.light_lookup >= counts.standard_execution
  ) {
    dominant = 'light_lookup';
  } else if (
    counts.complex_reasoning >= counts.light_lookup &&
    counts.complex_reasoning > counts.standard_execution
  ) {
    dominant = 'complex_reasoning';
  }

  return { dominant, counts };
}

interface ExtractedAgentMetrics {
  agent: AgentConfig;
  role: AgentArenaRole;
  pricing: ModelPricingProfile;
  isActive: boolean;
  isAnomaly: boolean;
  isOverloaded: boolean;
  completedTasks: number;
  failedTasks: number;
  abortedRuns: number;
  activeTasks: number;
  durationsMs: number[];
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  workload: {
    dominant: WorkloadComplexity;
    counts: Record<WorkloadComplexity, number>;
  };
}

function extractAgentMetrics(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  activityFeed: ActivityEvent[],
): ExtractedAgentMetrics {
  const role = resolveAgentRole(agent);
  const identity = normalizeModelIdentity(agent, state?.sessionLog);
  const pricing = resolveModelPricing(identity.provider, identity.model);

  const isActive = state ? isActiveBehavior(state.behavior) : false;
  const isAnomaly = state ? ANOMALY_BEHAVIORS.has(state.behavior) : false;
  const isOverloaded = state?.behavior === 'overloaded';

  // Deduplicate currentTask + taskHistory
  const uniqueTasks = new Map<string, AgentTask>();
  if (state?.taskHistory) {
    for (const task of state.taskHistory) {
      uniqueTasks.set(task.id, task);
    }
  }
  if (state?.currentTask && !uniqueTasks.has(state.currentTask.id)) {
    uniqueTasks.set(state.currentTask.id, state.currentTask);
  }

  let historyCompleted = 0;
  let historyFailed = 0;
  let historyActive = 0;
  let taskTokenSum = 0;
  const durationsMs: number[] = [];

  for (const task of uniqueTasks.values()) {
    if (task.status === 'completed') {
      historyCompleted += 1;
    } else if (task.status === 'failed') {
      historyFailed += 1;
    } else if (task.status === 'active') {
      historyActive += 1;
    }

    if (typeof task.tokenUsage === 'number' && task.tokenUsage > 0) {
      taskTokenSum += task.tokenUsage;
    }

    if (
      typeof task.completedAt === 'number' &&
      typeof task.startedAt === 'number' &&
      task.completedAt > task.startedAt
    ) {
      const dur = task.completedAt - task.startedAt;
      if (dur > 0 && dur <= MAX_VALID_DURATION_MS) {
        durationsMs.push(dur);
      }
    }
  }

  // Activity feed fallback / supplement
  const agentEvents = activityFeed.filter((ev) => ev.agentId === agent.id);
  const feedCompleted = agentEvents.filter((ev) => ev.type === 'task_complete').length;
  const feedFailed = agentEvents.filter(
    (ev) => ev.type === 'task_fail' || ev.type === 'error',
  ).length;

  if (durationsMs.length === 0 && agentEvents.length > 1) {
    const sorted = [...agentEvents].sort((a, b) => a.timestamp - b.timestamp);
    let pendingStart: number | null = null;
    for (const ev of sorted) {
      if (ev.type === 'task_start' || ev.type === 'tool_call') {
        pendingStart = ev.timestamp;
      } else if (
        (ev.type === 'task_complete' || ev.type === 'task_fail') &&
        pendingStart !== null
      ) {
        const dur = ev.timestamp - pendingStart;
        if (dur > 0 && dur <= MAX_VALID_DURATION_MS) {
          durationsMs.push(dur);
        }
        pendingStart = null;
      }
    }
  }

  const hasAbortSignal = Boolean(
    state &&
      (state.behavior === 'dead' ||
        state.sessionLog?.some((line) => line.toLowerCase().includes('aborted'))),
  );
  const abortedRuns = hasAbortSignal ? 1 : 0;

  const completedTasks = Math.max(historyCompleted, feedCompleted);
  const baseFailed = Math.max(historyFailed, feedFailed);
  const failedTasks = baseFailed === 0 && abortedRuns > 0 ? abortedRuns : baseFailed;
  const activeTasks = historyActive > 0 ? historyActive : isActive ? 1 : 0;

  // Token resolution: prefer explicit inputTokens/outputTokens, then tokenUsage history
  let inputTokens = 0;
  let outputTokens = 0;

  if (
    state &&
    typeof state.inputTokens === 'number' &&
    typeof state.outputTokens === 'number' &&
    (state.inputTokens + state.outputTokens > 0 || state.totalTokens === 0)
  ) {
    inputTokens = Math.max(0, state.inputTokens);
    outputTokens = Math.max(0, state.outputTokens);
  } else if (state?.tokenUsage && state.tokenUsage.length > 0) {
    for (const snap of state.tokenUsage) {
      inputTokens += Math.max(0, snap.input);
      outputTokens += Math.max(0, snap.output);
    }
  } else if (state && state.totalTokens > 0) {
    inputTokens = Math.round(state.totalTokens * 0.75);
    outputTokens = Math.max(0, state.totalTokens - inputTokens);
  } else if (taskTokenSum > 0) {
    inputTokens = Math.round(taskTokenSum * 0.75);
    outputTokens = Math.max(0, taskTokenSum - inputTokens);
  }

  const rawTotal = state?.totalTokens ?? 0;
  const totalTokens = Math.max(rawTotal, inputTokens + outputTokens, taskTokenSum);

  // Keep input+output scaled if totalTokens exceeded snapshot sum
  if (totalTokens > 0 && inputTokens + outputTokens === 0) {
    inputTokens = Math.round(totalTokens * 0.75);
    outputTokens = totalTokens - inputTokens;
  }

  const estimatedCostUsd =
    (inputTokens / 1_000_000) * pricing.inputCostPer1MUsd +
    (outputTokens / 1_000_000) * pricing.outputCostPer1MUsd;

  const workload = classifyAgentWorkload(agent, state, agentEvents);

  return {
    agent,
    role,
    pricing,
    isActive,
    isAnomaly,
    isOverloaded,
    completedTasks,
    failedTasks,
    abortedRuns,
    activeTasks,
    durationsMs,
    inputTokens,
    outputTokens,
    totalTokens,
    estimatedCostUsd,
    workload,
  };
}

// ---------------------------------------------------------------------------
// Aggregation & Multi-Axis Scoring
// ---------------------------------------------------------------------------

function summarizeRoleBucket(
  role: AgentArenaRole,
  items: ExtractedAgentMetrics[],
  fleetActiveAgents: number,
): RolePerformanceSummary {
  const agentCount = items.length;
  const activeAgents = items.filter((m) => m.isActive).length;
  const anomalyAgents = items.filter((m) => m.isAnomaly).length;
  const completedTasks = items.reduce((sum, m) => sum + m.completedTasks, 0);
  const failedTasks = items.reduce((sum, m) => sum + m.failedTasks, 0);
  const abortedRuns = items.reduce((sum, m) => sum + m.abortedRuns, 0);
  const activeTasks = items.reduce((sum, m) => sum + m.activeTasks, 0);
  const resolvedTasks = completedTasks + failedTasks;
  const totalTasks = resolvedTasks + activeTasks;

  const completionRatePct =
    resolvedTasks > 0 ? roundTo((completedTasks / resolvedTasks) * 100, 1) : 0;
  const failureRatePct =
    resolvedTasks > 0 ? roundTo((failedTasks / resolvedTasks) * 100, 1) : 0;

  const allDurations = items.flatMap((m) => m.durationsMs);
  const avgTaskDurationMs =
    allDurations.length > 0
      ? Math.round(allDurations.reduce((s, d) => s + d, 0) / allDurations.length)
      : 0;
  const avgTaskDurationSec = roundTo(avgTaskDurationMs / 1000, 1);

  const inputTokens = items.reduce((sum, m) => sum + m.inputTokens, 0);
  const outputTokens = items.reduce((sum, m) => sum + m.outputTokens, 0);
  const totalTokens = items.reduce((sum, m) => sum + m.totalTokens, 0);

  const avgTokensPerCompletedTask =
    completedTasks > 0 ? Math.round(totalTokens / completedTasks) : 0;
  const outputToInputRatio =
    inputTokens > 0 ? roundTo(outputTokens / inputTokens, 3) : 0;

  const activeConcurrencySharePct =
    fleetActiveAgents > 0
      ? roundTo((activeAgents / fleetActiveAgents) * 100, 1)
      : 0;

  const totalEstimatedCostUsd = roundTo(
    items.reduce((sum, m) => sum + m.estimatedCostUsd, 0),
    6,
  );
  const estimatedCostPerCompletedTaskUsd =
    completedTasks > 0
      ? roundTo(totalEstimatedCostUsd / completedTasks, 6)
      : 0;

  const workloadMix: Record<WorkloadComplexity, number> = {
    light_lookup: items.reduce((s, m) => s + m.workload.counts.light_lookup, 0),
    standard_execution: items.reduce(
      (s, m) => s + m.workload.counts.standard_execution,
      0,
    ),
    complex_reasoning: items.reduce(
      (s, m) => s + m.workload.counts.complex_reasoning,
      0,
    ),
  };

  return {
    role,
    agentCount,
    activeAgents,
    anomalyAgents,
    completedTasks,
    failedTasks,
    abortedRuns,
    activeTasks,
    totalTasks,
    completionRatePct,
    failureRatePct,
    avgTaskDurationMs,
    avgTaskDurationSec,
    inputTokens,
    outputTokens,
    totalTokens,
    avgTokensPerCompletedTask,
    outputToInputRatio,
    activeConcurrencySharePct,
    totalEstimatedCostUsd,
    estimatedCostPerCompletedTaskUsd,
    workloadMix,
  };
}

function computeMultiAxisScores(params: {
  agentCount: number;
  activeAgents: number;
  anomalyAgents: number;
  completedTasks: number;
  failedTasks: number;
  completionRatePct: number;
  avgTaskDurationSec: number;
  avgTokensPerCompletedTask: number;
  outputToInputRatio: number;
  totalTokens: number;
  totalEstimatedCostUsd: number;
  estimatedCostPerCompletedTaskUsd: number;
}): MultiAxisScores {
  const resolvedTasks = params.completedTasks + params.failedTasks;

  // 1. Throughput (0-100): task completion velocity + active responsiveness
  let throughput = 0;
  if (params.completedTasks > 0 || params.activeAgents > 0) {
    const speedPart =
      params.avgTaskDurationSec > 0
        ? 60 * (1 / (1 + params.avgTaskDurationSec / 60))
        : params.completedTasks > 0
          ? 36
          : 20;
    const volumePart = Math.min(
      40,
      (params.completedTasks / Math.max(1, params.agentCount)) * 7 +
        (params.activeAgents / Math.max(1, params.agentCount)) * 12,
    );
    throughput = clamp(Math.round(speedPart + volumePart), 0, 100);
  }

  // 2. Reliability (0-100): completion rate minus anomaly penalties
  const anomalyPenalty =
    params.agentCount > 0 ? (params.anomalyAgents / params.agentCount) * 20 : 0;
  const rawReliability =
    resolvedTasks > 0
      ? params.completionRatePct - anomalyPenalty
      : params.anomalyAgents > 0
        ? 25
        : 55;
  const reliability = clamp(Math.round(rawReliability), 0, 100);

  // 3. Token Efficiency (0-100): lean tokens/completed-task + concise O/I ratio
  let tokenEfficiency = 50;
  if (params.completedTasks > 0) {
    const leanScore =
      70 * (1 / (1 + params.avgTokensPerCompletedTask / 12000));
    const verbosityOverflow = Math.max(0, params.outputToInputRatio - 0.55);
    const concisenessScore = 30 * (1 / (1 + verbosityOverflow * 1.4));
    tokenEfficiency = clamp(Math.round(leanScore + concisenessScore), 0, 100);
  } else if (params.totalTokens > 0) {
    tokenEfficiency = 20;
  }

  // 4. Cost Efficiency (0-100): low cost/completed-task backed by reliability
  let costEfficiency = 50;
  if (params.completedTasks > 0) {
    const rawCostScore =
      100 * (1 / (1 + params.estimatedCostPerCompletedTaskUsd / 0.04));
    const reliabilityWeight = 0.45 + 0.55 * (params.completionRatePct / 100);
    costEfficiency = clamp(Math.round(rawCostScore * reliabilityWeight), 0, 100);
  } else if (params.totalEstimatedCostUsd > 0) {
    costEfficiency = 12;
  }

  const composite = clamp(
    Math.round(
      reliability * 0.35 +
        costEfficiency * 0.25 +
        throughput * 0.2 +
        tokenEfficiency * 0.2,
    ),
    0,
    100,
  );

  return {
    throughput,
    reliability,
    tokenEfficiency,
    costEfficiency,
    composite,
  };
}

// ---------------------------------------------------------------------------
// Smart Subagent Routing Advisor (`recommendModelRouting`)
// ---------------------------------------------------------------------------

/**
 * Analyze multi-agent workload patterns, failure rates, conciseness, and
 * concurrency distribution to produce concrete, quantified routing advice.
 */
export function recommendModelRouting(
  input: ModelArenaInput,
): RoutingRecommendation[] {
  const activityFeed = input.activityFeed ?? [];
  const extracted = input.agents.map((agent) =>
    extractAgentMetrics(agent, input.agentStates[agent.id], activityFeed),
  );

  if (extracted.length === 0) {
    return [];
  }

  const fleetActiveAgents = extracted.filter((m) => m.isActive).length;
  const recommendations: RoutingRecommendation[] = [];

  // Group extracted metrics by model key
  const byModel = new Map<string, ExtractedAgentMetrics[]>();
  for (const item of extracted) {
    const list = byModel.get(item.pricing.key) ?? [];
    list.push(item);
    byModel.set(item.pricing.key, list);
  }

  // Rule 1: Heavy frontier models running simple read/search subagent tasks
  for (const [modelKey, items] of byModel.entries()) {
    const sample = items[0];
    if (sample.pricing.tier !== 'frontier') continue;

    const lightLookupSubagents = items.filter(
      (m) =>
        m.role === 'subagent' &&
        (m.workload.dominant === 'light_lookup' ||
          (m.workload.counts.light_lookup > 0 &&
            m.workload.counts.complex_reasoning === 0)),
    );

    if (lightLookupSubagents.length === 0) continue;

    const targetProfile = suggestEconomyTargetModel(sample.pricing.provider);
    if (targetProfile.key === modelKey) continue;

    const currentIn = lightLookupSubagents.reduce((s, m) => s + m.inputTokens, 0);
    const currentOut = lightLookupSubagents.reduce((s, m) => s + m.outputTokens, 0);
    const currentCost = lightLookupSubagents.reduce(
      (s, m) => s + m.estimatedCostUsd,
      0,
    );

    let costReductionPct: number;
    let savingsUsd = 0;

    if (currentCost > 0 && currentIn + currentOut > 0) {
      const projectedCost =
        (currentIn / 1_000_000) * targetProfile.inputCostPer1MUsd +
        (currentOut / 1_000_000) * targetProfile.outputCostPer1MUsd;
      savingsUsd = Math.max(0, roundTo(currentCost - projectedCost, 4));
      costReductionPct = clamp(
        roundTo(((currentCost - projectedCost) / currentCost) * 100, 1),
        15,
        96,
      );
    } else {
      const currentBlended =
        sample.pricing.inputCostPer1MUsd * 0.75 +
        sample.pricing.outputCostPer1MUsd * 0.25;
      const targetBlended =
        targetProfile.inputCostPer1MUsd * 0.75 +
        targetProfile.outputCostPer1MUsd * 0.25;
      costReductionPct = clamp(
        roundTo(((currentBlended - targetBlended) / currentBlended) * 100, 1),
        15,
        96,
      );
    }

    const throughputGainPct = clamp(
      35 + Math.min(25, lightLookupSubagents.length * 6),
      30,
      65,
    );

    recommendations.push({
      id: `rec-downshift-${modelKey.replace(/[^a-z0-9]+/gi, '-')}`,
      category: 'cost_optimization',
      priority: 'high',
      title: `Offload read/search subagents from ${sample.pricing.displayName} to ${targetProfile.displayName}`,
      summary: `${lightLookupSubagents.length} worker subagent${lightLookupSubagents.length === 1 ? ' is' : 's are'} using frontier model ${sample.pricing.displayName} for routine read/search/lookup workloads. Routing these subagents to ${targetProfile.displayName} cuts subagent token spend by ~${costReductionPct}% and boosts lookup throughput by ~${throughputGainPct}%.`,
      rationale:
        'Retrieval, file scanning, and status summarization have low reasoning entropy and rarely benefit from frontier pricing or deep-reasoning latency.',
      sourceModelKey: modelKey,
      recommendedModelKey: targetProfile.key,
      targetRole: 'subagent',
      affectedAgentIds: lightLookupSubagents.map((m) => m.agent.id),
      affectedAgentNames: lightLookupSubagents.map((m) => m.agent.name),
      estimatedCostReductionPct: costReductionPct,
      estimatedThroughputGainPct: throughputGainPct,
      estimatedSavingsUsd: savingsUsd,
      confidenceScore: 92,
      actionLabel: `Route subagents → ${targetProfile.displayName}`,
    });
  }

  // Rule 2: High failure / abort rates on complex debugging with tiny/economy models
  for (const [modelKey, items] of byModel.entries()) {
    const sample = items[0];
    if (sample.pricing.tier !== 'economy') continue;

    const strugglingComplexAgents = items.filter((m) => {
      const resolved = m.completedTasks + m.failedTasks;
      const agentFailRate = resolved > 0 ? (m.failedTasks / resolved) * 100 : 0;
      const hasComplexWork =
        m.workload.dominant === 'complex_reasoning' ||
        m.workload.counts.complex_reasoning > 0;
      return (
        hasComplexWork &&
        (agentFailRate >= 25 || m.failedTasks >= 2 || m.abortedRuns > 0 || m.isAnomaly)
      );
    });

    const bucketCompleted = items.reduce((s, m) => s + m.completedTasks, 0);
    const bucketFailed = items.reduce((s, m) => s + m.failedTasks, 0);
    const bucketResolved = bucketCompleted + bucketFailed;
    const bucketFailRate =
      bucketResolved > 0 ? (bucketFailed / bucketResolved) * 100 : 0;

    if (strugglingComplexAgents.length === 0 && bucketFailRate < 35) {
      continue;
    }

    const targetAgents =
      strugglingComplexAgents.length > 0 ? strugglingComplexAgents : items;
    const targetCompleted = targetAgents.reduce((s, m) => s + m.completedTasks, 0);
    const targetFailed = targetAgents.reduce((s, m) => s + m.failedTasks, 0);
    const targetResolved = targetCompleted + targetFailed;
    const effectiveFailRate =
      targetResolved > 0 ? roundTo((targetFailed / targetResolved) * 100, 1) : 40;

    const frontierTarget = suggestFrontierTargetModel(sample.pricing.provider);
    const throughputGainPct = clamp(
      Math.round(effectiveFailRate * 0.85 + 15),
      25,
      80,
    );

    const hasCoordinators = targetAgents.some((m) => m.role === 'coordinator');
    const hasSubagents = targetAgents.some((m) => m.role === 'subagent');
    const targetRole: AgentArenaRole | 'both' =
      hasCoordinators && hasSubagents
        ? 'both'
        : hasSubagents
          ? 'subagent'
          : 'coordinator';

    recommendations.push({
      id: `rec-escalate-${modelKey.replace(/[^a-z0-9]+/gi, '-')}`,
      category: 'reliability_escalation',
      priority: 'high',
      title: `Escalate complex debugging from ${sample.pricing.displayName} to ${frontierTarget.displayName}`,
      summary: `${targetAgents.length} agent${targetAgents.length === 1 ? '' : 's'} on lightweight model ${sample.pricing.displayName} recorded a ${effectiveFailRate}% failure/abort rate on debugging & complex execution. Escalating to ${frontierTarget.displayName} eliminates retry loops for an estimated +${throughputGainPct}% effective completion throughput.`,
      rationale:
        'Root-cause debugging, multi-file refactors, and deployment recovery require deeper multi-step reasoning; economy models frequently stall or fail tool invariants.',
      sourceModelKey: modelKey,
      recommendedModelKey: frontierTarget.key,
      targetRole,
      affectedAgentIds: targetAgents.map((m) => m.agent.id),
      affectedAgentNames: targetAgents.map((m) => m.agent.name),
      estimatedCostReductionPct: 0,
      estimatedThroughputGainPct: throughputGainPct,
      estimatedSavingsUsd: 0,
      confidenceScore: 89,
      actionLabel: `Escalate debugging → ${frontierTarget.displayName}`,
    });
  }

  // Rule 3: Single-model concurrency bottleneck / monoculture contention
  for (const [modelKey, items] of byModel.entries()) {
    const sample = items[0];
    const activeInBucket = items.filter((m) => m.isActive).length;
    const activeSharePct =
      fleetActiveAgents > 0 ? (activeInBucket / fleetActiveAgents) * 100 : 0;
    const fleetSharePct = (items.length / extracted.length) * 100;
    const hasOverloadOrSlow = items.some(
      (m) =>
        m.isOverloaded ||
        m.durationsMs.some((d) => d > 90_000),
    );

    const isActiveBottleneck =
      fleetActiveAgents >= 2 && activeInBucket >= 2 && activeSharePct >= 75 && extracted.length >= 3;
    const isFleetMonoculture =
      extracted.length >= 3 && fleetSharePct >= 80;

    if (!isActiveBottleneck && !isFleetMonoculture) continue;

    const shardCandidates = items.filter((m) => m.role === 'subagent');
    const affected = shardCandidates.length > 0 ? shardCandidates : items.slice(1);
    if (affected.length === 0) continue;

    const secondaryTarget = suggestSecondaryProviderEconomyModel(
      sample.pricing.provider,
    );
    if (secondaryTarget.key === modelKey) continue;

    const dominantPct = roundTo(Math.max(activeSharePct, fleetSharePct), 1);
    const throughputGainPct = clamp(
      Math.round((dominantPct - 50) * 0.7 + (hasOverloadOrSlow ? 18 : 10)),
      22,
      60,
    );

    const currentBlended =
      sample.pricing.inputCostPer1MUsd * 0.75 +
      sample.pricing.outputCostPer1MUsd * 0.25;
    const targetBlended =
      secondaryTarget.inputCostPer1MUsd * 0.75 +
      secondaryTarget.outputCostPer1MUsd * 0.25;
    const rawShardReduction =
      currentBlended > targetBlended
        ? ((currentBlended - targetBlended) / currentBlended) *
          (affected.length / items.length) *
          100
        : 0;
    const costReductionPct = roundTo(clamp(rawShardReduction, 0, 75), 1);

    const affectedCost = affected.reduce((s, m) => s + m.estimatedCostUsd, 0);
    const savingsUsd =
      costReductionPct > 0 && currentBlended > targetBlended
        ? roundTo(
            affectedCost * ((currentBlended - targetBlended) / currentBlended),
            4,
          )
        : 0;

    recommendations.push({
      id: `rec-bottleneck-${modelKey.replace(/[^a-z0-9]+/gi, '-')}`,
      category: 'bottleneck_relief',
      priority: dominantPct >= 90 || hasOverloadOrSlow ? 'high' : 'medium',
      title: `Relieve single-model bottleneck on ${sample.pricing.displayName} (${dominantPct}% share)`,
      summary: `${items.length}/${extracted.length} agents (${dominantPct}% share) contend for the same ${sample.pricing.displayName} rate-limit bucket. Sharding ${affected.length} worker session${affected.length === 1 ? '' : 's'} onto ${secondaryTarget.displayName} yields ~+${throughputGainPct}% parallel throughput${costReductionPct > 0 ? ` and ~${costReductionPct}% lower fleet cost` : ''}.`,
      rationale:
        'Concentrating coordinator and parallel worker traffic on a single model endpoint causes TPM/RPM queueing spikes and tail-latency amplification.',
      sourceModelKey: modelKey,
      recommendedModelKey: secondaryTarget.key,
      targetRole: shardCandidates.length > 0 ? 'subagent' : 'both',
      affectedAgentIds: affected.map((m) => m.agent.id),
      affectedAgentNames: affected.map((m) => m.agent.name),
      estimatedCostReductionPct: costReductionPct,
      estimatedThroughputGainPct: throughputGainPct,
      estimatedSavingsUsd: savingsUsd,
      confidenceScore: 84,
      actionLabel: `Shard workers → ${secondaryTarget.displayName}`,
    });
  }

  // Rule 4: Verbose output-to-input ratio inflating output token spend
  for (const [modelKey, items] of byModel.entries()) {
    const sample = items[0];
    const bucketIn = items.reduce((s, m) => s + m.inputTokens, 0);
    const bucketOut = items.reduce((s, m) => s + m.outputTokens, 0);
    const bucketCompleted = items.reduce((s, m) => s + m.completedTasks, 0);
    const oiRatio = bucketIn > 0 ? bucketOut / bucketIn : 0;
    const avgTok =
      bucketCompleted > 0 ? (bucketIn + bucketOut) / bucketCompleted : bucketIn + bucketOut;

    if (bucketIn < 1000 || oiRatio <= 0.9 || avgTok < 4000) continue;

    const targetRatio = 0.45;
    const trimmedOut = bucketIn * targetRatio;
    const currentCost =
      (bucketIn / 1_000_000) * sample.pricing.inputCostPer1MUsd +
      (bucketOut / 1_000_000) * sample.pricing.outputCostPer1MUsd;
    const projectedCost =
      (bucketIn / 1_000_000) * sample.pricing.inputCostPer1MUsd +
      (trimmedOut / 1_000_000) * sample.pricing.outputCostPer1MUsd;

    const costReductionPct =
      currentCost > 0
        ? clamp(roundTo(((currentCost - projectedCost) / currentCost) * 100, 1), 12, 55)
        : 22;
    const savingsUsd = Math.max(0, roundTo(currentCost - projectedCost, 4));
    const throughputGainPct = clamp(Math.round((oiRatio - targetRatio) * 28), 15, 38);

    recommendations.push({
      id: `rec-conciseness-${modelKey.replace(/[^a-z0-9]+/gi, '-')}`,
      category: 'token_hygiene',
      priority: costReductionPct >= 28 ? 'medium' : 'low',
      title: `Tighten output conciseness on ${sample.pricing.displayName} (${roundTo(oiRatio, 2)}x O/I)`,
      summary: `${sample.pricing.displayName} generates ${roundTo(oiRatio, 2)} output tokens per input token. Enforcing compact JSON/summary handoffs trims ~${costReductionPct}% model spend and speeds up streaming by ~${throughputGainPct}%.`,
      rationale:
        'Output tokens cost 3x–5x more than input tokens and dominate generation wall-clock latency during coordinator-subagent handoffs.',
      sourceModelKey: modelKey,
      recommendedModelKey: modelKey,
      targetRole: items.some((m) => m.role === 'subagent') ? 'subagent' : 'both',
      affectedAgentIds: items.map((m) => m.agent.id),
      affectedAgentNames: items.map((m) => m.agent.name),
      estimatedCostReductionPct: costReductionPct,
      estimatedThroughputGainPct: throughputGainPct,
      estimatedSavingsUsd: savingsUsd,
      confidenceScore: 78,
      actionLabel: 'Enforce compact handoff schema',
    });
  }

  // Rule 5: Coordinator managing subagents while running on an economy model
  const parentIdsWithChildren = new Set<string>();
  for (const agent of input.agents) {
    if (agent.parentId) parentIdsWithChildren.add(agent.parentId);
    if (agent.subagentIds && agent.subagentIds.length > 0) {
      parentIdsWithChildren.add(agent.id);
    }
  }

  const underpoweredCoordinators = extracted.filter(
    (m) =>
      m.role === 'coordinator' &&
      parentIdsWithChildren.has(m.agent.id) &&
      m.pricing.tier === 'economy',
  );

  if (underpoweredCoordinators.length > 0) {
    const first = underpoweredCoordinators[0];
    const alreadyEscalated = recommendations.some(
      (r) =>
        r.category === 'reliability_escalation' &&
        r.sourceModelKey === first.pricing.key &&
        underpoweredCoordinators.every((c) => r.affectedAgentIds.includes(c.agent.id)),
    );

    if (!alreadyEscalated) {
      const plannerTarget = suggestFrontierTargetModel(first.pricing.provider);
      recommendations.push({
        id: `rec-coordinator-tier-${first.pricing.key.replace(/[^a-z0-9]+/gi, '-')}`,
        category: 'role_alignment',
        priority: 'medium',
        title: `Promote coordinator${underpoweredCoordinators.length > 1 ? 's' : ''} from ${first.pricing.displayName} to ${plannerTarget.displayName}`,
        summary: `${underpoweredCoordinators.length} coordinator${underpoweredCoordinators.length === 1 ? ' is' : 's are'} orchestrating subagent trees on economy model ${first.pricing.displayName}. Upgrading coordinators to ${plannerTarget.displayName} ("Smart Brain, Fast Hands") improves decomposition quality for ~+28% end-to-end workflow throughput.`,
        rationale:
          'Coordinators perform task decomposition, conflict resolution, and synthesis where planning accuracy prevents downstream subagent rework.',
        sourceModelKey: first.pricing.key,
        recommendedModelKey: plannerTarget.key,
        targetRole: 'coordinator',
        affectedAgentIds: underpoweredCoordinators.map((m) => m.agent.id),
        affectedAgentNames: underpoweredCoordinators.map((m) => m.agent.name),
        estimatedCostReductionPct: 0,
        estimatedThroughputGainPct: 28,
        estimatedSavingsUsd: 0,
        confidenceScore: 81,
        actionLabel: `Upgrade coordinator → ${plannerTarget.displayName}`,
      });
    }
  }

  const priorityRank: Record<RecommendationPriority, number> = {
    high: 3,
    medium: 2,
    low: 1,
  };

  return recommendations.sort((a, b) => {
    const pDiff = priorityRank[b.priority] - priorityRank[a.priority];
    if (pDiff !== 0) return pDiff;
    const scoreA = a.estimatedCostReductionPct + a.estimatedThroughputGainPct;
    const scoreB = b.estimatedCostReductionPct + b.estimatedThroughputGainPct;
    return scoreB - scoreA;
  });
}

// ---------------------------------------------------------------------------
// Full Arena Report Builder & What-If Simulator
// ---------------------------------------------------------------------------

/**
 * Build the complete Multi-Model Efficiency Arena report across all agents,
 * roles (`coordinator` vs `subagent`), and `(modelProvider, model)` pairs.
 */
export function buildModelArenaReport(input: ModelArenaInput): ModelArenaReport {
  const activityFeed = input.activityFeed ?? [];
  const extracted = input.agents.map((agent) =>
    extractAgentMetrics(agent, input.agentStates[agent.id], activityFeed),
  );

  const fleetActiveAgents = extracted.filter((m) => m.isActive).length;

  // Global role breakdown
  const coordinatorItems = extracted.filter((m) => m.role === 'coordinator');
  const subagentItems = extracted.filter((m) => m.role === 'subagent');

  const roleSummaries = {
    coordinator: summarizeRoleBucket('coordinator', coordinatorItems, fleetActiveAgents),
    subagent: summarizeRoleBucket('subagent', subagentItems, fleetActiveAgents),
  };

  // Group by (modelProvider, model)
  const grouped = new Map<string, ExtractedAgentMetrics[]>();
  for (const item of extracted) {
    const bucket = grouped.get(item.pricing.key) ?? [];
    bucket.push(item);
    grouped.set(item.pricing.key, bucket);
  }

  const models: ModelScorecard[] = [];

  for (const [key, items] of grouped.entries()) {
    const pricingProfile = items[0].pricing;
    const combinedSummary = summarizeRoleBucket('coordinator', items, fleetActiveAgents);
    const coordSummary = summarizeRoleBucket(
      'coordinator',
      items.filter((m) => m.role === 'coordinator'),
      fleetActiveAgents,
    );
    const subSummary = summarizeRoleBucket(
      'subagent',
      items.filter((m) => m.role === 'subagent'),
      fleetActiveAgents,
    );

    const axes = computeMultiAxisScores({
      agentCount: combinedSummary.agentCount,
      activeAgents: combinedSummary.activeAgents,
      anomalyAgents: combinedSummary.anomalyAgents,
      completedTasks: combinedSummary.completedTasks,
      failedTasks: combinedSummary.failedTasks,
      completionRatePct: combinedSummary.completionRatePct,
      avgTaskDurationSec: combinedSummary.avgTaskDurationSec,
      avgTokensPerCompletedTask: combinedSummary.avgTokensPerCompletedTask,
      outputToInputRatio: combinedSummary.outputToInputRatio,
      totalTokens: combinedSummary.totalTokens,
      totalEstimatedCostUsd: combinedSummary.totalEstimatedCostUsd,
      estimatedCostPerCompletedTaskUsd: combinedSummary.estimatedCostPerCompletedTaskUsd,
    });

    models.push({
      key,
      modelProvider: pricingProfile.provider,
      model: pricingProfile.model,
      displayName: pricingProfile.displayName,
      tier: pricingProfile.tier,
      pricing: {
        inputCostPer1MUsd: pricingProfile.inputCostPer1MUsd,
        outputCostPer1MUsd: pricingProfile.outputCostPer1MUsd,
      },
      agentIds: items.map((m) => m.agent.id),
      agentNames: items.map((m) => m.agent.name),
      agentCount: combinedSummary.agentCount,
      coordinatorCount: coordSummary.agentCount,
      subagentCount: subSummary.agentCount,
      activeAgents: combinedSummary.activeAgents,
      anomalyAgents: combinedSummary.anomalyAgents,
      completedTasks: combinedSummary.completedTasks,
      failedTasks: combinedSummary.failedTasks,
      abortedRuns: combinedSummary.abortedRuns,
      activeTasks: combinedSummary.activeTasks,
      totalTasks: combinedSummary.totalTasks,
      completionRatePct: combinedSummary.completionRatePct,
      failureRatePct: combinedSummary.failureRatePct,
      avgTaskDurationMs: combinedSummary.avgTaskDurationMs,
      avgTaskDurationSec: combinedSummary.avgTaskDurationSec,
      inputTokens: combinedSummary.inputTokens,
      outputTokens: combinedSummary.outputTokens,
      totalTokens: combinedSummary.totalTokens,
      avgTokensPerCompletedTask: combinedSummary.avgTokensPerCompletedTask,
      outputToInputRatio: combinedSummary.outputToInputRatio,
      activeConcurrencySharePct: combinedSummary.activeConcurrencySharePct,
      totalEstimatedCostUsd: combinedSummary.totalEstimatedCostUsd,
      estimatedCostPerCompletedTaskUsd: combinedSummary.estimatedCostPerCompletedTaskUsd,
      workloadMix: combinedSummary.workloadMix,
      axes,
      roleBreakdown: {
        coordinator: coordSummary,
        subagent: subSummary,
      },
    });
  }

  models.sort((a, b) => {
    if (b.axes.composite !== a.axes.composite) {
      return b.axes.composite - a.axes.composite;
    }
    return b.completedTasks - a.completedTasks;
  });

  const fleetSummary = summarizeRoleBucket('coordinator', extracted, fleetActiveAgents);

  const totals: ModelArenaTotals = {
    distinctModels: models.length,
    totalAgents: extracted.length,
    activeAgents: fleetActiveAgents,
    completedTasks: fleetSummary.completedTasks,
    failedTasks: fleetSummary.failedTasks,
    abortedRuns: fleetSummary.abortedRuns,
    totalTasks: fleetSummary.totalTasks,
    overallCompletionRatePct: fleetSummary.completionRatePct,
    overallFailureRatePct: fleetSummary.failureRatePct,
    avgTaskDurationSec: fleetSummary.avgTaskDurationSec,
    totalInputTokens: fleetSummary.inputTokens,
    totalOutputTokens: fleetSummary.outputTokens,
    totalTokens: fleetSummary.totalTokens,
    avgTokensPerCompletedTask: fleetSummary.avgTokensPerCompletedTask,
    overallOutputToInputRatio: fleetSummary.outputToInputRatio,
    totalEstimatedCostUsd: fleetSummary.totalEstimatedCostUsd,
    avgCostPerCompletedTaskUsd: fleetSummary.estimatedCostPerCompletedTaskUsd,
  };

  const recommendations = recommendModelRouting(input);

  const topOverallModelKey = models.length > 0 ? models[0].key : null;
  const bestValueCandidate = [...models]
    .filter((m) => m.completedTasks > 0)
    .sort((a, b) => b.axes.costEfficiency - a.axes.costEfficiency)[0];
  const bestValueModelKey = bestValueCandidate
    ? bestValueCandidate.key
    : topOverallModelKey;

  return {
    models,
    roleSummaries,
    recommendations,
    totals,
    topOverallModelKey,
    bestValueModelKey,
  };
}

/**
 * Compute projected fleet savings and throughput lift when applying a subset
 * of routing optimization recommendations.
 */
export function simulateRoutingRecommendations(
  report: ModelArenaReport,
  selectedIds: string[],
): RoutingSimulationResult {
  const selectedSet = new Set(selectedIds);
  const chosen = report.recommendations.filter((rec) => selectedSet.has(rec.id));

  const baselineCostUsd = report.totals.totalEstimatedCostUsd;
  if (chosen.length === 0) {
    return {
      selectedIds: [],
      baselineCostUsd,
      projectedCostUsd: baselineCostUsd,
      projectedCostReductionPct: 0,
      projectedSavingsUsd: 0,
      projectedThroughputGainPct: 0,
      affectedAgentCount: 0,
    };
  }

  const affectedAgents = new Set<string>();
  let cumulativeSavingsUsd = 0;
  let diminishingFactor = 1;
  let blendedThroughputGain = 0;
  let fallbackPctReduction = 0;

  for (const rec of chosen) {
    for (const id of rec.affectedAgentIds) {
      affectedAgents.add(id);
    }
    cumulativeSavingsUsd += rec.estimatedSavingsUsd * diminishingFactor;
    blendedThroughputGain += rec.estimatedThroughputGainPct * diminishingFactor;
    fallbackPctReduction +=
      rec.estimatedCostReductionPct * 0.45 * diminishingFactor;
    diminishingFactor *= 0.72;
  }

  const cappedSavingsUsd =
    baselineCostUsd > 0
      ? roundTo(Math.min(baselineCostUsd * 0.9, cumulativeSavingsUsd), 4)
      : 0;
  const projectedCostUsd = roundTo(
    Math.max(0, baselineCostUsd - cappedSavingsUsd),
    4,
  );
  const projectedCostReductionPct =
    baselineCostUsd > 0 && cappedSavingsUsd > 0
      ? clamp(roundTo((cappedSavingsUsd / baselineCostUsd) * 100, 1), 0, 90)
      : clamp(roundTo(fallbackPctReduction, 1), 0, 85);

  return {
    selectedIds: chosen.map((c) => c.id),
    baselineCostUsd,
    projectedCostUsd,
    projectedCostReductionPct,
    projectedSavingsUsd: cappedSavingsUsd,
    projectedThroughputGainPct: clamp(Math.round(blendedThroughputGain), 0, 120),
    affectedAgentCount: affectedAgents.size,
  };
}

// ---------------------------------------------------------------------------
// Demo Enrichment & Display Formatters
// ---------------------------------------------------------------------------

const DEMO_MODEL_PROFILES: Array<{
  modelProvider: string;
  model: string;
  isSubagent: boolean;
}> = [
  { modelProvider: 'anthropic', model: 'claude-opus-4', isSubagent: false },
  { modelProvider: 'anthropic', model: 'claude-opus-4', isSubagent: true },
  { modelProvider: 'openai', model: 'gpt-4o-mini', isSubagent: true },
  { modelProvider: 'openai', model: 'gpt-4o', isSubagent: false },
  { modelProvider: 'google', model: 'gemini-2.5-flash', isSubagent: true },
];

/**
 * Deterministically assign multi-model and coordinator/subagent metadata when
 * running in demo mode with unassigned model fields.
 */
export function enrichDemoArenaAgents(agents: AgentConfig[]): AgentConfig[] {
  if (agents.length === 0) return [];
  const allUnassigned = agents.every(
    (a) => !a.model && !a.modelProvider,
  );
  if (!allUnassigned) return agents;

  const rootId = agents[0].id;
  return agents.map((agent, idx) => {
    const profile = DEMO_MODEL_PROFILES[idx % DEMO_MODEL_PROFILES.length];
    const isSubagent = idx > 0 ? profile.isSubagent : false;
    return {
      ...agent,
      modelProvider: profile.modelProvider,
      model: profile.model,
      isSubagent,
      parentId: isSubagent ? rootId : null,
      subagentIds:
        idx === 0 && agents.length > 1
          ? agents.slice(1).map((child) => child.id)
          : agent.subagentIds,
    };
  });
}

export function formatArenaCost(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00';
  if (usd >= 10) return `$${usd.toFixed(2)}`;
  if (usd >= 0.1) return `$${usd.toFixed(3)}`;
  if (usd >= 0.001) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(5)}`;
}

export function formatArenaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}m ${secs}s`;
}
