// ============================================================================
// Agent Deliberation & AI Council Chamber — Consensus & Dissent Engine
// ============================================================================

import type { DeliberationSession } from './deliberation';
import type {
  Argument as CouncilArgument,
  ConsensusConfig as CouncilConsensusConfig,
  Councilor,
  CouncilorRole,
  DecisionOutcome,
  DissentRecord,
  DissentSummary,
  Vote,
  VoteChoice,
} from './council/types';
import { DEFAULT_CONSENSUS_CONFIG, getCouncilorConfigById } from './council/config';

export type ConsensusStrategy =
  | 'simple-majority' // >50% support
  | 'supermajority' // >=threshold support
  | 'unanimous' // 100% support
  | 'weighted' // Weighted by agent authority
  | 'bucklin' // Ranked choice fallback
  | 'quadratic'; // Quadratic voting

export interface ConsensusConfig {
  strategy: ConsensusStrategy;
  quorumRequired: number; // 0-1, minimum participation
  supermajorityThreshold: number; // 0-1, for supermajority
  maxRounds: number;
  deadlockAfterRounds: boolean;
  dissentTolerance: number; // 0-1, allow X dissent
  weightByAuthority: boolean;
  authorityWeights?: Record<string, number>;
}

export interface ConsensusResult {
  reached: boolean;
  strategy: ConsensusStrategy;
  supportVotes: number;
  opposeVotes: number;
  abstentions: number;
  totalVotes: number;
  supportPercentage: number;
  threshold: number;
  quorumMet: boolean;
  dissenters: string[];
  winner?: 'accepted' | 'rejected' | 'deadlocked';
}

export interface ConsensusMetrics {
  sessionId: string;
  roundsUsed: number;
  argumentsExchanged: number;
  dissentersCount: number;
  timeToConsensus: number;
  finalStrategy: ConsensusStrategy;
}

export const VOTE_CHOICE_FACTORS: Record<VoteChoice, number> = {
  YES: 1.0,
  YES_CONDITIONAL: 0.85,
  ABSTAIN: 0,
  NO_CONDITIONAL: 0.25,
  NO_HARD: 0.0,
};

export const VOTE_CHOICE_META: Record<
  VoteChoice,
  { label: string; shortLabel: string; icon: string; color: string; description: string }
> = {
  YES: {
    label: 'Approve (YES)',
    shortLabel: 'YES',
    icon: '✅',
    color: '#10B981',
    description: 'Unconditional approval as proposed',
  },
  YES_CONDITIONAL: {
    label: 'Conditional YES*',
    shortLabel: 'YES*',
    icon: '☑️',
    color: '#38BDF8',
    description: 'Approve subject to binding engineering guardrails',
  },
  ABSTAIN: {
    label: 'Abstain',
    shortLabel: 'ABSTAIN',
    icon: '⏸️',
    color: '#94A3B8',
    description: 'Neutral; counts toward quorum without biasing approval weight',
  },
  NO_CONDITIONAL: {
    label: 'Conditional NO*',
    shortLabel: 'NO*',
    icon: '⚠️',
    color: '#F59E0B',
    description: 'Oppose current draft, but open to flip if conditions are met',
  },
  NO_HARD: {
    label: 'Hard Reject / Veto',
    shortLabel: 'NO (HARD)',
    icon: '🛑',
    color: '#EF4444',
    description: 'Fundamental objection; triggers VETO when cast by veto-empowered role',
  },
};

export const DECISION_OUTCOME_META: Record<
  DecisionOutcome,
  { label: string; badge: string; color: string; summaryPrefix: string }
