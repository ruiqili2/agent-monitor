// ============================================================================
// Multi-Agent Usage, Prompt Cache Economics & Context Telemetry Engine
// ============================================================================

import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
  TokenUsage,
} from './types';

// ---------------------------------------------------------------------------
// 1. Model Pricing & Context Window Registry Types
// ---------------------------------------------------------------------------

export type ModelProviderFamily =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'deepseek'
  | 'qwen'
  | 'zhipu'
  | 'minimax'
  | 'moonshot'
  | 'xai'
  | 'local'
  | 'unknown';

export type ModelTier =
  | 'frontier'
  | 'reasoning'
  | 'balanced'
  | 'fast'
  | 'local'
  | 'fallback';

export interface ModelPricingProfile {
  /** Canonical profile identifier (e.g. 'claude-sonnet-4', 'gpt-5', 'local-ollama') */
  id: string;
  /** Human-readable model label */
  displayName: string;
  /** Provider family */
  provider: ModelProviderFamily;
  /** Normalized substrings/aliases used for fuzzy matching */
  aliases: string[];
  /** Standard uncached input USD per 1M tokens */
  inputPer1M: number;
  /** Output / completion USD per 1M tokens */
  outputPer1M: number;
  /** Cached prompt read USD per 1M tokens */
  cacheReadPer1M: number;
  /** Cache creation / write USD per 1M tokens */
  cacheWritePer1M: number;
  /** Default context window capacity in tokens */
  defaultMaxContextTokens: number;
  /** Default auto-compaction trigger ratio (0..1) */
  defaultAutoCompactionRatio: number;
  /** True for local/self-hosted zero-marginal-cost inference runtimes */
  isLocalZeroCost: boolean;
  /** Capability/cost tier used for FinOps waste diagnostics */
  tier: ModelTier;
}

export interface ModelPricingOverride {
  displayName?: string;
  provider?: ModelProviderFamily;
  inputPer1M?: number;
  outputPer1M?: number;
  cacheReadPer1M?: number;
  cacheWritePer1M?: number;
  defaultMaxContextTokens?: number;
  defaultAutoCompactionRatio?: number;
  isLocalZeroCost?: boolean;
  tier?: ModelTier;
}

export type CustomPricingMap = Record<string, ModelPricingOverride>;

// ---------------------------------------------------------------------------
// 2. Prompt Cache Economics Types
// ---------------------------------------------------------------------------

export type CacheDataSource = 'reported' | 'estimated' | 'unreported';

export type CacheEstimationMode = 'unreported' | 'heuristic';

export interface PromptCacheInput {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  /**
   * Set true when `inputTokens` already includes `cacheReadTokens` + `cacheWriteTokens`
   * (e.g., OpenAI `prompt_tokens`). Defaults to false (Anthropic/OpenClaw separate buckets).
   */
  inputIncludesCache?: boolean;
  model?: string | null;
  modelProvider?: string | null;
  customPricing?: CustomPricingMap;
  cacheEstimationMode?: CacheEstimationMode;
}

export interface PromptCacheEconomics {
  cacheDataSource: CacheDataSource;
  uncachedInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalPromptTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Percentage of total prompt tokens served from cache (0..100) */
  cacheHitRatioPct: number;
  /** Actual billed cost in USD accounting for cache read discounts and write premiums */
  actualCostUsd: number;
  /** Counterfactual cost in USD if all prompt tokens were billed at standard uncached input rate */
  uncachedCounterfactualCostUsd: number;
  /** Net USD saved by prompt caching (`uncachedCounterfactualCostUsd - actualCostUsd`) */
  netCacheSavingsUsd: number;
  /** Net percentage of total counterfactual spend saved (`netCacheSavingsUsd / uncachedCounterfactualCostUsd * 100`) */
  netCacheSavingsPct: number;
  /** Advisory estimate of potential savings if prefix caching were enabled on unreported multi-turn workloads */
  potentialCacheSavingsUsd: number;
  resolvedModel: ModelPricingProfile;
}

// ---------------------------------------------------------------------------
// 3. Context Window Saturation & Compaction Forecast Types
// ---------------------------------------------------------------------------

export type ContextHealthTier =
  | 'healthy'
  | 'elevated'
  | 'compaction_imminent'
  | 'critical_overflow';

export type CompactionRecommendation =
  | 'none'
  | 'monitor'
  | 'compact_soon'
  | 'compact_or_reset_now';

export interface ContextHealthInput {
  agentId: string;
  agentName: string;
  agentEmoji?: string;
  isSubagent?: boolean;
  model?: string | null;
  modelProvider?: string | null;
  contextTokens?: number | null;
  maxContextTokens?: number | null;
  systemTokens?: number | null;
  totalTokens?: number;
  turnCount?: number | null;
  totalTasks?: number;
  tokenUsage?: TokenUsage[];
  autoCompactionRatio?: number;
  customPricing?: CustomPricingMap;
}

export interface ContextHealth {
  agentId: string;
  agentName: string;
  agentEmoji: string;
  isSubagent: boolean;
  model: string;
  resolvedModel: ModelPricingProfile;
  contextTokens: number;
  maxContextTokens: number;
  estimatedSystemTokens: number;
  estimatedHistoryTokens: number;
  remainingHeadroomTokens: number;
  /** Ratio `contextTokens / maxContextTokens` (0..1+) */
  fillRatio: number;
  /** Percentage `fillRatio * 100` (0..100+) */
  fillPct: number;
  status: ContextHealthTier;
  recommendation: CompactionRecommendation;
  compactRecommended: boolean;
  autoCompactionRatio: number;
  compactionTriggerTokens: number;
  tokensUntilCompaction: number;
  tokenGrowthPerTurn: number;
  /** Estimated turns before reaching `compactionTriggerTokens` (`0` if already at/past trigger, `null` if no growth) */
  estimatedTurnsRemaining: number | null;
}

// ---------------------------------------------------------------------------
// 4. Hierarchical Subtree Cost & Token Attribution Types
// ---------------------------------------------------------------------------

export interface AgentTelemetryInput {
  id: string;
  name: string;
  emoji?: string;
  model?: string | null;
  modelProvider?: string | null;
  sessionKey?: string | null;
  isSubagent?: boolean;
  parentId?: string | null;
  parentSessionKey?: string | null;
  rootId?: string | null;
  depth?: number;
  subagentIds?: string[];
  behavior?: AgentBehavior | string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number | null;
  cacheWriteTokens?: number | null;
  inputIncludesCache?: boolean;
  contextTokens?: number | null;
  maxContextTokens?: number | null;
  systemTokens?: number | null;
  turnCount?: number | null;
  totalTasks?: number;
  completedTasks?: number;
  failedTasks?: number;
  uptimeMs?: number;
  tokenUsage?: TokenUsage[];
  taskHistory?: AgentTask[];
}

export interface SubtreeCostNode {
  agentId: string;
  agentName: string;
  agentEmoji: string;
  model: string;
  resolvedModel: ModelPricingProfile;
  isSubagent: boolean;
  parentId: string | null;
  rootId: string;
  depth: number;
  behavior: string;
  cacheDataSource: CacheDataSource;
  cacheHitRatioPct: number;
  netCacheSavingsUsd: number;
  // Self metrics
  selfInputTokens: number;
  selfOutputTokens: number;
  selfCacheReadTokens: number;
  selfCacheWriteTokens: number;
  selfTokens: number;
  selfCostUsd: number;
  // Delegated subagent rollup (all descendants)
  delegatedInputTokens: number;
  delegatedOutputTokens: number;
  delegatedSubagentTokens: number;
  delegatedCostUsd: number;
  descendantCount: number;
  activeDescendantCount: number;
  // Combined subtree metrics (self + descendants)
  subtreeInputTokens: number;
  subtreeOutputTokens: number;
  subtreeTotalTokens: number;
  subtreeTotalCostUsd: number;
  // Fleet attribution percentages (0..100)
  costSharePct: number;
  selfCostSharePct: number;
  tokenSharePct: number;
  children: SubtreeCostNode[];
}

export interface SubtreeAttributionResult {
  roots: SubtreeCostNode[];
  flatNodes: SubtreeCostNode[];
  nodesById: Record<string, SubtreeCostNode>;
  fleetTotalTokens: number;
  fleetTotalCostUsd: number;
  delegatedSubagentTokens: number;
  delegatedSubagentCostUsd: number;
  delegatedCostSharePct: number;
}

// ---------------------------------------------------------------------------
// 5. Burn Rate, Velocity, Budget & Fleet Diagnostics Types
// ---------------------------------------------------------------------------

export interface WasteDiagnostic {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  code:
    | 'frontier_subagent_fanout'
    | 'high_prompt_amplification'
    | 'context_compaction_risk'
    | 'failed_task_burn';
  title: string;
  detail: string;
  agentId?: string;
  estimatedSavingsUsd?: number;
}

export interface BudgetStatus {
  softBudgetUsd: number;
  currentSpendUsd: number;
  projectedDailySpendUsd: number;
  utilizationPct: number;
  remainingBudgetUsd: number;
  hoursUntilBudgetExhausted: number | null;
  alertLevel: 'ok' | 'approaching' | 'exceeded';
}

export interface BurnRateDiagnostics {
  rollingWindowMinutes: number;
  tokensPerMinute: number;
  tokensPerSecond: number;
  usdPerHour: number;
  projectedDailyUsd: number;
  outputToInputRatio: number;
  completedTasks: number;
  failedTasks: number;
  tokensPerCompletedTask: number | null;
  costPerCompletedTaskUsd: number | null;
  efficiencyScore: number;
  budget: BudgetStatus;
  wasteDiagnostics: WasteDiagnostic[];
}

