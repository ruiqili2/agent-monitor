// ============================================================================
// AI Council Chamber — Councilor Configurations & Pricing
// ============================================================================

import type {
  ConsensusConfig,
  Councilor,
  CouncilorConfig,
  CouncilorRole,
  DeliberationPhase,
  StanceValue,
} from './types';

export const ROLE_COLORS: Record<CouncilorRole, string> = {
  Speaker: '#60A5FA',
  Technocrat: '#38BDF8',
  Ethicist: '#A78BFA',
  Pragmatist: '#FBBF24',
  Skeptic: '#F97316',
  Sentinel: '#EF4444',
  Economist: '#10B981',
  Legal: '#818CF8',
  UserAdvocate: '#F472B6',
  Researcher: '#14B8A6',
  Optimizer: '#22D3EE',
  Innovator: '#E879F9',
};

export const CORE_COUNCILORS: CouncilorConfig[] = [
  {
    id: 'speaker-001',
    role: 'Speaker',
    name: 'Athena',
    emoji: '🦉',
    model: 'claude-opus-4-6',
    color: ROLE_COLORS.Speaker,
    personality: {
      openness: 0.85,
      conscientiousness: 0.92,
      agreeableness: 0.72,
      neuroticism: 0.18,
      assertiveness: 0.88,
    },
    expertise: ['facilitation', 'synthesis', 'systems-strategy'],
    votingWeight: 1.5,
    isActive: true,
    isSpecialist: false,
    hasVetoPower: false,
  },
  {
    id: 'technocrat-001',
    role: 'Technocrat',
    name: 'Tesla',
    emoji: '⚡',
    model: 'bailian/glm-5',
    color: ROLE_COLORS.Technocrat,
    personality: {
      openness: 0.74,
      conscientiousness: 0.96,
      agreeableness: 0.52,
      neuroticism: 0.28,
      assertiveness: 0.8,
    },
    expertise: ['distributed-systems', 'architecture', 'throughput'],
    votingWeight: 1.2,
    isActive: true,
    isSpecialist: false,
    hasVetoPower: false,
  },
  {
    id: 'ethicist-001',
    role: 'Ethicist',
    name: 'Sage',
    emoji: '🧘',
    model: 'bailian/qwen3.5-plus',
    color: ROLE_COLORS.Ethicist,
    personality: {
      openness: 0.78,
      conscientiousness: 0.91,
      agreeableness: 0.76,
      neuroticism: 0.48,
      assertiveness: 0.72,
    },
    expertise: ['safety', 'alignment', 'auditability', 'governance'],
    votingWeight: 1.0,
    isActive: true,
    isSpecialist: false,
    hasVetoPower: true,
  },
  {
    id: 'pragmatist-001',
    role: 'Pragmatist',
    name: 'Franklin',
    emoji: '💡',
    model: 'bailian/MiniMax-M2.5',
    color: ROLE_COLORS.Pragmatist,
    personality: {
      openness: 0.62,
      conscientiousness: 0.86,
      agreeableness: 0.65,
      neuroticism: 0.25,
      assertiveness: 0.82,
    },
    expertise: ['delivery-velocity', 'ops-simplicity', 'incremental-rollout'],
    votingWeight: 1.0,
    isActive: true,
    isSpecialist: false,
    hasVetoPower: false,
  },
];

export const SPECIALIST_COUNCILORS: Record<string, CouncilorConfig> = {
  skeptic: {
    id: 'skeptic-001',
    role: 'Skeptic',
    name: 'Descartes',
    emoji: '🤔',
    model: 'bailian/qwen3.5-plus',
    color: ROLE_COLORS.Skeptic,
    personality: {
      openness: 0.52,
      conscientiousness: 0.93,
      agreeableness: 0.32,
      neuroticism: 0.62,
      assertiveness: 0.84,
    },
    expertise: ['failure-modes', 'edge-cases', 'formal-verification'],
    votingWeight: 1.0,
    isActive: true,
    isSpecialist: true,
    hasVetoPower: false,
  },
  sentinel: {
    id: 'sentinel-001',
    role: 'Sentinel',
    name: 'Argus',
    emoji: '🛡️',
    model: 'lmstudio/vulnllm-r-7b',
    color: ROLE_COLORS.Sentinel,
    personality: {
      openness: 0.42,
      conscientiousness: 0.97,
      agreeableness: 0.38,
      neuroticism: 0.7,
      assertiveness: 0.9,
    },
    expertise: ['security', 'isolation-boundaries', 'threat-modeling'],
    votingWeight: 1.1,
    isActive: true,
    isSpecialist: true,
    hasVetoPower: true,
  },
  economist: {
    id: 'economist-001',
    role: 'Economist',
    name: 'Smith',
    emoji: '💰',
    model: 'local/qwen2.5-coder-32b',
    color: ROLE_COLORS.Economist,
    personality: {
      openness: 0.7,
      conscientiousness: 0.88,
      agreeableness: 0.6,
      neuroticism: 0.3,
      assertiveness: 0.76,
    },
    expertise: ['token-economics', 'unit-cost', 'compute-roi'],
    votingWeight: 1.0,
    isActive: true,
    isSpecialist: true,
    hasVetoPower: false,
  },
  researcher: {
    id: 'researcher-001',
    role: 'Researcher',
    name: 'Curie',
    emoji: '🔬',
    model: 'bailian/MiniMax-M2.5',
    color: ROLE_COLORS.Researcher,
    personality: {
      openness: 0.92,
      conscientiousness: 0.9,
      agreeableness: 0.7,
      neuroticism: 0.2,
      assertiveness: 0.62,
    },
    expertise: ['benchmarking', 'empirical-data', 'literature'],
    votingWeight: 1.0,
    isActive: false,
    isSpecialist: true,
    hasVetoPower: false,
  },
};

