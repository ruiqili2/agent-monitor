// ============================================================================
// Agent Deliberation & AI Council Chamber — Multi-Round Engine
// ============================================================================

import type { AgentConfig } from './types';
import type {
  Argument as CouncilArgument,
  ConsensusConfig as CouncilConsensusConfig,
  Councilor,
  CouncilorRoundTokens,
  Deliberation,
  DeliberationOutcome,
  DeliberationPhase as CouncilDeliberationPhase,
  DeliberationPreset,
  DeliberationTelemetry,
  EvidenceItem,
  RoundTokenUsage,
  StanceShift,
  StanceSnapshot,
  StanceValue,
  Vote,
  VoteChoice,
} from './council/types';
import {
  ALL_COUNCILOR_CONFIGS,
  calculateModelTokenCost,
  DEFAULT_CONSENSUS_CONFIG,
  DELIBERATION_PHASE_ORDER,
  toRuntimeCouncilor,
} from './council/config';
import {
  buildCustomTopicBlueprint,
  COUNCIL_PRESET_BLUEPRINTS,
  type ScriptedDeliberationBlueprint,
} from './council/presets';
import {
  DECISION_OUTCOME_META,
  evaluateCouncilConsensus,
  extractDissentSummary,
  resolveCouncilorWeight,
} from './consensus';

// ============================================================================
// Council Chamber Multi-Round Deliberation Engine
// ============================================================================

export const COUNCIL_PRESETS: DeliberationPreset[] = COUNCIL_PRESET_BLUEPRINTS.map(
  (b) => b.preset
);

const customBlueprintStore = new Map<string, ScriptedDeliberationBlueprint>();

export function choiceToStance(choice: VoteChoice): StanceValue {
  switch (choice) {
    case 'YES':
      return 'support';
    case 'YES_CONDITIONAL':
      return 'conditional';
    case 'ABSTAIN':
      return 'neutral';
    case 'NO_CONDITIONAL':
    case 'NO_HARD':
      return 'oppose';
  }
}

export function getNextCouncilPhase(
  current: CouncilDeliberationPhase
): CouncilDeliberationPhase | null {
  if (current === 'debate_round_3') return 'refinement';
  const idx = DELIBERATION_PHASE_ORDER.indexOf(current);
  if (idx === -1 || idx >= DELIBERATION_PHASE_ORDER.length - 1) {
    return null;
  }
  return DELIBERATION_PHASE_ORDER[idx + 1] ?? null;
}

/**
 * Compute stance shifts across ordered rounds for all councilors
 */
export function computeStanceShifts(
  stanceHistory: Record<string, StanceSnapshot[]>,
  councilors: Councilor[],
  argumentsList: CouncilArgument[] = []
): StanceShift[] {
  const shifts: StanceShift[] = [];

  for (const councilor of councilors) {
    const snapshots = stanceHistory[councilor.id];
    if (!snapshots || snapshots.length < 2) continue;

    for (let i = 1; i < snapshots.length; i += 1) {
      const prev = snapshots[i - 1]!;
      const curr = snapshots[i]!;
      if (prev.stance !== curr.stance) {
        const triggerArg = [...argumentsList]
          .reverse()
          .find((a) => a.councilorId === councilor.id && a.phase === curr.phase);

        shifts.push({
          councilorId: councilor.id,
          councilorName: councilor.name,
          role: councilor.role,
          emoji: councilor.emoji,
          fromPhase: prev.phase,
          toPhase: curr.phase,
          fromStance: prev.stance,
          toStance: curr.stance,
          confidenceDelta: Number((curr.confidence - prev.confidence).toFixed(2)),
          triggerArgumentId: triggerArg?.id,
          summary:
            curr.reason ??
            `${councilor.name} (${councilor.role}) shifted from ${prev.stance} to ${curr.stance} during ${curr.phase.replace(/_/g, ' ')}.`,
        });
      }
    }
  }

  return shifts;
}

/**
 * Compute per-round token usage and USD cost across all reached phases
 */
