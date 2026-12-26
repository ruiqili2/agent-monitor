// ============================================================================
// AI Council Chamber — Barrel Exports
// ============================================================================

export * from './types';
export * from './config';
export * from './presets';
export {
  VOTE_CHOICE_FACTORS,
  VOTE_CHOICE_META,
  DECISION_OUTCOME_META,
  resolveCouncilorWeight,
  evaluateCouncilConsensus,
  extractDissentSummary,
  type VetoDetail,
  type CouncilConsensusEvaluation,
} from '../consensus';
export {
  COUNCIL_PRESETS,
  choiceToStance,
  getNextCouncilPhase,
  computeStanceShifts,
  computeDeliberationTelemetry,
  getPresetBlueprint,
  createPresetDeliberation,
  createCustomDeliberation,
  recalculateDeliberationState,
  advanceDeliberationRound,
  jumpToDeliberationPhase,
  castCouncilVote,
  submitCouncilArgument,
  toggleSpecialistCouncilor,
} from '../deliberation';