export const ALL_COUNCILOR_CONFIGS: CouncilorConfig[] = [
  ...CORE_COUNCILORS,
  ...Object.values(SPECIALIST_COUNCILORS),
];

export const DELIBERATION_PHASE_ORDER: readonly DeliberationPhase[] = [
  'opening',
  'debate_round_1',
  'debate_round_2',
  'refinement',
  'voting',
  'resolution',
] as const;

export const PHASE_METADATA: Record<
  DeliberationPhase,
  { label: string; shortLabel: string; stepIndex: number; description: string }
> = {
  opening: {
    label: 'Opening Frame',
    shortLabel: 'Opening',
    stepIndex: 0,
    description: 'Speaker frames the decision boundary, constraints, and success metrics.',
  },
  debate_round_1: {
    label: 'Debate Round 1',
    shortLabel: 'Debate R1',
    stepIndex: 1,
    description: 'Specialist councilors establish initial positions and surface domain risks.',
  },
  debate_round_2: {
    label: 'Debate Round 2 (Rebuttals)',
    shortLabel: 'Debate R2',
    stepIndex: 2,
    description: 'Cross-examination, direct rebuttals, and technical evidence challenges.',
  },
  debate_round_3: {
    label: 'Extended Cross-Examination',
    shortLabel: 'Debate R3',
    stepIndex: 2,
    description: 'Optional tie-breaker debate round before synthesis.',
  },
  refinement: {
    label: 'Refinement & Synthesis',
    shortLabel: 'Refinement',
    stepIndex: 3,
    description: 'Councilors negotiate guardrails, track stance shifts, and converge on conditions.',
  },
  voting: {
    label: 'Weighted Roll-Call Vote',
    shortLabel: 'Voting',
    stepIndex: 4,
    description: 'Formal weighted voting across YES, YES*, ABSTAIN, NO*, and NO (Veto).',
  },
  resolution: {
    label: 'Final Resolution',
    shortLabel: 'Resolution',
    stepIndex: 5,
    description: 'Speaker ratifies the binding outcome, required conditions, and dissent record.',
  },
  closed: {
    label: 'Archived',
    shortLabel: 'Closed',
    stepIndex: 6,
    description: 'Deliberation archived to council ledger.',
  },
};

/**
 * USD per 1,000,000 tokens (input / output) for councilor model telemetry
 */
export const MODEL_PRICING_PER_1M: Record<string, { inputUsd: number; outputUsd: number }> = {
  'claude-opus-4-6': { inputUsd: 15.0, outputUsd: 75.0 },
  'bailian/qwen3.5-plus': { inputUsd: 0.8, outputUsd: 2.0 },
  'bailian/glm-5': { inputUsd: 1.0, outputUsd: 3.2 },
  'bailian/MiniMax-M2.5': { inputUsd: 0.4, outputUsd: 1.2 },
  'lmstudio/vulnllm-r-7b': { inputUsd: 0.08, outputUsd: 0.16 },
  'local/qwen2.5-coder-32b': { inputUsd: 0.05, outputUsd: 0.1 },
};

export const DEFAULT_CONSENSUS_CONFIG: ConsensusConfig = {
  threshold: 0.75,
  vetoPower: ['Ethicist', 'Sentinel'],
  quorum: 0.5,
  timeout: 600000,
};

export function calculateModelTokenCost(
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const rates = MODEL_PRICING_PER_1M[model] ?? { inputUsd: 1.0, outputUsd: 3.0 };
  const cost = (inputTokens / 1_000_000) * rates.inputUsd + (outputTokens / 1_000_000) * rates.outputUsd;
  return Number(cost.toFixed(6));
}

export function getCouncilorConfigById(id: string): CouncilorConfig | undefined {
  return ALL_COUNCILOR_CONFIGS.find((c) => c.id === id);
}

export function getCouncilorConfigByRole(role: CouncilorRole): CouncilorConfig | undefined {
  return ALL_COUNCILOR_CONFIGS.find((c) => c.role === role);
}

export function toRuntimeCouncilor(
  config: CouncilorConfig,
  overrides?: Partial<Councilor>
): Councilor {
  const defaultStance: StanceValue = 'neutral';
  return {
    id: config.id,
    role: config.role,
    name: config.name,
    emoji: config.emoji,
    model: config.model,
    color: config.color,
    votingWeight: config.votingWeight,
    expertise: [...config.expertise],
    isSpecialist: Boolean(config.isSpecialist),
    hasVetoPower: Boolean(config.hasVetoPower),
    isActive: config.isActive,
    isSpeaking: false,
    confidence: config.personality.assertiveness,
    stance: defaultStance,
    ...overrides,
  };
}