export function computeDeliberationTelemetry(
  reachedPhases: CouncilDeliberationPhase[],
  councilors: Councilor[],
  argumentsList: CouncilArgument[],
  votes: Vote[],
  roundLatencyMs: Partial<Record<CouncilDeliberationPhase, number>> = {}
): DeliberationTelemetry {
  const councilorMap = new Map(councilors.map((c) => [c.id, c]));
  const rounds: RoundTokenUsage[] = [];

  for (const phase of reachedPhases) {
    const byCouncilor: Record<string, CouncilorRoundTokens> = {};
    let phaseInput = 0;
    let phaseOutput = 0;
    let phaseCost = 0;
    let turnCount = 0;

    if (phase === 'voting') {
      // Structured ballot generation cost per voting councilor
      for (const vote of votes) {
        const c = councilorMap.get(vote.councilorId);
        if (!c) continue;
        const inTok = 980 + (vote.conditions?.length ?? 0) * 65;
        const outTok = 115 + Math.ceil(vote.reasoning.length / 4);
        const cost = calculateModelTokenCost(c.model, inTok, outTok);

        byCouncilor[c.id] = {
          councilorId: c.id,
          councilorName: c.name,
          role: c.role,
          model: c.model,
          inputTokens: inTok,
          outputTokens: outTok,
          totalTokens: inTok + outTok,
          estimatedCostUsd: cost,
        };
        phaseInput += inTok;
        phaseOutput += outTok;
        phaseCost += cost;
        turnCount += 1;
      }
    } else {
      const phaseArgs = argumentsList.filter((a) => a.phase === phase);
      for (const arg of phaseArgs) {
        const c = councilorMap.get(arg.councilorId);
        const model = c?.model ?? 'bailian/qwen3.5-plus';
        const inTok = arg.tokens?.input ?? 1100;
        const outTok = arg.tokens?.output ?? Math.max(120, Math.ceil(arg.content.length / 3.5));
        const cost = arg.tokens?.costUsd ?? calculateModelTokenCost(model, inTok, outTok);

        const existing = byCouncilor[arg.councilorId];
        if (existing) {
          existing.inputTokens += inTok;
          existing.outputTokens += outTok;
          existing.totalTokens += inTok + outTok;
          existing.estimatedCostUsd = Number((existing.estimatedCostUsd + cost).toFixed(6));
        } else {
          byCouncilor[arg.councilorId] = {
            councilorId: arg.councilorId,
            councilorName: c?.name ?? arg.councilorId,
            role: c?.role ?? 'Technocrat',
            model,
            inputTokens: inTok,
            outputTokens: outTok,
            totalTokens: inTok + outTok,
            estimatedCostUsd: cost,
          };
        }

        phaseInput += inTok;
        phaseOutput += outTok;
        phaseCost += cost;
        turnCount += 1;
      }
    }

    rounds.push({
      phase,
      inputTokens: phaseInput,
      outputTokens: phaseOutput,
      totalTokens: phaseInput + phaseOutput,
      estimatedCostUsd: Number(phaseCost.toFixed(6)),
      latencyMs: roundLatencyMs[phase] ?? Math.max(850, turnCount * 580),
      turnCount,
      byCouncilor,
    });
  }

  const totalInputTokens = rounds.reduce((s, r) => s + r.inputTokens, 0);
  const totalOutputTokens = rounds.reduce((s, r) => s + r.outputTokens, 0);
  const totalTokens = totalInputTokens + totalOutputTokens;
  const totalCostUsd = Number(
    rounds.reduce((s, r) => s + r.estimatedCostUsd, 0).toFixed(6)
  );
  const avgRoundLatencyMs =
    rounds.length > 0
      ? Math.round(rounds.reduce((s, r) => s + r.latencyMs, 0) / rounds.length)
      : 0;

  return {
    rounds,
    totalInputTokens,
    totalOutputTokens,
    totalTokens,
    totalCostUsd,
    avgRoundLatencyMs,
  };
}

function calculateProvisionalConsensus(councilors: Councilor[]): number {
  const active = councilors.filter((c) => c.isActive);
  if (active.length === 0) return 0;

  let totalW = 0;
  let supportW = 0;
  for (const c of active) {
    const w = c.votingWeight ?? 1.0;
    totalW += w;
    if (c.stance === 'support') supportW += w * 1.0;
    else if (c.stance === 'conditional') supportW += w * 0.8;
    else if (c.stance === 'neutral') supportW += w * 0.45;
  }
  return totalW > 0 ? Number(((supportW / totalW) * 100).toFixed(1)) : 0;
}

