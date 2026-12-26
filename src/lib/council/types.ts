// ============================================================================
// AI Council Chamber — Type Definitions
// ============================================================================

export type CouncilorRole =
  | 'Speaker'
  | 'Technocrat'
  | 'Ethicist'
  | 'Pragmatist'
  | 'Skeptic'
  | 'Sentinel'
  | 'Economist'
  | 'Legal'
  | 'UserAdvocate'
  | 'Researcher'
  | 'Optimizer'
  | 'Innovator';

export type DeliberationPhase =
  | 'opening'
  | 'debate_round_1'
  | 'debate_round_2'
  | 'debate_round_3'
  | 'refinement'
  | 'voting'
  | 'resolution'
  | 'closed';

export type VoteChoice =
  | 'YES'
  | 'YES_CONDITIONAL'
  | 'ABSTAIN'
  | 'NO_CONDITIONAL'
  | 'NO_HARD';

export type DecisionOutcome =
  | 'APPROVED'
  | 'APPROVED_CONDITIONAL'
  | 'DEFERRED'
  | 'REJECTED'
  | 'VETOED';

export type StanceValue = 'support' | 'conditional' | 'neutral' | 'oppose';

export type ArgumentKind =
  | 'opening'
  | 'rebuttal'
  | 'evidence'
  | 'question'
  | 'compromise'
  | 'synthesis';

export interface Personality {
  openness: number;
  conscientiousness: number;
  agreeableness: number;
  neuroticism: number;
  assertiveness: number;
}

export interface CouncilorConfig {
  id: string;
  role: CouncilorRole;
  name: string;
  emoji: string;
  model: string;
  color: string;
  personality: Personality;
  expertise: string[];
  votingWeight: number;
  isActive: boolean;
  isSpecialist?: boolean;
  hasVetoPower?: boolean;
  avatarUrl?: string;
}

export interface Councilor {
  id: string;
  role: CouncilorRole;
  name: string;
  emoji: string;
  model: string;
  color?: string;
  votingWeight?: number;
  expertise?: string[];
  isSpecialist?: boolean;
  hasVetoPower?: boolean;
  sessionId?: string;
  isActive: boolean;
  isSpeaking: boolean;
  confidence: number;
  stance: StanceValue;
}

export interface EvidenceItem {
  id: string;
  title: string;
  type: 'document' | 'data' | 'code' | 'image' | 'link';
  url?: string;
  content?: string;
  metricBadge?: string;
  submittedBy?: string;
  timestamp: number;
}

export interface ArgumentTokenUsage {
  input: number;
  output: number;
  costUsd: number;
}

export interface Argument {
  id: string;
  councilorId: string;
  phase: DeliberationPhase;
  content: string;
  type: ArgumentKind;
  /** Target councilor ID for cross-councilor rebuttals, questions, or synthesis */
  targetCouncilorId?: string;
  references?: string[];
  stance?: StanceValue;
  confidence?: number;
  tokens?: ArgumentTokenUsage;
  timestamp: number;
}

export interface Vote {
  id: string;
  councilorId: string;
  councilorRole?: CouncilorRole;
  choice: VoteChoice;
  reasoning: string;
  conditions?: string[];
  timestamp: number;
  weight: number;
}

export interface StanceSnapshot {
  phase: DeliberationPhase;
  stance: StanceValue;
  confidence: number;
  reason?: string;
  timestamp: number;
}

export interface StanceShift {
  councilorId: string;
  councilorName: string;
  role: CouncilorRole;
  emoji: string;
  fromPhase: DeliberationPhase;
  toPhase: DeliberationPhase;
  fromStance: StanceValue;
  toStance: StanceValue;
  confidenceDelta: number;
  triggerArgumentId?: string;
  summary: string;
}

export interface CouncilorRoundTokens {
  councilorId: string;
  councilorName: string;
  role: CouncilorRole;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
}

export interface RoundTokenUsage {
  phase: DeliberationPhase;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  turnCount: number;
  byCouncilor: Record<string, CouncilorRoundTokens>;
}

export interface DeliberationTelemetry {
  rounds: RoundTokenUsage[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  avgRoundLatencyMs: number;
}

export interface DissentRecord {
  councilorId: string;
  councilorName: string;
  role: CouncilorRole;
  emoji: string;
  choice: VoteChoice;
  weight: number;
  isVeto: boolean;
  coreObjection: string;
  conditionsToFlip: string[];
  supportingArgumentIds: string[];
}

export interface DissentSummary {
  hasDissent: boolean;
  hasHardVeto: boolean;
  vetoedBy: CouncilorRole[];
  dissentCount: number;
  conditionalCount: number;
  records: DissentRecord[];
  headline: string;
  mitigationConditions: string[];
}

export interface DeliberationOutcome {
  decision: DecisionOutcome;
  summary: string;
  conditions?: string[];
  nextSteps?: string[];
  dissentSummary?: DissentSummary;
  approvalPercentage?: number;
  weightedScore?: number;
}

export interface Deliberation {
  id: string;
  presetId?: string;
  topic: string;
  context?: string;
  category?: 'architecture' | 'release' | 'routing' | 'security' | 'custom';
  phase: DeliberationPhase;
  status: 'active' | 'completed' | 'cancelled';
  activeSpeakerId?: string;
  councilors: Councilor[];
  arguments: Argument[];
  votes: Vote[];
  evidence: EvidenceItem[];
  stanceHistory?: Record<string, StanceSnapshot[]>;
  stanceShifts?: StanceShift[];
  telemetry?: DeliberationTelemetry;
  consensusConfig?: ConsensusConfig;
  consensus: number;
  outcome?: DeliberationOutcome;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
}

export interface ConsensusConfig {
  threshold: number;
  vetoPower: string[];
  quorum: number;
  timeout: number;
}

export interface DeliberationPreset {
  id: string;
  shortLabel: string;
  title: string;
  category: 'architecture' | 'release' | 'routing' | 'security';
  badge: string;
  context: string;
  activeCouncilorIds: string[];
  expectedOutcome: DecisionOutcome;
}