export interface ModelMixEntry {
  modelId: string;
  displayName: string;
  provider: ModelProviderFamily;
  isLocalZeroCost: boolean;
  agentCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
  costUsd: number;
  tokenSharePct: number;
  costSharePct: number;
}

export interface UsageTimeSeriesPoint {
  timestamp: number;
  label: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  cumulativeCostUsd: number;
}

export interface FleetUsageOptions {
  customPricing?: CustomPricingMap;
  cacheEstimationMode?: CacheEstimationMode;
  softBudgetUsd?: number;
  rollingWindowMinutes?: number;
  autoCompactionRatio?: number;
  now?: number;
  activityFeed?: ActivityEvent[];
}

export interface FleetUsageSummary {
  generatedAt: number;
  agentCount: number;
  coordinatorCount: number;
  subagentCount: number;
  localAgentCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalTokens: number;
  totalActualCostUsd: number;
  totalUncachedCostUsd: number;
  totalNetCacheSavingsUsd: number;
  fleetCacheHitRatioPct: number;
  fleetCacheSavingsPct: number;
  potentialCacheSavingsUsd: number;
  cacheDataSource: CacheDataSource;
  burnRate: BurnRateDiagnostics;
  subtree: SubtreeAttributionResult;
  contextHealth: ContextHealth[];
  modelMix: ModelMixEntry[];
  timeSeries: UsageTimeSeriesPoint[];
}

// ---------------------------------------------------------------------------
// Comprehensive Built-in Model Pricing & Context Registry
// ---------------------------------------------------------------------------

export const MODEL_PRICING_REGISTRY: readonly ModelPricingProfile[] = [
  // --- Anthropic ---
  {
    id: 'claude-opus-4',
    displayName: 'Claude Opus 4',
    provider: 'anthropic',
    aliases: ['claude-opus-4', 'claude-4-opus', 'opus-4', 'claude-3-opus', 'claude-opus'],
    inputPer1M: 15.0,
    outputPer1M: 75.0,
    cacheReadPer1M: 1.5,
    cacheWritePer1M: 18.75,
    defaultMaxContextTokens: 200_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'frontier',
  },
  {
    id: 'claude-sonnet-4',
    displayName: 'Claude Sonnet 4',
    provider: 'anthropic',
    aliases: [
      'claude-sonnet-4',
      'claude-4-sonnet',
      'sonnet-4',
      'claude-3-7-sonnet',
      'claude-3.7-sonnet',
      'claude-3-5-sonnet',
      'claude-3.5-sonnet',
      'claude-sonnet',
      'claude-code',
    ],
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.3,
    cacheWritePer1M: 3.75,
    defaultMaxContextTokens: 200_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },
  {
    id: 'claude-haiku',
    displayName: 'Claude Haiku',
    provider: 'anthropic',
    aliases: [
      'claude-haiku-4',
      'claude-4-haiku',
      'claude-3-5-haiku',
      'claude-3.5-haiku',
      'claude-3-haiku',
      'claude-haiku',
      'haiku',
    ],
    inputPer1M: 0.8,
    outputPer1M: 4.0,
    cacheReadPer1M: 0.08,
    cacheWritePer1M: 1.0,
    defaultMaxContextTokens: 200_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },

  // --- OpenAI ---
  {
    id: 'codex',
    displayName: 'OpenAI Codex',
    provider: 'openai',
    aliases: ['gpt-5-codex', 'gpt-5.1-codex', 'gpt-5.2-codex', 'gpt-5.3-codex', 'codex-mini', 'codex'],
    inputPer1M: 1.5,
    outputPer1M: 6.0,
    cacheReadPer1M: 0.375,
    cacheWritePer1M: 1.5,
    defaultMaxContextTokens: 272_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },
  {
    id: 'gpt-5-mini',
    displayName: 'GPT-5 Mini',
    provider: 'openai',
    aliases: ['gpt-5-mini', 'gpt-5.4-mini', 'gpt-5-nano'],
    inputPer1M: 0.25,
    outputPer1M: 2.0,
    cacheReadPer1M: 0.025,
    cacheWritePer1M: 0.25,
    defaultMaxContextTokens: 400_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },
  {
    id: 'gpt-5',
    displayName: 'GPT-5',
    provider: 'openai',
    aliases: ['gpt-5', 'gpt-5.1', 'gpt-5.2', 'gpt-5.3', 'gpt-5.4'],
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.125,
    cacheWritePer1M: 1.25,
    defaultMaxContextTokens: 400_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'frontier',
  },
  {
    id: 'o4-mini',
    displayName: 'OpenAI o4-mini',
    provider: 'openai',
    aliases: ['o4-mini', 'o3-mini', 'o1-mini'],
    inputPer1M: 1.1,
    outputPer1M: 4.4,
    cacheReadPer1M: 0.275,
    cacheWritePer1M: 1.1,
    defaultMaxContextTokens: 200_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'reasoning',
  },
  {
    id: 'o3',
    displayName: 'OpenAI o3',
    provider: 'openai',
    aliases: ['o3-pro', 'o3', 'o1-pro', 'o1'],
    inputPer1M: 2.0,
    outputPer1M: 8.0,
    cacheReadPer1M: 0.5,
    cacheWritePer1M: 2.0,
    defaultMaxContextTokens: 200_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'reasoning',
  },
  {
    id: 'gpt-4o-mini',
    displayName: 'GPT-4o Mini',
    provider: 'openai',
    aliases: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1-nano'],
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.15,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },
  {
    id: 'gpt-4o',
    displayName: 'GPT-4o',
    provider: 'openai',
    aliases: ['gpt-4o', 'chatgpt-4o', 'gpt-4.1', 'gpt-4-turbo', 'gpt-4'],
    inputPer1M: 2.5,
    outputPer1M: 10.0,
    cacheReadPer1M: 1.25,
    cacheWritePer1M: 2.5,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },

  // --- Google Gemini ---
  {
    id: 'gemini-2.5-pro',
    displayName: 'Gemini 2.5 Pro',
    provider: 'google',
    aliases: ['gemini-2.5-pro', 'gemini-2.0-pro', 'gemini-1.5-pro', 'gemini-3-pro', 'gemini-pro'],
    inputPer1M: 1.25,
    outputPer1M: 10.0,
    cacheReadPer1M: 0.3125,
    cacheWritePer1M: 1.25,
    defaultMaxContextTokens: 1_048_576,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'frontier',
  },
  {
    id: 'gemini-flash',
    displayName: 'Gemini Flash',
    provider: 'google',
    aliases: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-3-flash', 'gemini-flash', 'gemini'],
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    cacheReadPer1M: 0.075,
    cacheWritePer1M: 0.3,
    defaultMaxContextTokens: 1_048_576,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },

  // --- DeepSeek ---
  {
    id: 'deepseek-r1',
    displayName: 'DeepSeek R1',
    provider: 'deepseek',
    aliases: ['deepseek-r1', 'deepseek-reasoner'],
    inputPer1M: 0.55,
    outputPer1M: 2.19,
    cacheReadPer1M: 0.14,
    cacheWritePer1M: 0.55,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'reasoning',
  },
  {
    id: 'deepseek-v3',
    displayName: 'DeepSeek V3',
    provider: 'deepseek',
    aliases: ['deepseek-v3', 'deepseek-chat', 'deepseek-coder', 'deepseek'],
    inputPer1M: 0.27,
    outputPer1M: 1.1,
    cacheReadPer1M: 0.07,
    cacheWritePer1M: 0.27,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },

  // --- Qwen / Bailian ---
  {
    id: 'qwen-max',
    displayName: 'Qwen Max',
    provider: 'qwen',
    aliases: ['qwen3-max', 'qwen2.5-max', 'qwen-max'],
    inputPer1M: 1.6,
    outputPer1M: 6.4,
    cacheReadPer1M: 0.32,
    cacheWritePer1M: 1.6,
    defaultMaxContextTokens: 131_072,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'frontier',
  },
  {
    id: 'qwen-plus',
    displayName: 'Qwen Plus',
    provider: 'qwen',
    aliases: ['qwen-plus', 'qwen-turbo', 'qwen-flash'],
    inputPer1M: 0.4,
    outputPer1M: 1.2,
    cacheReadPer1M: 0.08,
    cacheWritePer1M: 0.4,
    defaultMaxContextTokens: 131_072,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },
  {
    id: 'qwen3',
    displayName: 'Qwen 3',
    provider: 'qwen',
    aliases: ['qwen3', 'qwen2.5', 'qwen2', 'qwen-coder', 'qwq', 'qwen'],
    inputPer1M: 0.6,
    outputPer1M: 2.4,
    cacheReadPer1M: 0.12,
    cacheWritePer1M: 0.6,
    defaultMaxContextTokens: 131_072,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },

  // --- Zhipu GLM ---
  {
    id: 'glm-5',
    displayName: 'GLM-5',
    provider: 'zhipu',
    aliases: ['glm-5', 'glm-zero', 'glm-z1'],
    inputPer1M: 1.0,
    outputPer1M: 4.0,
    cacheReadPer1M: 0.25,
    cacheWritePer1M: 1.0,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },
  {
    id: 'glm-4',
    displayName: 'GLM-4',
    provider: 'zhipu',
    aliases: ['glm-4', 'chatglm', 'glm'],
    inputPer1M: 0.5,
    outputPer1M: 2.0,
    cacheReadPer1M: 0.1,
    cacheWritePer1M: 0.5,
    defaultMaxContextTokens: 128_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'fast',
  },

  // --- MiniMax ---
  {
    id: 'minimax-m2.5',
    displayName: 'MiniMax M2.5',
    provider: 'minimax',
    aliases: ['minimax-m2.5', 'minimax-m2', 'minimax-m1', 'minimax-text', 'abab', 'minimax'],
    inputPer1M: 0.3,
    outputPer1M: 1.2,
    cacheReadPer1M: 0.03,
    cacheWritePer1M: 0.375,
    defaultMaxContextTokens: 1_000_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },

  // --- Moonshot Kimi ---
  {
    id: 'kimi-k2.5',
    displayName: 'Kimi K2.5',
    provider: 'moonshot',
    aliases: ['kimi-k2.5', 'kimi-k2', 'kimi-k1.5', 'moonshot-v1', 'moonshot', 'kimi'],
    inputPer1M: 0.6,
    outputPer1M: 2.5,
    cacheReadPer1M: 0.15,
    cacheWritePer1M: 0.6,
    defaultMaxContextTokens: 256_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'balanced',
  },

  // --- xAI Grok ---
  {
    id: 'grok',
    displayName: 'xAI Grok',
    provider: 'xai',
    aliases: ['grok-4', 'grok-3', 'grok-2', 'grok'],
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    cacheReadPer1M: 0.75,
    cacheWritePer1M: 3.0,
    defaultMaxContextTokens: 256_000,
    defaultAutoCompactionRatio: 0.92,
    isLocalZeroCost: false,
    tier: 'frontier',
  },
] as const;