> = {
  APPROVED: {
    label: 'APPROVED',
    badge: '✅ APPROVED',
    color: '#10B981',
    summaryPrefix: 'Proposal ratified by council supermajority.',
  },
  APPROVED_CONDITIONAL: {
    label: 'APPROVED WITH CONDITIONS',
    badge: '☑️ APPROVED (CONDITIONAL)',
    color: '#38BDF8',
    summaryPrefix: 'Proposal ratified subject to mandatory council guardrails.',
  },
  DEFERRED: {
    label: 'DEFERRED',
    badge: '⏸️ DEFERRED',
    color: '#F59E0B',
    summaryPrefix: 'Decision deferred pending quorum or additional empirical evidence.',
  },
  REJECTED: {
    label: 'REJECTED',
    badge: '❌ REJECTED',
    color: '#EF4444',
    summaryPrefix: 'Proposal failed to reach council approval threshold.',
  },
  VETOED: {
    label: 'VETOED',
    badge: '🛑 VETOED',
    color: '#DC2626',
    summaryPrefix: 'Proposal blocked by formal safety/security veto.',
  },
};

export interface VetoDetail {
  councilorId: string;
  councilorName: string;
  role: CouncilorRole;
  emoji: string;
  reasoning: string;
}

export interface CouncilConsensusEvaluation {
  decision: DecisionOutcome;
  consensusPercentage: number; // 0..100 weighted approval %
  approvalRatio: number; // 0..1 (YES + YES_CONDITIONAL) / activeWeight
  pureYesRatio: number; // 0..1 YES / activeWeight
  weightedScore: number; // 0..1 nuanced score including conditional openness
  yesWeight: number;
  yesConditionalWeight: number;
  abstainWeight: number;
  noConditionalWeight: number;
  noHardWeight: number;
  activeWeight: number;
  totalCastWeight: number;
  totalCouncilWeight: number;
  votesCast: number;
  totalActiveCouncilors: number;
  participationRatio: number;
  quorumMet: boolean;
  threshold: number;
  hasVeto: boolean;
  vetoedBy: VetoDetail[];
  conditions: string[];
  remediationConditions: string[];
  breakdownByChoice: Record<VoteChoice, number>;
  bridgeSuggestions: string[];
}

const DEFAULT_CONFIG: ConsensusConfig = {
  strategy: 'simple-majority',
  quorumRequired: 0.5,
  supermajorityThreshold: 0.66,
  maxRounds: 5,
  deadlockAfterRounds: true,
  dissentTolerance: 0.2,
  weightByAuthority: false,
};

export function getDefaultConsensusConfig(): ConsensusConfig {
  return { ...DEFAULT_CONFIG };
}

/**
 * Resolve effective voting weight for a councilor
 */
export function resolveCouncilorWeight(
  councilorId: string,
  councilors: Councilor[],
  explicitWeight?: number
): number {
  if (typeof explicitWeight === 'number' && explicitWeight > 0) {
    return explicitWeight;
  }
  const runtime = councilors.find((c) => c.id === councilorId);
  if (runtime && typeof runtime.votingWeight === 'number' && runtime.votingWeight > 0) {
    return runtime.votingWeight;
  }
  const cfg = getCouncilorConfigById(councilorId);
  return cfg?.votingWeight ?? 1.0;
}

/**
 * Core 5-choice weighted consensus evaluator for the AI Council Chamber
 */