function buildDeliberationAtPhase(
  id: string,
  blueprint: ScriptedDeliberationBlueprint,
  targetPhase: CouncilDeliberationPhase,
  consensusConfig: CouncilConsensusConfig = DEFAULT_CONSENSUS_CONFIG,
  baseTimestamp = 1_772_280_000_000
): Deliberation {
  const activeSet = new Set(blueprint.preset.activeCouncilorIds);
  const councilors: Councilor[] = ALL_COUNCILOR_CONFIGS.map((cfg) =>
    toRuntimeCouncilor(cfg, {
      isActive: activeSet.has(cfg.id),
      isSpeaking: false,
      stance: 'neutral',
    })
  );

  const targetIdx = Math.max(0, DELIBERATION_PHASE_ORDER.indexOf(targetPhase));
  const reachedPhases = DELIBERATION_PHASE_ORDER.slice(0, targetIdx + 1);

  const argumentsList: CouncilArgument[] = [];
  const stanceHistory: Record<string, StanceSnapshot[]> = {};
  for (const c of councilors) {
    stanceHistory[c.id] = [];
  }

  let clock = baseTimestamp;
  const evidence: EvidenceItem[] = blueprint.evidence.map((ev, idx) => ({
    ...ev,
    timestamp: baseTimestamp + idx * 1000,
  }));

  let lastSpeakerId: string | undefined;

  for (const phase of reachedPhases) {
    const seeds = blueprint.rounds[phase] ?? [];
    for (const seed of seeds) {
      const c = councilors.find((item) => item.id === seed.councilorId);
      if (!c || !c.isActive) continue;

      clock += 12_000;
      const costUsd = calculateModelTokenCost(c.model, seed.inputTokens, seed.outputTokens);
      const argId = `${id}-${phase}-${argumentsList.length + 1}`;

      argumentsList.push({
        id: argId,
        councilorId: seed.councilorId,
        phase,
        content: seed.content,
        type: seed.type,
        targetCouncilorId: seed.targetCouncilorId,
        references: seed.references,
        stance: seed.stance,
        confidence: seed.confidence,
        tokens: {
          input: seed.inputTokens,
          output: seed.outputTokens,
          costUsd,
        },
        timestamp: clock,
      });

      c.stance = seed.stance;
      c.confidence = seed.confidence;
      lastSpeakerId = c.id;

      stanceHistory[c.id]?.push({
        phase,
        stance: seed.stance,
        confidence: seed.confidence,
        reason: seed.content.slice(0, 120),
        timestamp: clock,
      });
    }
  }

  const votes: Vote[] = [];
  const hasReachedVoting =
    targetPhase === 'voting' || targetPhase === 'resolution' || targetPhase === 'closed';

  if (hasReachedVoting) {
    for (const seed of blueprint.votes) {
      const c = councilors.find((item) => item.id === seed.councilorId);
      if (!c || !c.isActive) continue;

      clock += 3_000;
      const weight = resolveCouncilorWeight(c.id, councilors, c.votingWeight);
      votes.push({
        id: `${id}-vote-${c.id}`,
        councilorId: c.id,
        councilorRole: c.role,
        choice: seed.choice,
        reasoning: seed.reasoning,
        conditions: seed.conditions ? [...seed.conditions] : undefined,
        timestamp: clock,
        weight,
      });

      const voteStance = choiceToStance(seed.choice);
      c.stance = voteStance;
      const prevSnapshots = stanceHistory[c.id] ?? [];
      const lastSnap = prevSnapshots[prevSnapshots.length - 1];
      if (!lastSnap || lastSnap.phase !== 'voting') {
        prevSnapshots.push({
          phase: 'voting',
          stance: voteStance,
          confidence: c.confidence,
          reason: seed.reasoning,
          timestamp: clock,
        });
        stanceHistory[c.id] = prevSnapshots;
      }
    }
  }

  // Highlight active speaker on stage
  if (!lastSpeakerId) {
    lastSpeakerId = councilors.find((c) => c.isActive)?.id;
  }
  for (const c of councilors) {
    c.isSpeaking = c.id === lastSpeakerId;
  }

  const stanceShifts = computeStanceShifts(stanceHistory, councilors, argumentsList);
  const telemetry = computeDeliberationTelemetry(
    reachedPhases,
    councilors,
    argumentsList,
    votes,
    blueprint.roundLatencyMs
  );

  let consensus = calculateProvisionalConsensus(councilors);
  let outcome: DeliberationOutcome | undefined;
  const isResolved = targetPhase === 'resolution' || targetPhase === 'closed';

  if (hasReachedVoting) {
    const evaluation = evaluateCouncilConsensus(votes, councilors, consensusConfig);
    const dissentSummary = extractDissentSummary(
      votes,
      councilors,
      argumentsList,
      consensusConfig
    );
    consensus = evaluation.consensusPercentage;

    if (isResolved) {
      const meta = DECISION_OUTCOME_META[evaluation.decision];
      outcome = {
        decision: evaluation.decision,
        summary: `${meta.summaryPrefix} Weighted approval: ${evaluation.consensusPercentage}% across ${evaluation.votesCast} councilors.`,
        conditions:
          evaluation.conditions.length > 0
            ? evaluation.conditions
            : evaluation.remediationConditions,
        nextSteps: [...blueprint.nextSteps],
        dissentSummary,
        approvalPercentage: evaluation.consensusPercentage,
        weightedScore: evaluation.weightedScore,
      };
    }
  }

  return {
    id,
    presetId: blueprint.preset.id,
    topic: blueprint.preset.title,
    context: blueprint.preset.context,
    category: blueprint.preset.category,
    phase: targetPhase,
    status: isResolved ? 'completed' : 'active',
    activeSpeakerId: lastSpeakerId,
    councilors,
    arguments: argumentsList,
    votes,
    evidence,
    stanceHistory,
    stanceShifts,
    telemetry,
    consensusConfig: { ...consensusConfig },
    consensus,
    outcome,
    createdAt: baseTimestamp,
    updatedAt: clock,
    closedAt: isResolved ? clock : undefined,
  };
}