export const FALLBACK_MODEL_PROFILE: ModelPricingProfile = {
  id: 'unknown',
  displayName: 'Unknown Model',
  provider: 'unknown',
  aliases: ['unknown', 'default'],
  inputPer1M: 1.5,
  outputPer1M: 6.0,
  cacheReadPer1M: 0.375,
  cacheWritePer1M: 1.5,
  defaultMaxContextTokens: 128_000,
  defaultAutoCompactionRatio: 0.92,
  isLocalZeroCost: false,
  tier: 'fallback',
};

const LOCAL_PROVIDER_PREFIXES = [
  'ollama',
  'lmstudio',
  'lm-studio',
  'vllm',
  'llamacpp',
  'llama.cpp',
  'mlx',
  'jan',
  'kobold',
  'localai',
  'local',
  'exo',
] as const;

function applyPricingOverride(
  base: ModelPricingProfile,
  override?: ModelPricingOverride,
): ModelPricingProfile {
  if (!override) return base;
  const isLocal = override.isLocalZeroCost ?? base.isLocalZeroCost;
  const inputPer1M = override.inputPer1M ?? (isLocal ? 0 : base.inputPer1M);
  const outputPer1M = override.outputPer1M ?? (isLocal ? 0 : base.outputPer1M);
  return {
    ...base,
    displayName: override.displayName ?? base.displayName,
    provider: override.provider ?? base.provider,
    inputPer1M,
    outputPer1M,
    cacheReadPer1M: override.cacheReadPer1M ?? (isLocal && override.inputPer1M === undefined ? 0 : base.cacheReadPer1M),
    cacheWritePer1M: override.cacheWritePer1M ?? (isLocal && override.inputPer1M === undefined ? 0 : base.cacheWritePer1M),
    defaultMaxContextTokens: override.defaultMaxContextTokens ?? base.defaultMaxContextTokens,
    defaultAutoCompactionRatio: override.defaultAutoCompactionRatio ?? base.defaultAutoCompactionRatio,
    isLocalZeroCost: isLocal,
    tier: override.tier ?? (isLocal ? 'local' : base.tier),
  };
}

function findMatchingOverride(
  candidates: string[],
  customOverrides?: CustomPricingMap,
): ModelPricingOverride | undefined {
  if (!customOverrides) return undefined;
  const loweredMap = new Map<string, ModelPricingOverride>();
  for (const [k, v] of Object.entries(customOverrides)) {
    loweredMap.set(k.trim().toLowerCase(), v);
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const hit = loweredMap.get(candidate.toLowerCase());
    if (hit) return hit;
  }
  return undefined;
}

function matchesAlias(slug: string, alias: string): boolean {
  if (slug === alias) return true;
  // Guard short OpenAI reasoning aliases ('o1', 'o3') against false substring hits like 'grok-3' or 'qwen-pro1'
  if (alias === 'o1' || alias === 'o3') {
    const regex = new RegExp(`(^|[/:_-])${alias}([/:._-]|$)`);
    return regex.test(slug);
  }
  if (alias === 'claude') {
    return slug.includes('claude');
  }
  return slug.includes(alias);
}

/**
 * Resolve fuzzy model & provider identifiers to a full pricing + context window profile.
 * Supports Anthropic, OpenAI, Google, DeepSeek, Qwen/Bailian, Zhipu, MiniMax, Moonshot,
 * xAI, Local $0 providers (Ollama, LM Studio, vLLM, Llama, local), and user rate overrides.
 */
export function resolveModelPricing(
  model?: string | null,
  modelProvider?: string | null,
  customOverrides?: CustomPricingMap,
): ModelPricingProfile {
  const rawModel = (model ?? '').trim();
  const rawProvider = (modelProvider ?? '').trim();
  const combinedRaw = rawProvider && rawModel && !rawModel.toLowerCase().startsWith(`${rawProvider.toLowerCase()}/`)
    ? `${rawProvider}/${rawModel}`
    : rawModel;

  const lowerCombined = combinedRaw.toLowerCase();
  const lowerProvider = rawProvider.toLowerCase();

  let extractedProvider = lowerProvider;
  let modelSlug = rawModel.toLowerCase();
  if (modelSlug.includes('/')) {
    const [prefix, ...rest] = modelSlug.split('/');
    if (!extractedProvider) {
      extractedProvider = prefix;
    }
    modelSlug = rest.join('/');
  }

  // 1. Detect Local Zero-Cost Providers (`ollama/*`, `lmstudio/*`, `vllm/*`, `llama`, `local`)
  const isLocalRuntime =
    LOCAL_PROVIDER_PREFIXES.some(
      (lp) =>
        extractedProvider === lp ||
        lowerCombined.startsWith(`${lp}/`) ||
        lowerCombined.startsWith(`${lp}:`) ||
        modelSlug === lp ||
        modelSlug.startsWith(`${lp}-`) ||
        modelSlug.startsWith(`${lp}_`),
    ) ||
    modelSlug === 'llama' ||
    modelSlug.startsWith('llama-') ||
    modelSlug.startsWith('llama3') ||
    modelSlug.startsWith('llama2') ||
    modelSlug.startsWith('codellama') ||
    extractedProvider === 'meta-llama';

  if (isLocalRuntime) {
    const runtimeLabel = extractedProvider
      ? extractedProvider.toUpperCase()
      : modelSlug.startsWith('llama')
        ? 'Local Llama'
        : 'Local';
    const cleanLeaf = modelSlug || extractedProvider || 'local';
    const localBase: ModelPricingProfile = {
      id: `local-${extractedProvider || (modelSlug.startsWith('llama') ? 'llama' : 'model')}`,
      displayName: cleanLeaf === runtimeLabel.toLowerCase()
        ? `${runtimeLabel} (Local)`
        : `${runtimeLabel} · ${rawModel.includes('/') ? rawModel.split('/').slice(1).join('/') : rawModel || 'Local'}`,
      provider: 'local',
      aliases: ['local', 'ollama', 'lmstudio', 'vllm', 'llama'],
      inputPer1M: 0,
      outputPer1M: 0,
      cacheReadPer1M: 0,
      cacheWritePer1M: 0,
      defaultMaxContextTokens: 128_000,
      defaultAutoCompactionRatio: 0.92,
      isLocalZeroCost: true,
      tier: 'local',
    };
    const override = findMatchingOverride(
      [combinedRaw, rawModel, modelSlug, localBase.id, extractedProvider, 'local'],
      customOverrides,
    );
    return applyPricingOverride(localBase, override);
  }

  // 2. Match against cloud registry (ordered specific -> general)
  for (const profile of MODEL_PRICING_REGISTRY) {
    if (
      profile.aliases.some(
        (alias) => matchesAlias(modelSlug, alias) || matchesAlias(lowerCombined, alias),
      )
    ) {
      const override = findMatchingOverride(
        [combinedRaw, rawModel, modelSlug, profile.id],
        customOverrides,
      );
      return applyPricingOverride(profile, override);
    }
  }

  // 3. Broad Claude fallback if an unknown Anthropic variant appears
  if (lowerCombined.includes('claude') || extractedProvider === 'anthropic') {
    const sonnet = MODEL_PRICING_REGISTRY.find((p) => p.id === 'claude-sonnet-4')!;
    const override = findMatchingOverride(
      [combinedRaw, rawModel, modelSlug, sonnet.id],
      customOverrides,
    );
    return applyPricingOverride(sonnet, override);
  }

  // 4. Custom-only model entry in user overrides
  const customOnly = findMatchingOverride([combinedRaw, rawModel, modelSlug], customOverrides);
  if (customOnly) {
    return applyPricingOverride(
      {
        ...FALLBACK_MODEL_PROFILE,
        id: modelSlug || 'custom-model',
        displayName: customOnly.displayName ?? (rawModel || 'Custom Model'),
      },
      customOnly,
    );
  }

  return rawModel && rawModel.toLowerCase() !== 'unknown'
    ? { ...FALLBACK_MODEL_PROFILE, displayName: rawModel }
    : FALLBACK_MODEL_PROFILE;
}

// ---------------------------------------------------------------------------
// Prompt Cache Economics Engine
// ---------------------------------------------------------------------------