export function evaluateCouncilConsensus(
  votes: Vote[],
  councilors: Councilor[],
  config: CouncilConsensusConfig = DEFAULT_CONSENSUS_CONFIG
): CouncilConsensusEvaluation {
  const activeCouncilors = councilors.filter((c) => c.isActive !== false);
  const totalActiveCouncilors = activeCouncilors.length;
  const totalCouncilWeight = activeCouncilors.reduce(
    (sum, c) => sum + resolveCouncilorWeight(c.id, activeCouncilors, c.votingWeight),
    0
  );

  // Deduplicate by councilorId (latest vote wins) and ignore inactive councilors if council list is non-empty
  const activeIds = new Set(activeCouncilors.map((c) => c.id));
  const latestVoteByCouncilor = new Map<string, Vote>();
  for (const vote of votes) {
    if (totalActiveCouncilors === 0 || activeIds.has(vote.councilorId)) {
      latestVoteByCouncilor.set(vote.councilorId, vote);
    }
  }
  const effectiveVotes = Array.from(latestVoteByCouncilor.values());

  let yesWeight = 0;
  let yesConditionalWeight = 0;
  let abstainWeight = 0;
  let noConditionalWeight = 0;
  let noHardWeight = 0;

  const breakdownByChoice: Record<VoteChoice, number> = {
    YES: 0,
    YES_CONDITIONAL: 0,
    ABSTAIN: 0,
    NO_CONDITIONAL: 0,
    NO_HARD: 0,
  };

  const vetoedBy: VetoDetail[] = [];
  const conditionsSet = new Set<string>();
  const remediationSet = new Set<string>();

  for (const vote of effectiveVotes) {
    const councilor =
      activeCouncilors.find((c) => c.id === vote.councilorId) ??
      councilors.find((c) => c.id === vote.councilorId);
    const cfg = getCouncilorConfigById(vote.councilorId);
    const role: CouncilorRole = vote.councilorRole ?? councilor?.role ?? cfg?.role ?? 'Technocrat';
    const name = councilor?.name ?? cfg?.name ?? vote.councilorId;
    const emoji = councilor?.emoji ?? cfg?.emoji ?? '🤖';
    const weight = resolveCouncilorWeight(vote.councilorId, councilors, vote.weight);

    breakdownByChoice[vote.choice] += 1;

    switch (vote.choice) {
      case 'YES':
        yesWeight += weight;
        break;
      case 'YES_CONDITIONAL':
        yesConditionalWeight += weight;
        for (const cond of vote.conditions ?? []) {
          if (cond.trim()) conditionsSet.add(cond.trim());
        }
        break;
      case 'ABSTAIN':
        abstainWeight += weight;
        break;
      case 'NO_CONDITIONAL':
        noConditionalWeight += weight;
        for (const cond of vote.conditions ?? []) {
          if (cond.trim()) remediationSet.add(cond.trim());
        }
        break;
      case 'NO_HARD':
        noHardWeight += weight;
        for (const cond of vote.conditions ?? []) {
          if (cond.trim()) remediationSet.add(cond.trim());
        }
        if (
          config.vetoPower.includes(role) ||
          config.vetoPower.includes(vote.councilorId) ||
          Boolean(councilor?.hasVetoPower)
        ) {
          vetoedBy.push({
            councilorId: vote.councilorId,
            councilorName: name,
            role,
            emoji,
            reasoning: vote.reasoning,
          });
        }
        break;
    }
  }

  const votesCast = effectiveVotes.length;
  const denominatorCouncilors = Math.max(totalActiveCouncilors, votesCast);
  const participationRatio = denominatorCouncilors > 0 ? votesCast / denominatorCouncilors : 0;
  const quorumMet = votesCast > 0 && participationRatio >= config.quorum;

  const totalCastWeight =
    yesWeight + yesConditionalWeight + abstainWeight + noConditionalWeight + noHardWeight;
  const activeWeight = yesWeight + yesConditionalWeight + noConditionalWeight + noHardWeight;

  const approvalRatio = activeWeight > 0 ? (yesWeight + yesConditionalWeight) / activeWeight : 0;
  const pureYesRatio = activeWeight > 0 ? yesWeight / activeWeight : 0;
  const weightedScore =
    activeWeight > 0
      ? (yesWeight * VOTE_CHOICE_FACTORS.YES +
          yesConditionalWeight * VOTE_CHOICE_FACTORS.YES_CONDITIONAL +
          noConditionalWeight * VOTE_CHOICE_FACTORS.NO_CONDITIONAL +
          noHardWeight * VOTE_CHOICE_FACTORS.NO_HARD) /
        activeWeight
      : 0;

  const consensusPercentage = Number((approvalRatio * 100).toFixed(1));
  const hasVeto = vetoedBy.length > 0;

  let decision: DecisionOutcome;
  if (!quorumMet || activeWeight === 0) {
    decision = 'DEFERRED';
  } else if (hasVeto) {
    decision = 'VETOED';
  } else if (approvalRatio >= config.threshold) {
    decision = yesConditionalWeight > 0 ? 'APPROVED_CONDITIONAL' : 'APPROVED';
  } else if (approvalRatio >= 0.55 && (yesConditionalWeight > 0 || noConditionalWeight > 0)) {
    decision = 'APPROVED_CONDITIONAL';
    for (const item of remediationSet) {
      conditionsSet.add(item);
    }
  } else if (approvalRatio >= 0.45) {
    decision = 'DEFERRED';
  } else {
    decision = 'REJECTED';
  }

  const conditions = Array.from(conditionsSet);
  const remediationConditions = Array.from(remediationSet);

  const bridgeSuggestions = generateBridgeSuggestions({
    decision,
    quorumMet,
    hasVeto,
    vetoedBy,
    approvalRatio,
    threshold: config.threshold,
    conditions,
    remediationConditions,
    noConditionalCount: breakdownByChoice.NO_CONDITIONAL,
  });

  return {
    decision,
    consensusPercentage,
    approvalRatio: Number(approvalRatio.toFixed(4)),
    pureYesRatio: Number(pureYesRatio.toFixed(4)),
    weightedScore: Number(weightedScore.toFixed(4)),
    yesWeight: Number(yesWeight.toFixed(2)),
    yesConditionalWeight: Number(yesConditionalWeight.toFixed(2)),
    abstainWeight: Number(abstainWeight.toFixed(2)),
    noConditionalWeight: Number(noConditionalWeight.toFixed(2)),
    noHardWeight: Number(noHardWeight.toFixed(2)),
    activeWeight: Number(activeWeight.toFixed(2)),
    totalCastWeight: Number(totalCastWeight.toFixed(2)),
    totalCouncilWeight: Number(totalCouncilWeight.toFixed(2)),
    votesCast,
    totalActiveCouncilors,
    participationRatio: Number(participationRatio.toFixed(4)),
    quorumMet,
    threshold: config.threshold,
    hasVeto,
    vetoedBy,
    conditions,
    remediationConditions,
    breakdownByChoice,
    bridgeSuggestions,
  };
}