export function getPresetBlueprint(presetId: string): ScriptedDeliberationBlueprint {
  return (
    COUNCIL_PRESET_BLUEPRINTS.find((b) => b.preset.id === presetId) ??
    COUNCIL_PRESET_BLUEPRINTS[0]!
  );
}

/**
 * Create a Council Deliberation from one of the 3 built-in presets
 */
export function createPresetDeliberation(
  presetId: string,
  options?: {
    initialPhase?: CouncilDeliberationPhase;
    consensusConfig?: CouncilConsensusConfig;
  }
): Deliberation {
  const blueprint = getPresetBlueprint(presetId);
  const phase = options?.initialPhase ?? 'opening';
  const config = options?.consensusConfig ?? DEFAULT_CONSENSUS_CONFIG;
  const id = `delib-${blueprint.preset.id}`;
  customBlueprintStore.set(id, blueprint);
  return buildDeliberationAtPhase(id, blueprint, phase, config);
}

/**
 * Convene a live Council Deliberation on a custom user-supplied topic
 */
export function createCustomDeliberation(params: {
  topic: string;
  context?: string;
  activeCouncilorIds?: string[];
  initialPhase?: CouncilDeliberationPhase;
  consensusConfig?: CouncilConsensusConfig;
}): Deliberation {
  const defaultIds = ALL_COUNCILOR_CONFIGS.filter((c) => c.role !== 'Researcher').map(
    (c) => c.id
  );
  const selectedIds =
    params.activeCouncilorIds && params.activeCouncilorIds.length >= 2
      ? params.activeCouncilorIds
      : defaultIds;
  const selectedSet = new Set(selectedIds);
  selectedSet.add('speaker-001');

  const councilors = ALL_COUNCILOR_CONFIGS.map((cfg) =>
    toRuntimeCouncilor(cfg, { isActive: selectedSet.has(cfg.id) })
  );

  const blueprint = buildCustomTopicBlueprint(params.topic, params.context, councilors);
  blueprint.preset.category = 'architecture';
  const id = `delib-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  blueprint.preset.id = id;
  customBlueprintStore.set(id, blueprint);

  const phase = params.initialPhase ?? 'opening';
  const config = params.consensusConfig ?? DEFAULT_CONSENSUS_CONFIG;
  const built = buildDeliberationAtPhase(id, blueprint, phase, config, Date.now());
  return {
    ...built,
    category: 'custom',
  };
}

function resolveBlueprintForDeliberation(
  deliberation: Deliberation
): ScriptedDeliberationBlueprint {
  const stored = customBlueprintStore.get(deliberation.id);
  if (stored) return stored;

  if (deliberation.presetId) {
    const presetMatch = COUNCIL_PRESET_BLUEPRINTS.find(
      (b) => b.preset.id === deliberation.presetId
    );
    if (presetMatch) return presetMatch;
  }

  const generated = buildCustomTopicBlueprint(
    deliberation.topic,
    deliberation.context,
    deliberation.councilors
  );
  customBlueprintStore.set(deliberation.id, generated);
  return generated;
}

/**
 * Recompute consensus, dissent summary, stance shifts, and outcome after live mutations
 */
export function recalculateDeliberationState(deliberation: Deliberation): Deliberation {
  const config = deliberation.consensusConfig ?? DEFAULT_CONSENSUS_CONFIG;
  const stanceHistory = deliberation.stanceHistory ?? {};
  const stanceShifts = computeStanceShifts(
    stanceHistory,
    deliberation.councilors,
    deliberation.arguments
  );

  const phaseIdx = Math.max(0, DELIBERATION_PHASE_ORDER.indexOf(deliberation.phase));
  const reachedPhases = DELIBERATION_PHASE_ORDER.slice(0, phaseIdx + 1);
  const telemetry = computeDeliberationTelemetry(
    reachedPhases,
    deliberation.councilors,
    deliberation.arguments,
    deliberation.votes
  );

  const hasVotes =
    deliberation.votes.length > 0 ||
    deliberation.phase === 'voting' ||
    deliberation.phase === 'resolution' ||
    deliberation.phase === 'closed';

  if (!hasVotes) {
    return {
      ...deliberation,
      stanceShifts,
      telemetry,
      consensus: calculateProvisionalConsensus(deliberation.councilors),
      updatedAt: Date.now(),
    };
  }

  const evaluation = evaluateCouncilConsensus(
    deliberation.votes,
    deliberation.councilors,
    config
  );
  const dissentSummary = extractDissentSummary(
    deliberation.votes,
    deliberation.councilors,
    deliberation.arguments,
    config
  );

  const isResolved =
    deliberation.phase === 'resolution' || deliberation.phase === 'closed';
  const meta = DECISION_OUTCOME_META[evaluation.decision];

  const outcome: DeliberationOutcome | undefined = isResolved
    ? {
        decision: evaluation.decision,
        summary: `${meta.summaryPrefix} Weighted approval: ${evaluation.consensusPercentage}% across ${evaluation.votesCast} councilors.`,
        conditions:
          evaluation.conditions.length > 0
            ? evaluation.conditions
            : evaluation.remediationConditions,
        nextSteps: deliberation.outcome?.nextSteps ?? evaluation.bridgeSuggestions,
        dissentSummary,
        approvalPercentage: evaluation.consensusPercentage,
        weightedScore: evaluation.weightedScore,
      }
    : undefined;

  return {
    ...deliberation,
    stanceShifts,
    telemetry,
    consensus: evaluation.consensusPercentage,
    outcome,
    status: isResolved ? 'completed' : 'active',
    updatedAt: Date.now(),
  };
}

/**
 * Advance a Council Deliberation live to the next round (`opening` -> ... -> `resolution`)
 */
export function advanceDeliberationRound(deliberation: Deliberation): Deliberation {
  const nextPhase = getNextCouncilPhase(deliberation.phase);
  if (!nextPhase) {
    return deliberation;
  }
  return jumpToDeliberationPhase(deliberation, nextPhase);
}

/**
 * Jump or rewind a Council Deliberation to a specific phase while preserving custom councilor toggles
 */
export function jumpToDeliberationPhase(
  deliberation: Deliberation,
  targetPhase: CouncilDeliberationPhase
): Deliberation {
  const blueprint = resolveBlueprintForDeliberation(deliberation);
  const activeIds = deliberation.councilors.filter((c) => c.isActive).map((c) => c.id);
  const mergedBlueprint: ScriptedDeliberationBlueprint = {
    ...blueprint,
    preset: {
      ...blueprint.preset,
      activeCouncilorIds: activeIds,
    },
  };

  const next = buildDeliberationAtPhase(
    deliberation.id,
    mergedBlueprint,
    targetPhase,
    deliberation.consensusConfig ?? DEFAULT_CONSENSUS_CONFIG,
    deliberation.createdAt
  );

  return {
    ...next,
    category: deliberation.category ?? next.category,
  };
}

/**
 * Cast or update a single councilor's vote and dynamically recompute consensus & resolution
 */
export function castCouncilVote(
  deliberation: Deliberation,
  input: {
    councilorId: string;
    choice: VoteChoice;
    reasoning?: string;
    conditions?: string[];
  }
): Deliberation {
  const councilor = deliberation.councilors.find((c) => c.id === input.councilorId);
  if (!councilor) return deliberation;

  const weight = resolveCouncilorWeight(
    councilor.id,
    deliberation.councilors,
    councilor.votingWeight
  );
  const existingVote = deliberation.votes.find((v) => v.councilorId === councilor.id);
  const updatedVote: Vote = {
    id: existingVote?.id ?? `${deliberation.id}-vote-${councilor.id}`,
    councilorId: councilor.id,
    councilorRole: councilor.role,
    choice: input.choice,
    reasoning:
      input.reasoning ??
      existingVote?.reasoning ??
      `${councilor.name} cast ${input.choice} during live floor vote.`,
    conditions: input.conditions ?? existingVote?.conditions,
    timestamp: Date.now(),
    weight,
  };

  const otherVotes = deliberation.votes.filter((v) => v.councilorId !== councilor.id);
  const votes = [...otherVotes, updatedVote];
  const nextStance = choiceToStance(input.choice);

  const councilors = deliberation.councilors.map((c) =>
    c.id === councilor.id
      ? { ...c, stance: nextStance, isSpeaking: true }
      : { ...c, isSpeaking: false }
  );

  const stanceHistory: Record<string, StanceSnapshot[]> = {
    ...(deliberation.stanceHistory ?? {}),
  };
  const historyForCouncilor = [...(stanceHistory[councilor.id] ?? [])];
  const snapPhase: CouncilDeliberationPhase =
    deliberation.phase === 'resolution' ? 'resolution' : 'voting';
  const filteredHistory = historyForCouncilor.filter((s) => s.phase !== snapPhase);
  filteredHistory.push({
    phase: snapPhase,
    stance: nextStance,
    confidence: councilor.confidence,
    reason: updatedVote.reasoning,
    timestamp: updatedVote.timestamp,
  });
  stanceHistory[councilor.id] = filteredHistory;

  return recalculateDeliberationState({
    ...deliberation,
    activeSpeakerId: councilor.id,
    councilors,
    votes,
    stanceHistory,
  });
}

/**
 * Inject a live argument or rebuttal from any active councilor
 */
export function submitCouncilArgument(
  deliberation: Deliberation,
  input: {
    councilorId: string;
    content: string;
    type?: CouncilArgument['type'];
    targetCouncilorId?: string;
    stance?: StanceValue;
  }
): Deliberation {
  const trimmed = input.content.trim();
  if (!trimmed) return deliberation;

  const councilor = deliberation.councilors.find((c) => c.id === input.councilorId);
  if (!councilor) return deliberation;

  const inTokens = 1050 + deliberation.arguments.length * 90;
  const outTokens = Math.max(80, Math.ceil(trimmed.length / 3.5));
  const costUsd = calculateModelTokenCost(councilor.model, inTokens, outTokens);
  const nextStance = input.stance ?? councilor.stance;
  const now = Date.now();

  const newArg: CouncilArgument = {
    id: `${deliberation.id}-live-arg-${deliberation.arguments.length + 1}`,
    councilorId: councilor.id,
    phase: deliberation.phase,
    content: trimmed,
    type: input.type ?? (input.targetCouncilorId ? 'rebuttal' : 'opening'),
    targetCouncilorId: input.targetCouncilorId,
    stance: nextStance,
    confidence: Math.min(0.99, Number((councilor.confidence + 0.03).toFixed(2))),
    tokens: {
      input: inTokens,
      output: outTokens,
      costUsd,
    },
    timestamp: now,
  };

  const councilors = deliberation.councilors.map((c) =>
    c.id === councilor.id
      ? { ...c, stance: nextStance, confidence: newArg.confidence ?? c.confidence, isSpeaking: true }
      : { ...c, isSpeaking: false }
  );

  const stanceHistory: Record<string, StanceSnapshot[]> = {
    ...(deliberation.stanceHistory ?? {}),
  };
  const list = [...(stanceHistory[councilor.id] ?? [])];
  list.push({
    phase: deliberation.phase,
    stance: nextStance,
    confidence: newArg.confidence ?? councilor.confidence,
    reason: trimmed.slice(0, 120),
    timestamp: now,
  });
  stanceHistory[councilor.id] = list;

  return recalculateDeliberationState({
    ...deliberation,
    activeSpeakerId: councilor.id,
    councilors,
    arguments: [...deliberation.arguments, newArg],
    stanceHistory,
  });
}

/**
 * Toggle whether a specialist councilor is seated at the Round Table
 */
export function toggleSpecialistCouncilor(
  deliberation: Deliberation,
  councilorId: string
): Deliberation {
  const target = deliberation.councilors.find((c) => c.id === councilorId);
  if (!target || target.role === 'Speaker') {
    return deliberation;
  }

  const updatedCouncilors = deliberation.councilors.map((c) =>
    c.id === councilorId ? { ...c, isActive: !c.isActive } : c
  );

  return jumpToDeliberationPhase(
    { ...deliberation, councilors: updatedCouncilors },
    deliberation.phase
  );
}

// ============================================================================
// Legacy Deliberation Session State Machine (Preserved for Compatibility)
// ============================================================================

export type DeliberationPhase =
  | 'idle'
  | 'proposing'
  | 'arguing'
  | 'countering'
  | 'voting'
  | 'consensus'
  | 'deadlocked'
  | 'concluded';

export interface Argument {
  id: string;
  agentId: string;
  agentName: string;
  agentEmoji: string;
  content: string;
  type: 'support' | 'oppose' | 'counter' | 'clarification';
  timestamp: number;
  votesReceived: number;
  parentArgumentId?: string;
}

export interface DeliberationTopic {
  id: string;
  title: string;
  description: string;
  proposerId: string;
  proposerName: string;
  status: 'pending' | 'active' | 'accepted' | 'rejected' | 'withdrawn';
  phase: DeliberationPhase;
  arguments: Argument[];
  startTime: number;
  endTime?: number;
  voteCount: number;
  requiredVotes: number;
  tags?: string[];
}

export interface DeliberationSession {
  id: string;
  topic: DeliberationTopic;
  participants: AgentConfig[];
  phase: DeliberationPhase;
  currentSpeakerId?: string;
  roundNumber: number;
  maxRounds: number;
  startedAt: number;
  concludedAt?: number;
  dissenters: string[];
  abstentions: string[];
}

export type DeliberationEvent =
  | { type: 'START'; topic: DeliberationTopic }
  | { type: 'ADD_ARGUMENT'; argument: Argument }
  | { type: 'START_VOTING' }
  | { type: 'VOTE_CAST'; agentId: string; support: boolean }
  | { type: 'CONSENSUS_REACHED' }
  | { type: 'DEADLOCK_DETECTED' }
  | { type: 'WITHDRAW' }
  | { type: 'NEXT_ROUND' }
  | { type: 'TIMEOUT' }
  | { type: 'RESET' };

export interface StateTransitionResult {
  nextPhase: DeliberationPhase;
  actions: DeliberationAction[];
  metadata?: Record<string, unknown>;
}

export type DeliberationAction =
  | { type: 'NOTIFY_AGENTS'; message: string }
  | { type: 'REQUEST_ARGUMENT'; agentId: string }
  | { type: 'OPEN_VOTING' }
  | { type: 'TALLY_VOTES' }
  | { type: 'CONCLUDE'; outcome: 'accepted' | 'rejected' | 'withdrawn' | 'deadlocked' }
  | { type: 'ESCALATE'; reason: string }
  | { type: 'RECORD_DISSENT'; agentId: string };

const PHASE_TRANSITIONS: Record<DeliberationPhase, DeliberationEvent['type'][]> = {
  idle: ['START'],
  proposing: ['ADD_ARGUMENT', 'START_VOTING', 'WITHDRAW'],
  arguing: ['ADD_ARGUMENT', 'START_VOTING', 'NEXT_ROUND', 'WITHDRAW'],
  countering: ['ADD_ARGUMENT', 'START_VOTING', 'NEXT_ROUND', 'TIMEOUT'],
  voting: ['VOTE_CAST', 'CONSENSUS_REACHED', 'DEADLOCK_DETECTED'],
  consensus: ['RESET'],
  deadlocked: ['START_VOTING', 'WITHDRAW', 'RESET'],
  concluded: ['START'],
};

export function createDeliberationSession(
  id: string,
  topic: DeliberationTopic,
  participants: AgentConfig[]
): DeliberationSession {
  return {
    id,
    topic,
    participants,
    phase: 'proposing',
    roundNumber: 1,
    maxRounds: 5,
    startedAt: Date.now(),
    dissenters: [],
    abstentions: [],
  };
}

export function createDeliberationTopic(
  id: string,
  title: string,
  description: string,
  proposer: AgentConfig,
  participants: AgentConfig[]
): DeliberationTopic {
  return {
    id,
    title,
    description,
    proposerId: proposer.id,
    proposerName: proposer.name,
    status: 'pending',
    phase: 'proposing',
    arguments: [],
    startTime: Date.now(),
    voteCount: 0,
    requiredVotes: Math.ceil(participants.length * 0.6),
  };
}

export function processDeliberationEvent(
  session: DeliberationSession,
  event: DeliberationEvent
): StateTransitionResult {
  const { phase } = session;
  const validEvents = PHASE_TRANSITIONS[phase] || [];

  if (!validEvents.includes(event.type)) {
    return {
      nextPhase: phase,
      actions: [
        {
          type: 'NOTIFY_AGENTS',
          message: `Invalid event ${event.type} for phase ${phase}`,
        },
      ],
    };
  }

  switch (event.type) {
    case 'START':
      return {
        nextPhase: 'proposing',
        actions: [
          {
            type: 'NOTIFY_AGENTS',
            message: `Deliberation started: ${event.topic.title}`,
          },
        ],
      };

    case 'ADD_ARGUMENT': {
      const arg = event.argument;
      const isOppose = arg.type === 'oppose' || arg.type === 'counter';
      let nextPhase: DeliberationPhase = phase;
      if (isOppose && phase === 'proposing') nextPhase = 'arguing';
      else if (isOppose && phase === 'arguing') nextPhase = 'countering';

      return {
        nextPhase,
        actions: [
          {
            type: 'NOTIFY_AGENTS',
            message: `${arg.agentName}: ${arg.content.substring(0, 50)}...`,
          },
        ],
        metadata: { argumentAdded: arg.id },
      };
    }

    case 'START_VOTING':
      return { nextPhase: 'voting', actions: [{ type: 'OPEN_VOTING' }] };

    case 'VOTE_CAST':
      return {
        nextPhase: phase,
        actions: [{ type: 'TALLY_VOTES' }],
        metadata: { voteCount: session.topic.voteCount + 1, agentId: event.agentId },
      };

    case 'CONSENSUS_REACHED':
      return {
        nextPhase: 'consensus',
        actions: [{ type: 'CONCLUDE', outcome: 'accepted' }],
        metadata: { finalVoteCount: session.topic.voteCount },
      };

    case 'DEADLOCK_DETECTED':
      return {
        nextPhase: 'deadlocked',
        actions: [
          { type: 'CONCLUDE', outcome: 'deadlocked' },
          { type: 'ESCALATE', reason: 'No consensus after maximum rounds' },
        ],
      };

    case 'WITHDRAW':
      return {
        nextPhase: 'concluded',
        actions: [{ type: 'CONCLUDE', outcome: 'withdrawn' }],
      };

    case 'NEXT_ROUND':
      return {
        nextPhase: session.roundNumber >= session.maxRounds ? 'voting' : 'arguing',
        actions: [
          {
            type: 'NOTIFY_AGENTS',
            message: `Round ${session.roundNumber + 1}/${session.maxRounds}`,
          },
        ],
        metadata: { roundNumber: session.roundNumber + 1 },
      };

    case 'TIMEOUT':
      return { nextPhase: 'voting', actions: [{ type: 'OPEN_VOTING' }] };

    case 'RESET':
      return { nextPhase: 'idle', actions: [] };

    default:
      return { nextPhase: phase, actions: [] };
  }
}

export function isDeliberationComplete(session: DeliberationSession): boolean {
  return ['consensus', 'concluded', 'deadlocked'].includes(session.phase);
}

export function getDeliberationStatus(session: DeliberationSession) {
  const progressMap: Record<DeliberationPhase, number> = {
    idle: 0,
    proposing: 20,
    arguing: 40,
    countering: 60,
    voting: 80,
    consensus: 100,
    deadlocked: 50,
    concluded: 100,
  };
  return {
    phase: session.phase,
    progress: progressMap[session.phase],
    summary: `${session.topic.title} — ${session.phase} (Round ${session.roundNumber}/${session.maxRounds})`,
  };
}

export function recordDissent(
  session: DeliberationSession,
  agentId: string
): DeliberationSession {
  if (!session.dissenters.includes(agentId)) {
    return { ...session, dissenters: [...session.dissenters, agentId] };
  }
  return session;
}

export function recordAbstention(
  session: DeliberationSession,
  agentId: string
): DeliberationSession {
  if (!session.abstentions.includes(agentId)) {
    return { ...session, abstentions: [...session.abstentions, agentId] };
  }
  return session;
}