/**
 * Compute prompt cache hit ratio, actual cost, uncached counterfactual cost,
 * and net cache savings ($ and %). Gracefully handles unreported gateway cache
 * telemetry by reporting `'unreported'` (default) or smartly estimating via `'heuristic'`.
 */
export function calculatePromptCacheEconomics(input: PromptCacheInput): PromptCacheEconomics {
  const resolvedModel = resolveModelPricing(input.model, input.modelProvider, input.customPricing);
  const rawInput = Math.max(0, input.inputTokens || 0);
  const outputTokens = Math.max(0, input.outputTokens || 0);

  const hasReportedCache =
    typeof input.cacheReadTokens === 'number' || typeof input.cacheWriteTokens === 'number';

  let cacheDataSource: CacheDataSource;
  let uncachedInputTokens: number;
  let cacheReadTokens: number;
  let cacheWriteTokens: number;

  if (hasReportedCache) {
    cacheDataSource = 'reported';
    cacheReadTokens = Math.max(0, input.cacheReadTokens ?? 0);
    cacheWriteTokens = Math.max(0, input.cacheWriteTokens ?? 0);
    uncachedInputTokens = input.inputIncludesCache
      ? Math.max(0, rawInput - cacheReadTokens - cacheWriteTokens)
      : rawInput;
  } else if (input.cacheEstimationMode === 'heuristic' && rawInput > 4_000) {
    cacheDataSource = 'estimated';
    // Multi-turn agent loops with high prompt-to-output ratio re-send system/tool/history prefixes.
    const promptAmplification = outputTokens > 0 ? rawInput / outputTokens : 6;
    const estHitRatio = Math.min(0.72, Math.max(0.25, (promptAmplification - 1.5) / 10));
    const estWriteRatio = Math.min(0.12, (1 - estHitRatio) * 0.25);
    cacheReadTokens = Math.round(rawInput * estHitRatio);
    cacheWriteTokens = Math.round(rawInput * estWriteRatio);
    uncachedInputTokens = Math.max(0, rawInput - cacheReadTokens - cacheWriteTokens);
  } else {
    cacheDataSource = 'unreported';
    uncachedInputTokens = rawInput;
    cacheReadTokens = 0;
    cacheWriteTokens = 0;
  }

  const totalPromptTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens;
  const totalTokens = totalPromptTokens + outputTokens;
  const cacheHitRatioPct =
    totalPromptTokens > 0 ? (cacheReadTokens / totalPromptTokens) * 100 : 0;

  const actualCostUsd =
    (uncachedInputTokens / 1_000_000) * resolvedModel.inputPer1M +
    (cacheReadTokens / 1_000_000) * resolvedModel.cacheReadPer1M +
    (cacheWriteTokens / 1_000_000) * resolvedModel.cacheWritePer1M +
    (outputTokens / 1_000_000) * resolvedModel.outputPer1M;

  const uncachedCounterfactualCostUsd =
    (totalPromptTokens / 1_000_000) * resolvedModel.inputPer1M +
    (outputTokens / 1_000_000) * resolvedModel.outputPer1M;

  const netCacheSavingsUsd = resolvedModel.isLocalZeroCost
    ? 0
    : uncachedCounterfactualCostUsd - actualCostUsd;

  const netCacheSavingsPct =
    uncachedCounterfactualCostUsd > 0
      ? (netCacheSavingsUsd / uncachedCounterfactualCostUsd) * 100
      : 0;

  // Advisory potential savings when cache is unreported and model offers discounted cache reads
  let potentialCacheSavingsUsd = 0;
  if (
    cacheDataSource === 'unreported' &&
    !resolvedModel.isLocalZeroCost &&
    rawInput > 8_000 &&
    resolvedModel.cacheReadPer1M < resolvedModel.inputPer1M
  ) {
    const conservativeCacheableTokens = rawInput * 0.55;
    const per1MSpread = resolvedModel.inputPer1M - resolvedModel.cacheReadPer1M;
    potentialCacheSavingsUsd = Math.max(0, (conservativeCacheableTokens / 1_000_000) * per1MSpread);
  }

  return {
    cacheDataSource,
    uncachedInputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalPromptTokens,
    outputTokens,
    totalTokens,
    cacheHitRatioPct,
    actualCostUsd,
    uncachedCounterfactualCostUsd,
    netCacheSavingsUsd,
    netCacheSavingsPct,
    potentialCacheSavingsUsd,
    resolvedModel,
  };
}

// ---------------------------------------------------------------------------
// Context Window Saturation & Compaction Forecast Engine
// ---------------------------------------------------------------------------

/**
 * Classify fill ratio into operational context health tiers:
 * - `healthy`: < 60%
 * - `elevated`: 60% – < 80%
 * - `compaction_imminent`: 80% – 92%
 * - `critical_overflow`: > 92%
 */
export function classifyContextHealthTier(fillRatio: number): ContextHealthTier {
  if (fillRatio > 0.92) return 'critical_overflow';
  if (fillRatio >= 0.8) return 'compaction_imminent';
  if (fillRatio >= 0.6) return 'elevated';
  return 'healthy';
}

function estimateTokenGrowthPerTurn(input: ContextHealthInput, usedContextTokens: number): number {
  if (typeof input.turnCount === 'number' && input.turnCount > 0 && usedContextTokens > 0) {
    return Math.max(250, Math.round(usedContextTokens / input.turnCount));
  }

  const history = input.tokenUsage ?? [];
  if (history.length >= 2) {
    const recent = history.slice(-6);
    const positiveTotals = recent.map((pt) => pt.total).filter((v) => v > 0);
    if (positiveTotals.length > 0) {
      const avgSnapshotTokens =
        positiveTotals.reduce((acc, v) => acc + v, 0) / positiveTotals.length;
      return Math.max(250, Math.round(avgSnapshotTokens));
    }
  }

  if (typeof input.totalTasks === 'number' && input.totalTasks > 0 && usedContextTokens > 0) {
    const inferredTurns = Math.max(1, input.totalTasks * 2);
    return Math.max(500, Math.round(usedContextTokens / inferredTurns));
  }

  if (usedContextTokens > 0) {
    return Math.max(1_000, Math.round(usedContextTokens * 0.08));
  }

  return 0;
}

/**
 * Evaluate per-agent context window saturation, system vs conversation split,
 * token growth per turn, and turns remaining before auto-compaction.
 */
export function evaluateContextHealth(input: ContextHealthInput): ContextHealth {
  const resolvedModel = resolveModelPricing(input.model, input.modelProvider, input.customPricing);

  const maxContextTokens =
    typeof input.maxContextTokens === 'number' && input.maxContextTokens > 0
      ? input.maxContextTokens
      : resolvedModel.defaultMaxContextTokens;

  const contextTokens =
    typeof input.contextTokens === 'number' && input.contextTokens >= 0
      ? input.contextTokens
      : Math.min(maxContextTokens, Math.max(0, input.totalTokens ?? 0));

  const fillRatio = maxContextTokens > 0 ? contextTokens / maxContextTokens : 0;
  const fillPct = fillRatio * 100;
  const status = classifyContextHealthTier(fillRatio);

  const recommendation: CompactionRecommendation =
    status === 'critical_overflow'
      ? 'compact_or_reset_now'
      : status === 'compaction_imminent'
        ? 'compact_soon'
        : status === 'elevated'
          ? 'monitor'
          : 'none';

  const compactRecommended =
    status === 'compaction_imminent' || status === 'critical_overflow';

  const estimatedSystemTokens =
    typeof input.systemTokens === 'number' && input.systemTokens >= 0
      ? Math.min(contextTokens, input.systemTokens)
      : contextTokens === 0
        ? 0
        : Math.min(
            contextTokens,
            Math.max(1_200, Math.round(Math.min(maxContextTokens * 0.04, 8_000))),
          );

  const estimatedHistoryTokens = Math.max(0, contextTokens - estimatedSystemTokens);
  const remainingHeadroomTokens = Math.max(0, maxContextTokens - contextTokens);

  const autoCompactionRatio =
    typeof input.autoCompactionRatio === 'number' &&
    input.autoCompactionRatio > 0 &&
    input.autoCompactionRatio <= 1
      ? input.autoCompactionRatio
      : resolvedModel.defaultAutoCompactionRatio;

  const compactionTriggerTokens = Math.round(maxContextTokens * autoCompactionRatio);
  const tokensUntilCompaction = Math.max(0, compactionTriggerTokens - contextTokens);
  const tokenGrowthPerTurn = estimateTokenGrowthPerTurn(input, contextTokens);

  let estimatedTurnsRemaining: number | null;
  if (contextTokens >= compactionTriggerTokens) {
    estimatedTurnsRemaining = 0;
  } else if (tokenGrowthPerTurn > 0) {
    estimatedTurnsRemaining = Math.max(0, Math.floor(tokensUntilCompaction / tokenGrowthPerTurn));
  } else {
    estimatedTurnsRemaining = null;
  }

  return {
    agentId: input.agentId,
    agentName: input.agentName,
    agentEmoji: input.agentEmoji || '🤖',
    isSubagent: Boolean(input.isSubagent),
    model: input.model || resolvedModel.id,
    resolvedModel,
    contextTokens,
    maxContextTokens,
    estimatedSystemTokens,
    estimatedHistoryTokens,
    remainingHeadroomTokens,
    fillRatio,
    fillPct,
    status,
    recommendation,
    compactRecommended,
    autoCompactionRatio,
    compactionTriggerTokens,
    tokensUntilCompaction,
    tokenGrowthPerTurn,
    estimatedTurnsRemaining,
  };
}