function generateBridgeSuggestions(params: {
  decision: DecisionOutcome;
  quorumMet: boolean;
  hasVeto: boolean;
  vetoedBy: VetoDetail[];
  approvalRatio: number;
  threshold: number;
  conditions: string[];
  remediationConditions: string[];
  noConditionalCount: number;
}): string[] {
  const suggestions: string[] = [];

  if (!params.quorumMet) {
    suggestions.push('Convene remaining active councilors to reach ≥50% roll-call quorum before ratification.');
    return suggestions;
  }

  if (params.hasVeto) {
    const roles = params.vetoedBy.map((v) => `${v.councilorName} (${v.role})`).join(', ');
    suggestions.push(`Resolve formal veto raised by ${roles} before re-opening the floor vote.`);
    if (params.remediationConditions.length > 0) {
      suggestions.push(`Address mandatory blocker: "${params.remediationConditions[0]}"`);
    }
    return suggestions;
  }

  if (params.decision === 'APPROVED_CONDITIONAL' && params.conditions.length > 0) {
    suggestions.push(
      `Attach ${params.conditions.length} binding guardrail(s) to implementation checklist to satisfy conditional voters.`
    );
  }

  if (params.approvalRatio < params.threshold && params.noConditionalCount > 0) {
    suggestions.push(
      `Incorporate ${params.noConditionalCount} NO* councilor condition(s) into a phased rollout to cross the ${Math.round(
        params.threshold * 100
      )}% supermajority bar.`
    );
  }

  if (params.decision === 'DEFERRED') {
    suggestions.push('Run a time-boxed canary or benchmark spike and reconvene Refinement with empirical metrics.');
  } else if (params.decision === 'REJECTED') {
    suggestions.push('Redesign proposal scope around core dissent objections and submit a revised RFC.');
  }

  return suggestions;
}

/**
 * Extract structured dissent and conditional-reservation summary from votes & debate arguments
 */