// ---------------------------------------------------------------------------
// Hierarchical Subtree Cost & Token Attribution Engine
// ---------------------------------------------------------------------------

function isActiveBehaviorString(behavior?: string): boolean {
  if (!behavior) return false;
  return [
    'working',
    'thinking',
    'researching',
    'meeting',
    'deploying',
    'debugging',
    'receiving_task',
    'reporting',
  ].includes(behavior);
}

/**
 * Roll up every subagent's tokens and spend into its parent and root Coordinator,
 * supporting arbitrary multi-level delegation trees and cycle-safe graph resolution.
 */
export function buildSubtreeCostAttribution(
  agents: AgentTelemetryInput[],
  options?: Pick<FleetUsageOptions, 'customPricing' | 'cacheEstimationMode'>,
): SubtreeAttributionResult {
  const byId = new Map<string, AgentTelemetryInput>();
  const bySessionKey = new Map<string, AgentTelemetryInput>();
  const reverseParentByChild = new Map<string, string>();

  for (const agent of agents) {
    byId.set(agent.id, agent);
    if (agent.sessionKey) {
      bySessionKey.set(agent.sessionKey, agent);
    }
  }

  for (const agent of agents) {
    for (const childId of agent.subagentIds ?? []) {
      if (childId !== agent.id && byId.has(childId) && !reverseParentByChild.has(childId)) {
        reverseParentByChild.set(childId, agent.id);
      }
    }
  }

  // Resolve direct parent ID for each agent without creating cycles
  const resolvedParentMap = new Map<string, string | null>();
  for (const agent of agents) {
    let candidateParentId: string | null = null;
    if (agent.parentId && agent.parentId !== agent.id && byId.has(agent.parentId)) {
      candidateParentId = agent.parentId;
    } else if (agent.parentSessionKey && bySessionKey.has(agent.parentSessionKey)) {
      const parentByKey = bySessionKey.get(agent.parentSessionKey)!;
      if (parentByKey.id !== agent.id) {
        candidateParentId = parentByKey.id;
      }
    } else if (reverseParentByChild.has(agent.id)) {
      candidateParentId = reverseParentByChild.get(agent.id)!;
    } else if (
      agent.isSubagent &&
      agent.rootId &&
      agent.rootId !== agent.id &&
      byId.has(agent.rootId)
    ) {
      candidateParentId = agent.rootId;
    }
    resolvedParentMap.set(agent.id, candidateParentId);
  }

  // Break any accidental cycles in parent pointers
  for (const agent of agents) {
    const visited = new Set<string>([agent.id]);
    let cursor = resolvedParentMap.get(agent.id) ?? null;
    let prev = agent.id;
    while (cursor) {
      if (visited.has(cursor)) {
        resolvedParentMap.set(prev, null);
        break;
      }
      visited.add(cursor);
      prev = cursor;
      cursor = resolvedParentMap.get(cursor) ?? null;
    }
  }

  const childrenMap = new Map<string, string[]>();
  for (const agent of agents) {
    childrenMap.set(agent.id, []);
  }
  const rootIds: string[] = [];
  for (const agent of agents) {
    const parentId = resolvedParentMap.get(agent.id) ?? null;
    if (parentId && childrenMap.has(parentId)) {
      childrenMap.get(parentId)!.push(agent.id);
    } else {
      rootIds.push(agent.id);
    }
  }

  // Precompute self economics per agent
  const selfNodeCache = new Map<string, PromptCacheEconomics>();
  let fleetTotalTokens = 0;
  let fleetTotalCostUsd = 0;

  for (const agent of agents) {
    const rawIn = Math.max(0, agent.inputTokens ?? 0);
    const rawOut = Math.max(0, agent.outputTokens ?? 0);
    const rawTotal = Math.max(0, agent.totalTokens ?? rawIn + rawOut);
    // If gateway only reported `totalTokens` without input/output split, attribute 75% input / 25% output
    const effectiveInput =
      rawIn === 0 && rawOut === 0 && rawTotal > 0 ? Math.round(rawTotal * 0.75) : rawIn;
    const effectiveOutput =
      rawIn === 0 && rawOut === 0 && rawTotal > 0 ? rawTotal - effectiveInput : rawOut;

    const econ = calculatePromptCacheEconomics({
      inputTokens: effectiveInput,
      outputTokens: effectiveOutput,
      cacheReadTokens: agent.cacheReadTokens,
      cacheWriteTokens: agent.cacheWriteTokens,
      inputIncludesCache: agent.inputIncludesCache,
      model: agent.model,
      modelProvider: agent.modelProvider,
      customPricing: options?.customPricing,
      cacheEstimationMode: options?.cacheEstimationMode,
    });
    selfNodeCache.set(agent.id, econ);
    fleetTotalTokens += Math.max(rawTotal, econ.totalTokens);
    fleetTotalCostUsd += econ.actualCostUsd;
  }

  const nodesById: Record<string, SubtreeCostNode> = {};
  const flatNodes: SubtreeCostNode[] = [];

  const buildNode = (agentId: string, rootId: string, depth: number): SubtreeCostNode => {
    const agent = byId.get(agentId)!;
    const econ = selfNodeCache.get(agentId)!;
    const rawTotal = Math.max(0, agent.totalTokens ?? 0);
    const selfTokens = Math.max(rawTotal, econ.totalTokens);

    const childIds = childrenMap.get(agentId) ?? [];
    const childNodes = childIds.map((cid) => buildNode(cid, rootId, depth + 1));

    let delegatedInputTokens = 0;
    let delegatedOutputTokens = 0;
    let delegatedSubagentTokens = 0;
    let delegatedCostUsd = 0;
    let descendantCount = 0;
    let activeDescendantCount = 0;

    for (const child of childNodes) {
      delegatedInputTokens += child.subtreeInputTokens;
      delegatedOutputTokens += child.subtreeOutputTokens;
      delegatedSubagentTokens += child.subtreeTotalTokens;
      delegatedCostUsd += child.subtreeTotalCostUsd;
      descendantCount += 1 + child.descendantCount;
      activeDescendantCount +=
        (isActiveBehaviorString(child.behavior) ? 1 : 0) + child.activeDescendantCount;
    }

    const subtreeInputTokens = econ.totalPromptTokens + delegatedInputTokens;
    const subtreeOutputTokens = econ.outputTokens + delegatedOutputTokens;
    const subtreeTotalTokens = selfTokens + delegatedSubagentTokens;
    const subtreeTotalCostUsd = econ.actualCostUsd + delegatedCostUsd;

    const node: SubtreeCostNode = {
      agentId: agent.id,
      agentName: agent.name || agent.id,
      agentEmoji: agent.emoji || (depth > 0 || agent.isSubagent ? '🔹' : '⚡'),
      model: agent.model || econ.resolvedModel.id,
      resolvedModel: econ.resolvedModel,
      isSubagent: Boolean(agent.isSubagent || depth > 0),
      parentId: resolvedParentMap.get(agentId) ?? null,
      rootId,
      depth,
      behavior: agent.behavior || 'idle',
      cacheDataSource: econ.cacheDataSource,
      cacheHitRatioPct: econ.cacheHitRatioPct,
      netCacheSavingsUsd: econ.netCacheSavingsUsd,
      selfInputTokens: econ.totalPromptTokens,
      selfOutputTokens: econ.outputTokens,
      selfCacheReadTokens: econ.cacheReadTokens,
      selfCacheWriteTokens: econ.cacheWriteTokens,
      selfTokens,
      selfCostUsd: econ.actualCostUsd,
      delegatedInputTokens,
      delegatedOutputTokens,
      delegatedSubagentTokens,
      delegatedCostUsd,
      descendantCount,
      activeDescendantCount,
      subtreeInputTokens,
      subtreeOutputTokens,
      subtreeTotalTokens,
      subtreeTotalCostUsd,
      costSharePct: fleetTotalCostUsd > 0 ? (subtreeTotalCostUsd / fleetTotalCostUsd) * 100 : 0,
      selfCostSharePct: fleetTotalCostUsd > 0 ? (econ.actualCostUsd / fleetTotalCostUsd) * 100 : 0,
      tokenSharePct: fleetTotalTokens > 0 ? (subtreeTotalTokens / fleetTotalTokens) * 100 : 0,
      children: childNodes.sort((a, b) => b.subtreeTotalCostUsd - a.subtreeTotalCostUsd || b.subtreeTotalTokens - a.subtreeTotalTokens),
    };

    nodesById[node.agentId] = node;
    flatNodes.push(node);
    return node;
  };

  const roots = rootIds
    .map((rid) => buildNode(rid, rid, 0))
    .sort((a, b) => b.subtreeTotalCostUsd - a.subtreeTotalCostUsd || b.subtreeTotalTokens - a.subtreeTotalTokens);

  let delegatedSubagentTokens = 0;
  let delegatedSubagentCostUsd = 0;
  for (const node of flatNodes) {
    if (node.isSubagent) {
      delegatedSubagentTokens += node.selfTokens;
      delegatedSubagentCostUsd += node.selfCostUsd;
    }
  }

  return {
    roots,
    flatNodes,
    nodesById,
    fleetTotalTokens,
    fleetTotalCostUsd,
    delegatedSubagentTokens,
    delegatedSubagentCostUsd,
    delegatedCostSharePct:
      fleetTotalCostUsd > 0 ? (delegatedSubagentCostUsd / fleetTotalCostUsd) * 100 : 0,
  };
}

// ---------------------------------------------------------------------------
// Adapter: Convert Dashboard `AgentConfig[]` + `AgentDashboardState` -> Telemetry
// ---------------------------------------------------------------------------