export function extractDissentSummary(
  votes: Vote[],
  councilors: Councilor[],
  argumentsList: CouncilArgument[] = [],
  config: CouncilConsensusConfig = DEFAULT_CONSENSUS_CONFIG
): DissentSummary {
  const records: DissentRecord[] = [];
  const vetoedBy: CouncilorRole[] = [];
  const mitigationSet = new Set<string>();
  let dissentCount = 0;
  let conditionalCount = 0;

  for (const vote of votes) {
    if (vote.choice === 'YES' || vote.choice === 'ABSTAIN') {
      continue;
    }

    const councilor = councilors.find((c) => c.id === vote.councilorId);
    const cfg = getCouncilorConfigById(vote.councilorId);
    const role: CouncilorRole = vote.councilorRole ?? councilor?.role ?? cfg?.role ?? 'Skeptic';
    const name = councilor?.name ?? cfg?.name ?? vote.councilorId;
    const emoji = councilor?.emoji ?? cfg?.emoji ?? '🤔';
    const weight = resolveCouncilorWeight(vote.councilorId, councilors, vote.weight);

    const isVeto =
      vote.choice === 'NO_HARD' &&
      (config.vetoPower.includes(role) ||
        config.vetoPower.includes(vote.councilorId) ||
        Boolean(councilor?.hasVetoPower));

    if (isVeto && !vetoedBy.includes(role)) {
      vetoedBy.push(role);
    }

    if (vote.choice === 'NO_HARD' || vote.choice === 'NO_CONDITIONAL') {
      dissentCount += 1;
    } else if (vote.choice === 'YES_CONDITIONAL') {
      conditionalCount += 1;
    }

    const relatedArgs = argumentsList.filter((a) => a.councilorId === vote.councilorId);
    const conditionsToFlip = (vote.conditions ?? []).filter((c) => c.trim().length > 0);
    for (const cond of conditionsToFlip) {
      mitigationSet.add(cond);
    }

    records.push({
      councilorId: vote.councilorId,
      councilorName: name,
      role,
      emoji,
      choice: vote.choice,
      weight,
      isVeto,
      coreObjection: vote.reasoning,
      conditionsToFlip,
      supportingArgumentIds: relatedArgs.map((a) => a.id),
    });
  }

  // Sort: Veto first, then NO_HARD, NO_CONDITIONAL, YES_CONDITIONAL
  const choicePriority: Record<VoteChoice, number> = {
    NO_HARD: 0,
    NO_CONDITIONAL: 1,
    YES_CONDITIONAL: 2,
    ABSTAIN: 3,
    YES: 4,
  };
  records.sort((a, b) => {
    if (a.isVeto !== b.isVeto) return a.isVeto ? -1 : 1;
    return choicePriority[a.choice] - choicePriority[b.choice];
  });

  const hasHardVeto = vetoedBy.length > 0;
  const hasDissent = dissentCount > 0;

  let headline: string;
  if (hasHardVeto) {
    headline = `Formal veto exercised by ${vetoedBy.join(' & ')} (${dissentCount} opposing vote${
      dissentCount === 1 ? '' : 's'
    }).`;
  } else if (dissentCount > 0) {
    headline = `${dissentCount} dissenting councilor${dissentCount === 1 ? '' : 's'} and ${conditionalCount} conditional reservation${
      conditionalCount === 1 ? '' : 's'
    } recorded.`;
  } else if (conditionalCount > 0) {
    headline = `Zero opposing votes; ${conditionalCount} councilor${
      conditionalCount === 1 ? '' : 's'
    } attached binding approval conditions.`;
  } else {
    headline = 'Unanimous alignment with zero dissenting or conditional reservations.';
  }

  return {
    hasDissent,
    hasHardVeto,
    vetoedBy,
    dissentCount,
    conditionalCount,
    records,
    headline,
    mitigationConditions: Array.from(mitigationSet),
  };
}

// ============================================================================
// Legacy Session-Based Consensus Helpers (Preserved for Backwards Compatibility)
// ============================================================================