/**
 * Convert standard `AgentConfig` and `AgentDashboardState` records into normalized
 * `AgentTelemetryInput[]`. Handles OpenClaw's mirrored `contextTokens === maxContextTokens`
 * session window field cleanly so fresh sessions don't falsely report 100% context saturation.
 */
export function buildAgentTelemetryFromDashboard(
  agents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState>,
): AgentTelemetryInput[] {
  return agents.map((agent) => {
    const state = agentStates[agent.id];
    const resolved = resolveModelPricing(agent.model, agent.modelProvider);

    let contextTokens: number | null = state?.contextTokens ?? null;
    let maxContextTokens: number | null = state?.maxContextTokens ?? null;
    const totalTokens = state?.totalTokens ?? 0;

    // OpenClaw's GatewaySessionRow puts the configured window size in `contextTokens`,
    // and `useAgents.ts` sets both `contextTokens` and `maxContextTokens` to that window value.
    // Detect that exact mirror when `totalTokens < contextTokens` so active context uses actual tokens.
    if (
      typeof contextTokens === 'number' &&
      typeof maxContextTokens === 'number' &&
      contextTokens === maxContextTokens &&
      contextTokens >= 32_000 &&
      totalTokens < contextTokens
    ) {
      contextTokens = totalTokens;
    } else if (contextTokens === null || contextTokens === 0) {
      contextTokens = Math.min(
        maxContextTokens && maxContextTokens > 0 ? maxContextTokens : resolved.defaultMaxContextTokens,
        totalTokens,
      );
    }

    if (!maxContextTokens || maxContextTokens <= 0) {
      maxContextTokens = resolved.defaultMaxContextTokens;
    }

    const completedFromHistory =
      state?.taskHistory?.filter((t) => t.status === 'completed').length ?? 0;
    const failedFromHistory =
      state?.taskHistory?.filter((t) => t.status === 'failed').length ?? 0;

    // Allow optional extended cache fields if passed at runtime on state objects
    const extState = state as
      | (AgentDashboardState & {
          cacheReadTokens?: number;
          cacheWriteTokens?: number;
          turnCount?: number;
        })
      | undefined;

    return {
      id: agent.id,
      name: agent.displayName || agent.name || agent.id,
      emoji: agent.emoji,
      model: agent.model,
      modelProvider: agent.modelProvider,
      sessionKey: agent.sessionKey,
      isSubagent: agent.isSubagent,
      parentId: agent.parentId,
      parentSessionKey: agent.parentSessionKey,
      rootId: agent.rootId,
      depth: agent.depth,
      subagentIds: agent.subagentIds,
      behavior: state?.behavior ?? 'idle',
      inputTokens: state?.inputTokens,
      outputTokens: state?.outputTokens,
      totalTokens,
      cacheReadTokens: extState?.cacheReadTokens,
      cacheWriteTokens: extState?.cacheWriteTokens,
      contextTokens,
      maxContextTokens,
      turnCount: extState?.turnCount,
      totalTasks: state?.totalTasks ?? 0,
      completedTasks: completedFromHistory,
      failedTasks: failedFromHistory,
      uptimeMs: state?.uptime ?? 0,
      tokenUsage: state?.tokenUsage ?? [],
      taskHistory: state?.taskHistory ?? [],
    };
  });
}

// ---------------------------------------------------------------------------
// Burn Rate, Velocity, Waste Diagnostics & Fleet Summary
// ---------------------------------------------------------------------------

function computeFleetBurnRate(
  agents: AgentTelemetryInput[],
  subtree: SubtreeAttributionResult,
  contextHealth: ContextHealth[],
  options?: FleetUsageOptions,
): BurnRateDiagnostics {
  const now = options?.now ?? Date.now();
  const rollingWindowMinutes = Math.max(1, options?.rollingWindowMinutes ?? 15);
  const windowMs = rollingWindowMinutes * 60_000;
  const softBudgetUsd = Math.max(0.01, options?.softBudgetUsd ?? 10.0);

  let windowTokens = 0;
  let windowCostUsd = 0;
  let effectiveDurationMinutes = rollingWindowMinutes;
  let foundRecentWindowData = false;

  // Check rolling window across agent tokenUsage snapshots
  for (const agent of agents) {
    const profile = resolveModelPricing(agent.model, agent.modelProvider, options?.customPricing);
    const history = (agent.tokenUsage ?? []).slice().sort((a, b) => a.timestamp - b.timestamp);
    const inWindow = history.filter((pt) => pt.timestamp >= now - windowMs && pt.timestamp <= now + 60_000);

    if (inWindow.length > 0) {
      // Check if snapshots are coarse hourly buckets (e.g. demo mode 1h intervals)
      if (inWindow.length === 1 && history.length >= 2) {
        const prev = history[history.length - 2];
        const last = history[history.length - 1];
        const gapMin = Math.max(1, (last.timestamp - prev.timestamp) / 60_000);
        if (gapMin > rollingWindowMinutes) {
          effectiveDurationMinutes = Math.max(effectiveDurationMinutes, gapMin);
        }
      }
      foundRecentWindowData = true;
      for (const pt of inWindow) {
        const ptTokens = Math.max(0, pt.total || pt.input + pt.output);
        windowTokens += ptTokens;
        windowCostUsd +=
          (Math.max(0, pt.input) / 1_000_000) * profile.inputPer1M +
          (Math.max(0, pt.output) / 1_000_000) * profile.outputPer1M;
      }
    }
  }

  let tokensPerMinute = 0;
  let usdPerHour = 0;

  if (foundRecentWindowData && windowTokens > 0) {
    tokensPerMinute = windowTokens / effectiveDurationMinutes;
    usdPerHour = (windowCostUsd / effectiveDurationMinutes) * 60;
  } else if (subtree.fleetTotalTokens > 0) {
    // Fallback to active session uptime velocity when time-series array isn't populated yet
    const maxUptimeMs = Math.max(
      ...agents.map((a) => a.uptimeMs ?? 0),
      rollingWindowMinutes * 60_000,
    );
    const activeMinutes = Math.max(1, maxUptimeMs / 60_000);
    tokensPerMinute = subtree.fleetTotalTokens / activeMinutes;
    usdPerHour = (subtree.fleetTotalCostUsd / activeMinutes) * 60;
  }

  const totalInput = subtree.roots.reduce((acc, r) => acc + r.subtreeInputTokens, 0);
  const totalOutput = subtree.roots.reduce((acc, r) => acc + r.subtreeOutputTokens, 0);
  const outputToInputRatio = totalInput > 0 ? totalOutput / totalInput : 0;

  let completedTasks = agents.reduce((acc, a) => acc + (a.completedTasks ?? 0), 0);
  let failedTasks = agents.reduce((acc, a) => acc + (a.failedTasks ?? 0), 0);

  if (options?.activityFeed?.length) {
    const feedCompleted = options.activityFeed.filter((e) => e.type === 'task_complete').length;
    const feedFailed = options.activityFeed.filter((e) => e.type === 'task_fail').length;
    completedTasks = Math.max(completedTasks, feedCompleted);
    failedTasks = Math.max(failedTasks, feedFailed);
  }

  const tokensPerCompletedTask =
    completedTasks > 0 ? Math.round(subtree.fleetTotalTokens / completedTasks) : null;
  const costPerCompletedTaskUsd =
    completedTasks > 0 ? subtree.fleetTotalCostUsd / completedTasks : null;

  // Detect actionable FinOps waste signals
  const wasteDiagnostics: WasteDiagnostic[] = [];

  for (const node of subtree.flatNodes) {
    if (node.isSubagent && node.resolvedModel.tier === 'frontier' && node.selfCostUsd > 0.05) {
      wasteDiagnostics.push({
        id: `waste-frontier-sub-${node.agentId}`,
        severity: 'warning',
        code: 'frontier_subagent_fanout',
        title: `Frontier model on subagent ${node.agentName}`,
        detail: `Routing delegated worker tasks to a balanced/fast tier can cut subagent spend by ~75%.`,
        agentId: node.agentId,
        estimatedSavingsUsd: node.selfCostUsd * 0.75,
      });
    }
    if (
      node.selfInputTokens > 50_000 &&
      node.selfOutputTokens > 0 &&
      node.selfOutputTokens / node.selfInputTokens < 0.03 &&
      node.cacheHitRatioPct < 20 &&
      !node.resolvedModel.isLocalZeroCost
    ) {
      wasteDiagnostics.push({
        id: `waste-amp-${node.agentId}`,
        severity: 'info',
        code: 'high_prompt_amplification',
        title: `High prompt re-transmission on ${node.agentName}`,
        detail: `Prompt-to-output ratio is >33:1 with low cache hit (${node.cacheHitRatioPct.toFixed(0)}%). Enable prefix caching or compact context.`,
        agentId: node.agentId,
      });
    }
  }

  for (const ch of contextHealth) {
    if (ch.compactRecommended) {
      wasteDiagnostics.push({
        id: `waste-ctx-${ch.agentId}`,
        severity: ch.status === 'critical_overflow' ? 'critical' : 'warning',
        code: 'context_compaction_risk',
        title: `${ch.agentName} at ${ch.fillPct.toFixed(0)}% context capacity`,
        detail:
          ch.status === 'critical_overflow'
            ? 'Context window is critically saturated (>92%). Compact or reset immediately to avoid truncation/overflow.'
            : `Auto-compaction imminent (~${ch.estimatedTurnsRemaining ?? 0} turns remaining).`,
        agentId: ch.agentId,
      });
    }
  }

  if (failedTasks > 0 && failedTasks >= completedTasks && subtree.fleetTotalTokens > 10_000) {
    wasteDiagnostics.push({
      id: 'waste-failed-tasks',
      severity: 'warning',
      code: 'failed_task_burn',
      title: 'Elevated failed-task token burn',
      detail: `${failedTasks} failed vs ${completedTasks} completed tasks consuming fleet tokens.`,
    });
  }

  // Fleet Efficiency Score (0..100)
  let efficiencyScore = 82;
  const avgCacheHit =
    subtree.flatNodes.length > 0
      ? subtree.flatNodes.reduce((s, n) => s + n.cacheHitRatioPct, 0) / subtree.flatNodes.length
      : 0;
  if (avgCacheHit >= 40) efficiencyScore += 10;
  if (subtree.flatNodes.some((n) => n.resolvedModel.isLocalZeroCost && n.selfTokens > 0)) {
    efficiencyScore += 6;
  }
  const criticalCtxCount = contextHealth.filter((c) => c.status === 'critical_overflow').length;
  const imminentCtxCount = contextHealth.filter((c) => c.status === 'compaction_imminent').length;
  efficiencyScore -= criticalCtxCount * 15 + imminentCtxCount * 7;
  if (failedTasks + completedTasks > 0) {
    const failRatio = failedTasks / (failedTasks + completedTasks);
    efficiencyScore -= Math.round(failRatio * 25);
  }
  efficiencyScore = Math.max(0, Math.min(100, Math.round(efficiencyScore)));

  // Soft Budget Status
  const currentSpendUsd = subtree.fleetTotalCostUsd;
  const projectedDailySpendUsd = Math.max(currentSpendUsd, usdPerHour * 24);
  const utilizationPct = (currentSpendUsd / softBudgetUsd) * 100;
  const remainingBudgetUsd = Math.max(0, softBudgetUsd - currentSpendUsd);
  const hoursUntilBudgetExhausted =
    currentSpendUsd >= softBudgetUsd
      ? 0
      : usdPerHour > 0
        ? remainingBudgetUsd / usdPerHour
        : null;

  const alertLevel: BudgetStatus['alertLevel'] =
    utilizationPct >= 100 ? 'exceeded' : utilizationPct >= 75 ? 'approaching' : 'ok';

  return {
    rollingWindowMinutes,
    tokensPerMinute,
    tokensPerSecond: tokensPerMinute / 60,
    usdPerHour,
    projectedDailyUsd: projectedDailySpendUsd,
    outputToInputRatio,
    completedTasks,
    failedTasks,
    tokensPerCompletedTask,
    costPerCompletedTaskUsd,
    efficiencyScore,
    budget: {
      softBudgetUsd,
      currentSpendUsd,
      projectedDailySpendUsd,
      utilizationPct,
      remainingBudgetUsd,
      hoursUntilBudgetExhausted,
      alertLevel,
    },
    wasteDiagnostics,
  };
}

function buildModelMix(
  subtree: SubtreeAttributionResult,
): ModelMixEntry[] {
  const groups = new Map<string, ModelMixEntry>();
  for (const node of subtree.flatNodes) {
    const p = node.resolvedModel;
    const existing = groups.get(p.id) ?? {
      modelId: p.id,
      displayName: p.displayName,
      provider: p.provider,
      isLocalZeroCost: p.isLocalZeroCost,
      agentCount: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      tokenSharePct: 0,
      costSharePct: 0,
    };
    existing.agentCount += 1;
    existing.inputTokens += node.selfInputTokens;
    existing.outputTokens += node.selfOutputTokens;
    existing.cacheReadTokens += node.selfCacheReadTokens;
    existing.totalTokens += node.selfTokens;
    existing.costUsd += node.selfCostUsd;
    groups.set(p.id, existing);
  }

  return Array.from(groups.values())
    .map((entry) => ({
      ...entry,
      tokenSharePct:
        subtree.fleetTotalTokens > 0 ? (entry.totalTokens / subtree.fleetTotalTokens) * 100 : 0,
      costSharePct:
        subtree.fleetTotalCostUsd > 0 ? (entry.costUsd / subtree.fleetTotalCostUsd) * 100 : 0,
    }))
    .sort((a, b) => b.costUsd - a.costUsd || b.totalTokens - a.totalTokens);
}

function buildTimeSeries(
  agents: AgentTelemetryInput[],
  subtree: SubtreeAttributionResult,
  options?: FleetUsageOptions,
): UsageTimeSeriesPoint[] {
  const bucketMap = new Map<
    number,
    { inputTokens: number; outputTokens: number; totalTokens: number; estimatedCostUsd: number }
  >();

  // Bucket into 5-minute intervals (or hourly if span > 6h)
  let minTs = Infinity;
  let maxTs = -Infinity;
  for (const agent of agents) {
    for (const pt of agent.tokenUsage ?? []) {
      if (pt.timestamp < minTs) minTs = pt.timestamp;
      if (pt.timestamp > maxTs) maxTs = pt.timestamp;
    }
  }

  const bucketMs = maxTs - minTs > 6 * 3_600_000 ? 3_600_000 : 300_000;

  for (const agent of agents) {
    const profile = resolveModelPricing(agent.model, agent.modelProvider, options?.customPricing);
    for (const pt of agent.tokenUsage ?? []) {
      const bucketTs = Math.floor(pt.timestamp / bucketMs) * bucketMs;
      const cur = bucketMap.get(bucketTs) ?? {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
      };
      const inp = Math.max(0, pt.input);
      const out = Math.max(0, pt.output);
      const tot = Math.max(0, pt.total || inp + out);
      cur.inputTokens += inp;
      cur.outputTokens += out;
      cur.totalTokens += tot;
      cur.estimatedCostUsd +=
        (inp / 1_000_000) * profile.inputPer1M + (out / 1_000_000) * profile.outputPer1M;
      bucketMap.set(bucketTs, cur);
    }
  }

  if (bucketMap.size === 0 && subtree.fleetTotalTokens > 0) {
    const now = options?.now ?? Date.now();
    const totalIn = subtree.roots.reduce((s, r) => s + r.subtreeInputTokens, 0);
    const totalOut = subtree.roots.reduce((s, r) => s + r.subtreeOutputTokens, 0);
    const d = new Date(now);
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return [
      {
        timestamp: now,
        label,
        inputTokens: totalIn,
        outputTokens: totalOut,
        totalTokens: subtree.fleetTotalTokens,
        estimatedCostUsd: subtree.fleetTotalCostUsd,
        cumulativeCostUsd: subtree.fleetTotalCostUsd,
      },
    ];
  }

  const sortedTimestamps = Array.from(bucketMap.keys()).sort((a, b) => a - b);
  let cumulativeCostUsd = 0;

  return sortedTimestamps.map((ts) => {
    const b = bucketMap.get(ts)!;
    cumulativeCostUsd += b.estimatedCostUsd;
    const d = new Date(ts);
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return {
      timestamp: ts,
      label,
      inputTokens: b.inputTokens,
      outputTokens: b.outputTokens,
      totalTokens: b.totalTokens,
      estimatedCostUsd: b.estimatedCostUsd,
      cumulativeCostUsd,
    };
  });
}

/**
 * Full fleet telemetry orchestrator: computes prompt cache economics, hierarchical
 * subtree cost attribution, per-agent context window saturation, burn rate, model mix,
 * and aligned time-series points from `AgentTelemetryInput[]`.
 */
export function summarizeFleetUsage(
  agents: AgentTelemetryInput[],
  options?: FleetUsageOptions,
): FleetUsageSummary {
  const generatedAt = options?.now ?? Date.now();

  const subtree = buildSubtreeCostAttribution(agents, {
    customPricing: options?.customPricing,
    cacheEstimationMode: options?.cacheEstimationMode,
  });

  const contextHealth = agents
    .map((agent) =>
      evaluateContextHealth({
        agentId: agent.id,
        agentName: agent.name || agent.id,
        agentEmoji: agent.emoji,
        isSubagent: agent.isSubagent,
        model: agent.model,
        modelProvider: agent.modelProvider,
        contextTokens: agent.contextTokens,
        maxContextTokens: agent.maxContextTokens,
        systemTokens: agent.systemTokens,
        totalTokens: agent.totalTokens,
        turnCount: agent.turnCount,
        totalTasks: agent.totalTasks,
        tokenUsage: agent.tokenUsage,
        autoCompactionRatio: options?.autoCompactionRatio,
        customPricing: options?.customPricing,
      }),
    )
    .sort((a, b) => b.fillRatio - a.fillRatio);

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalActualCostUsd = 0;
  let totalUncachedCostUsd = 0;
  let potentialCacheSavingsUsd = 0;
  let hasReported = false;
  let hasEstimated = false;

  for (const agent of agents) {
    const rawIn = Math.max(0, agent.inputTokens ?? 0);
    const rawOut = Math.max(0, agent.outputTokens ?? 0);
    const rawTotal = Math.max(0, agent.totalTokens ?? rawIn + rawOut);
    const effectiveInput =
      rawIn === 0 && rawOut === 0 && rawTotal > 0 ? Math.round(rawTotal * 0.75) : rawIn;
    const effectiveOutput =
      rawIn === 0 && rawOut === 0 && rawTotal > 0 ? rawTotal - effectiveInput : rawOut;

    const econ = calculatePromptCacheEconomics({
      inputTokens: effectiveInput,
      outputTokens: effectiveOutput,
      cacheReadTokens: agent.cacheReadTokens,
      cacheWriteTokens: agent.cacheWriteTokens,
      inputIncludesCache: agent.inputIncludesCache,
      model: agent.model,
      modelProvider: agent.modelProvider,
      customPricing: options?.customPricing,
      cacheEstimationMode: options?.cacheEstimationMode,
    });

    totalInputTokens += econ.totalPromptTokens;
    totalOutputTokens += econ.outputTokens;
    totalCacheReadTokens += econ.cacheReadTokens;
    totalCacheWriteTokens += econ.cacheWriteTokens;
    totalActualCostUsd += econ.actualCostUsd;
    totalUncachedCostUsd += econ.uncachedCounterfactualCostUsd;
    potentialCacheSavingsUsd += econ.potentialCacheSavingsUsd;

    if (econ.cacheDataSource === 'reported') hasReported = true;
    if (econ.cacheDataSource === 'estimated') hasEstimated = true;
  }

  const totalNetCacheSavingsUsd = totalUncachedCostUsd - totalActualCostUsd;
  const fleetCacheHitRatioPct =
    totalInputTokens > 0 ? (totalCacheReadTokens / totalInputTokens) * 100 : 0;
  const fleetCacheSavingsPct =
    totalUncachedCostUsd > 0 ? (totalNetCacheSavingsUsd / totalUncachedCostUsd) * 100 : 0;

  const cacheDataSource: CacheDataSource = hasReported
    ? 'reported'
    : hasEstimated
      ? 'estimated'
      : 'unreported';

  const burnRate = computeFleetBurnRate(agents, subtree, contextHealth, options);
  const modelMix = buildModelMix(subtree);
  const timeSeries = buildTimeSeries(agents, subtree, options);

  const subagentCount = subtree.flatNodes.filter((n) => n.isSubagent).length;
  const coordinatorCount = subtree.flatNodes.length - subagentCount;
  const localAgentCount = subtree.flatNodes.filter((n) => n.resolvedModel.isLocalZeroCost).length;

  return {
    generatedAt,
    agentCount: agents.length,
    coordinatorCount,
    subagentCount,
    localAgentCount,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    totalCacheWriteTokens,
    totalTokens: subtree.fleetTotalTokens,
    totalActualCostUsd,
    totalUncachedCostUsd,
    totalNetCacheSavingsUsd,
    fleetCacheHitRatioPct,
    fleetCacheSavingsPct,
    potentialCacheSavingsUsd,
    cacheDataSource,
    burnRate,
    subtree,
    contextHealth,
    modelMix,
    timeSeries,
  };
}