export function calculateConsensus(
  session: DeliberationSession,
  config: ConsensusConfig = DEFAULT_CONFIG
): ConsensusResult {
  const participants = session.participants;
  const totalParticipants = participants.length;

  const supportVotes = session.topic.voteCount;
  const opposeVotes = session.dissenters.length;
  const abstentions = session.abstentions.length;
  const totalVotes = totalParticipants;

  let supportPercentage = totalVotes > 0 ? supportVotes / totalVotes : 0;
  if (config.weightByAuthority && config.authorityWeights) {
    const weighted = calculateWeightedConsensus(session, config.authorityWeights);
    supportPercentage = weighted.percentage;
  }

  let threshold: number;
  switch (config.strategy) {
    case 'unanimous':
      threshold = 1.0;
      break;
    case 'supermajority':
      threshold = config.supermajorityThreshold;
      break;
    case 'simple-majority':
    default:
      threshold = 0.5;
  }

  const quorumMet =
    totalParticipants > 0 &&
    (supportVotes + opposeVotes + abstentions) / totalParticipants >= config.quorumRequired;

  let reached = false;
  let winner: 'accepted' | 'rejected' | 'deadlocked' | undefined;

  if (quorumMet) {
    if (config.strategy === 'unanimous') {
      reached = supportPercentage === 1.0 && opposeVotes === 0;
    } else {
      reached = supportPercentage >= threshold;
    }

    if (reached) {
      winner = 'accepted';
    } else if (supportPercentage < threshold) {
      winner = 'rejected';
    }
  }

  if (config.deadlockAfterRounds && session.roundNumber >= config.maxRounds && !reached) {
    winner = 'deadlocked';
    reached = false;
  }

  return {
    reached,
    strategy: config.strategy,
    supportVotes,
    opposeVotes,
    abstentions,
    totalVotes,
    supportPercentage,
    threshold,
    quorumMet,
    dissenters: session.dissenters,
    winner,
  };
}

export function calculateWeightedConsensus(
  session: DeliberationSession,
  weights: Record<string, number>
): { support: number; oppose: number; total: number; percentage: number } {
  let support = 0;
  let oppose = 0;
  let activeTotal = 0;

  for (const participant of session.participants) {
    const weight = weights[participant.id] ?? 1;
    activeTotal += weight;

    if (session.dissenters.includes(participant.id)) {
      oppose += weight;
    } else if (!session.abstentions.includes(participant.id)) {
      support += weight;
    }
  }

  const total = activeTotal > 0 ? activeTotal : Object.values(weights).reduce((a, b) => a + b, 0);
  const percentage = total > 0 ? support / total : 0;

  return { support, oppose, total, percentage };
}

export function isConsensusReached(
  session: DeliberationSession,
  config: ConsensusConfig = DEFAULT_CONFIG
): boolean {
  const result = calculateConsensus(session, config);
  return result.reached;
}

export function getConsensusMetrics(session: DeliberationSession): ConsensusMetrics {
  return {
    sessionId: session.id,
    roundsUsed: session.roundNumber,
    argumentsExchanged: session.topic.arguments.length,
    dissentersCount: session.dissenters.length,
    timeToConsensus: session.concludedAt
      ? session.concludedAt - session.startedAt
      : Date.now() - session.startedAt,
    finalStrategy: 'simple-majority',
  };
}

export function suggestStrategy(
  participantsCount: number,
  urgency: 'low' | 'medium' | 'high'
): ConsensusStrategy {
  if (participantsCount <= 3) {
    return 'unanimous';
  }

  if (urgency === 'high') {
    return 'simple-majority';
  }

  return 'supermajority';
}

export function canOverrideWithDissent(
  session: DeliberationSession,
  config: ConsensusConfig = DEFAULT_CONFIG
): boolean {
  if (session.participants.length === 0) return false;
  const dissentRatio = session.dissenters.length / session.participants.length;
  return dissentRatio <= config.dissentTolerance;
}