/**
 * Convenience entrypoint directly accepting `AgentConfig[]` and `Record<string, AgentDashboardState>`.
 */
export function analyzeDashboardUsage(
  agents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState>,
  options?: FleetUsageOptions,
): FleetUsageSummary {
  const telemetry = buildAgentTelemetryFromDashboard(agents, agentStates);
  return summarizeFleetUsage(telemetry, options);
}

// ---------------------------------------------------------------------------
// Formatting & Exportable Telemetry Report Generators (CSV & JSON)
// ---------------------------------------------------------------------------

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens)) return '0';
  const abs = Math.abs(tokens);
  if (abs >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return Math.round(tokens).toString();
}

export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '$0.00';
  const sign = usd < 0 ? '-' : '';
  const abs = Math.abs(usd);
  if (abs === 0) return '$0.00';
  if (abs < 0.01) return `${sign}$${abs.toFixed(4)}`;
  if (abs < 1) return `${sign}$${abs.toFixed(3)}`;
  return `${sign}$${abs.toFixed(2)}`;
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generate a structured JSON FinOps & Context Telemetry report string.
 */
export function formatUsageReportJson(summary: FleetUsageSummary): string {
  const payload = {
    schemaVersion: '1.0',
    generatedAt: new Date(summary.generatedAt).toISOString(),
    fleetOverview: {
      agentCount: summary.agentCount,
      coordinatorCount: summary.coordinatorCount,
      subagentCount: summary.subagentCount,
      localAgentCount: summary.localAgentCount,
      totalTokens: summary.totalTokens,
      totalInputTokens: summary.totalInputTokens,
      totalOutputTokens: summary.totalOutputTokens,
      totalCacheReadTokens: summary.totalCacheReadTokens,
      totalCacheWriteTokens: summary.totalCacheWriteTokens,
      totalActualCostUsd: Number(summary.totalActualCostUsd.toFixed(6)),
      totalUncachedCostUsd: Number(summary.totalUncachedCostUsd.toFixed(6)),
      totalNetCacheSavingsUsd: Number(summary.totalNetCacheSavingsUsd.toFixed(6)),
      fleetCacheHitRatioPct: Number(summary.fleetCacheHitRatioPct.toFixed(2)),
      cacheDataSource: summary.cacheDataSource,
    },
    burnRateAndBudget: {
      tokensPerMinute: Number(summary.burnRate.tokensPerMinute.toFixed(2)),
      usdPerHour: Number(summary.burnRate.usdPerHour.toFixed(6)),
      projectedDailyUsd: Number(summary.burnRate.projectedDailyUsd.toFixed(4)),
      outputToInputRatio: Number(summary.burnRate.outputToInputRatio.toFixed(4)),
      tokensPerCompletedTask: summary.burnRate.tokensPerCompletedTask,
      efficiencyScore: summary.burnRate.efficiencyScore,
      budget: summary.burnRate.budget,
      wasteDiagnostics: summary.burnRate.wasteDiagnostics,
    },
    modelMix: summary.modelMix,
    agents: summary.subtree.flatNodes.map((node) => {
      const ctx = summary.contextHealth.find((c) => c.agentId === node.agentId);
      return {
        agentId: node.agentId,
        agentName: node.agentName,
        role: node.isSubagent ? 'subagent' : 'coordinator',
        parentId: node.parentId,
        rootId: node.rootId,
        depth: node.depth,
        model: node.model,
        resolvedModelId: node.resolvedModel.id,
        provider: node.resolvedModel.provider,
        isLocalZeroCost: node.resolvedModel.isLocalZeroCost,
        selfTokens: node.selfTokens,
        delegatedSubagentTokens: node.delegatedSubagentTokens,
        subtreeTotalTokens: node.subtreeTotalTokens,
        selfCostUsd: Number(node.selfCostUsd.toFixed(6)),
        delegatedCostUsd: Number(node.delegatedCostUsd.toFixed(6)),
        subtreeTotalCostUsd: Number(node.subtreeTotalCostUsd.toFixed(6)),
        costSharePct: Number(node.costSharePct.toFixed(2)),
        cacheHitRatioPct: Number(node.cacheHitRatioPct.toFixed(2)),
        netCacheSavingsUsd: Number(node.netCacheSavingsUsd.toFixed(6)),
        contextTokens: ctx?.contextTokens ?? 0,
        maxContextTokens: ctx?.maxContextTokens ?? node.resolvedModel.defaultMaxContextTokens,
        contextFillPct: Number((ctx?.fillPct ?? 0).toFixed(2)),
        contextStatus: ctx?.status ?? 'healthy',
        estimatedTurnsRemaining: ctx?.estimatedTurnsRemaining ?? null,
      };
    }),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Generate an RFC 4180 compliant tabular CSV telemetry report across all fleet agents.
 */
export function formatUsageReportCsv(summary: FleetUsageSummary): string {
  const headers = [
    'agentId',
    'agentName',
    'role',
    'parentId',
    'rootId',
    'depth',
    'model',
    'provider',
    'isLocalZeroCost',
    'selfInputTokens',
    'selfOutputTokens',
    'selfCacheReadTokens',
    'selfCacheWriteTokens',
    'selfTokens',
    'delegatedSubagentTokens',
    'subtreeTotalTokens',
    'selfCostUsd',
    'delegatedCostUsd',
    'subtreeTotalCostUsd',
    'costSharePct',
    'cacheDataSource',
    'cacheHitRatioPct',
    'netCacheSavingsUsd',
    'contextTokens',
    'maxContextTokens',
    'contextFillPct',
    'contextStatus',
    'estimatedTurnsRemaining',
  ];

  const contextByAgent = new Map(summary.contextHealth.map((c) => [c.agentId, c]));

  // Order rows top-down by coordinator tree so parent & children appear together
  const orderedNodes: SubtreeCostNode[] = [];
  const walk = (node: SubtreeCostNode) => {
    orderedNodes.push(node);
    for (const child of node.children) {
      walk(child);
    }
  };
  for (const root of summary.subtree.roots) {
    walk(root);
  }

  const lines = [headers.join(',')];
  for (const node of orderedNodes) {
    const ctx = contextByAgent.get(node.agentId);
    const row = [
      node.agentId,
      node.agentName,
      node.isSubagent ? 'subagent' : 'coordinator',
      node.parentId ?? '',
      node.rootId,
      node.depth,
      node.resolvedModel.displayName,
      node.resolvedModel.provider,
      node.resolvedModel.isLocalZeroCost,
      node.selfInputTokens,
      node.selfOutputTokens,
      node.selfCacheReadTokens,
      node.selfCacheWriteTokens,
      node.selfTokens,
      node.delegatedSubagentTokens,
      node.subtreeTotalTokens,
      node.selfCostUsd.toFixed(6),
      node.delegatedCostUsd.toFixed(6),
      node.subtreeTotalCostUsd.toFixed(6),
      node.costSharePct.toFixed(2),
      node.cacheDataSource,
      node.cacheHitRatioPct.toFixed(2),
      node.netCacheSavingsUsd.toFixed(6),
      ctx?.contextTokens ?? 0,
      ctx?.maxContextTokens ?? node.resolvedModel.defaultMaxContextTokens,
      (ctx?.fillPct ?? 0).toFixed(2),
      ctx?.status ?? 'healthy',
      ctx?.estimatedTurnsRemaining ?? '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\n');
}
