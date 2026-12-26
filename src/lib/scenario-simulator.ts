// ============================================================================
// Multi-Agent Workflow Scenario Simulator
// Deterministic step-based simulator with 4 realistic multi-agent presets,
// realistic token/context/tool telemetry, handoff streams, and playback state.
// ============================================================================

import type {
  ActivityEvent,
  AgentAvatar,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
  SystemStats,
  TokenUsage,
} from './types';
import { behaviorToOfficeState, isActiveBehavior } from './state-mapper';
import {
  buildWorkflowTopology,
  type HandoffEvent,
  type WorkflowPattern,
  type WorkflowStage,
  type WorkflowTopology,
} from './workflow-graph';

// ---------------------------------------------------------------------------
// Public Types & Constants
// ---------------------------------------------------------------------------

export type ScenarioPresetId =
  | 'pr-swarm'
  | 'deep-research'
  | 'incident-warroom'
  | 'hybrid-fleet';

export type PlaybackSpeed = 0.5 | 1 | 2;

export const PLAYBACK_SPEEDS: readonly PlaybackSpeed[] = [0.5, 1, 2] as const;

export const DEFAULT_SCENARIO_PRESET: ScenarioPresetId = 'pr-swarm';

export interface ScenarioPresetMeta {
  id: ScenarioPresetId;
  name: string;
  shortName: string;
  emoji: string;
  description: string;
  expectedPattern: WorkflowPattern;
  totalSteps: number;
  tags: string[];
}

export interface ScenarioState {
  presetId: ScenarioPresetId;
  preset: ScenarioPresetMeta;
  tick: number;
  stepIndex: number;
  totalSteps: number;
  loopCount: number;
  stepTitle: string;
  stepDescription: string;
  paused: boolean;
  speed: PlaybackSpeed;
  baseTimestamp: number;
  currentTimestamp: number;
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  events: ActivityEvent[];
  handoffs: HandoffEvent[];
  systemStats: SystemStats;
  topology: WorkflowTopology;
}

export interface CreateScenarioOptions {
  paused?: boolean;
  speed?: PlaybackSpeed;
  now?: number;
  initialStep?: number;
}

export interface AdvanceScenarioOptions {
  /** Advance even when `state.paused` is true (used by manual Step button). */
  force?: boolean;
  /** Number of deterministic ticks to advance (default: 1). */
  steps?: number;
  /** Explicit timestamp override for deterministic tests. */
  now?: number;
}

export type ScenarioPlaybackAction =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'toggle_pause' }
  | { type: 'set_speed'; speed: PlaybackSpeed }
  | { type: 'step'; now?: number }
  | { type: 'reset'; now?: number }
  | { type: 'select_preset'; presetId: ScenarioPresetId; now?: number };

export const SCENARIO_PRESETS: readonly ScenarioPresetMeta[] = [
  {
    id: 'pr-swarm',
    name: 'Full-Stack Feature Swarm',
    shortName: 'PR Swarm',
    emoji: '🐝',
    description:
      'Lead Coordinator decomposes feature into API, UI & DB subagents, followed by Test Verifier, Security Reviewer & final synthesis.',
    expectedPattern: 'parallel_fanout',
    totalSteps: 7,
    tags: ['3x Fan-Out', 'Verifier Gate', 'Security Audit'],
  },
  {
    id: 'deep-research',
    name: 'Parallel Research & Synthesis Pipeline',
    shortName: 'Deep Research',
    emoji: '🔬',
    description:
      'Lead Researcher dispatches 4 concurrent Web, Paper, Code & Benchmark scouts, then Fact-Checker and Executive Synthesizer.',
    expectedPattern: 'parallel_fanout',
    totalSteps: 7,
    tags: ['4x Scouts', 'Citation Check', 'Briefing'],
  },
  {
    id: 'incident-warroom',
    name: 'Production Incident War-Room',
    shortName: 'Incident War-Room',
    emoji: '🚨',
    description:
      'Incident Commander coordinates Log Hound, Repro Runner & Root-Cause Debugger (with error escalation & retry) into Hotfix Deployer.',
    expectedPattern: 'review_loop',
    totalSteps: 7,
    tags: ['Error Retry', 'Root Cause', 'Canary Hotfix'],
  },
  {
    id: 'hybrid-fleet',
    name: 'Cloud + Local Multi-Model Fleet',
    shortName: 'Hybrid Fleet',
    emoji: '⚡',
    description:
      'Claude Opus Planner orchestrates GPT Codex Implementers alongside a Local Router driving Qwen & Ollama fast batch indexers.',
    expectedPattern: 'hierarchical_swarm',
    totalSteps: 7,
    tags: ['Depth-2 Swarm', 'Cloud + Ollama', 'High Throughput'],
  },
] as const;

export const SCENARIO_PRESET_MAP: Record<ScenarioPresetId, ScenarioPresetMeta> = {
  'pr-swarm': SCENARIO_PRESETS[0],
  'deep-research': SCENARIO_PRESETS[1],
  'incident-warroom': SCENARIO_PRESETS[2],
  'hybrid-fleet': SCENARIO_PRESETS[3],
};

// ---------------------------------------------------------------------------
// Internal Blueprint Definitions
// ---------------------------------------------------------------------------

interface AgentActorSpec {
  id: string;
  name: string;
  emoji: string;
  color: string;
  avatar: AgentAvatar;
  model: string;
  modelProvider: string;
  sessionKey: string;
  parentId: string | null;
  parentSessionKey: string | null;
  rootId: string;
  depth: number;
  maxContextTokens: number;
  reasoningLevel?: string;
  roleTitle: string;
  spawnAtStep: number;
}

interface ActorStepFrame {
  behavior: AgentBehavior;
  toolName?: string | null;
  toolPhase?: string | null;
  taskTitle?: string | null;
  statusSummary: string;
  lastMessagePreview?: string;
  inputTokens: number;
  outputTokens: number;
  contextTokens: number;
  completedTasks: number;
  failedTasks?: number;
}

interface EmittedHandoffSpec {
  kind: HandoffEvent['kind'];
  fromId: string;
  toId: string;
  summary: string;
  promptPreview?: string;
  toolName?: string | null;
  tokensDelta?: number;
  stage?: WorkflowStage;
  edgeStatus?: HandoffEvent['edgeStatus'];
}

interface EmittedEventSpec {
  agentId: string;
  type: ActivityEvent['type'];
  message: string;
}

interface ScenarioStepBlueprint {
  title: string;
  description: string;
  frames: Record<string, ActorStepFrame>;
  handoffs: EmittedHandoffSpec[];
  events: EmittedEventSpec[];
}

interface ScenarioBlueprint {
  meta: ScenarioPresetMeta;
  actors: AgentActorSpec[];
  steps: ScenarioStepBlueprint[];
}

// ---------------------------------------------------------------------------
// Preset 1: pr-swarm (Full-Stack Feature Swarm)
// ---------------------------------------------------------------------------

const PR_SWARM_BLUEPRINT: ScenarioBlueprint = {
  meta: SCENARIO_PRESET_MAP['pr-swarm'],
  actors: [
    {
      id: 'swarm-lead',
      name: 'Lead Coordinator',
      emoji: '🧭',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:swarm-lead:main',
      parentId: null,
      parentSessionKey: null,
      rootId: 'swarm-lead',
      depth: 0,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'Feature Architecture & Orchestration',
      spawnAtStep: 0,
    },
    {
      id: 'api-architect',
      name: 'API Architect',
      emoji: '🔌',
      color: '#66BB6A',
      avatar: 'hoodie',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:swarm-lead:subagent:api-architect',
      parentId: 'swarm-lead',
      parentSessionKey: 'agent:swarm-lead:main',
      rootId: 'swarm-lead',
      depth: 1,
      maxContextTokens: 128000,
      reasoningLevel: 'medium',
      roleTitle: 'REST & Webhook Contract Implementation',
      spawnAtStep: 1,
    },
    {
      id: 'ui-builder',
      name: 'UI Builder',
      emoji: '🎨',
      color: '#AB47BC',
      avatar: 'casual',
      model: 'claude-sonnet-4-5',
      modelProvider: 'anthropic',
      sessionKey: 'agent:swarm-lead:subagent:ui-builder',
      parentId: 'swarm-lead',
      parentSessionKey: 'agent:swarm-lead:main',
      rootId: 'swarm-lead',
      depth: 1,
      maxContextTokens: 200000,
      reasoningLevel: 'medium',
      roleTitle: 'Interactive Topology & Telemetry Views',
      spawnAtStep: 1,
    },
    {
      id: 'db-migrator',
      name: 'DB Migrator',
      emoji: '🗄️',
      color: '#FFCA28',
      avatar: 'robot',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:swarm-lead:subagent:db-migrator',
      parentId: 'swarm-lead',
      parentSessionKey: 'agent:swarm-lead:main',
      rootId: 'swarm-lead',
      depth: 1,
      maxContextTokens: 128000,
      reasoningLevel: 'medium',
      roleTitle: 'Zero-Downtime Schema & Index Migration',
      spawnAtStep: 1,
    },
    {
      id: 'test-verifier',
      name: 'Test Verifier',
      emoji: '🧪',
      color: '#26C6DA',
      avatar: 'suit',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:swarm-lead:subagent:test-verifier',
      parentId: 'swarm-lead',
      parentSessionKey: 'agent:swarm-lead:main',
      rootId: 'swarm-lead',
      depth: 1,
      maxContextTokens: 128000,
      reasoningLevel: 'high',
      roleTitle: 'Integration & Contract Test Verification',
      spawnAtStep: 4,
    },
    {
      id: 'security-reviewer',
      name: 'Security Reviewer',
      emoji: '🛡️',
      color: '#FF7043',
      avatar: 'wizard',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:swarm-lead:subagent:security-reviewer',
      parentId: 'swarm-lead',
      parentSessionKey: 'agent:swarm-lead:main',
      rootId: 'swarm-lead',
      depth: 1,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'OWASP, AuthZ & SQL Injection Audit',
      spawnAtStep: 5,
    },
  ],
  steps: [
    {
      title: 'Architecture Decomposition',
      description: 'Lead Coordinator analyzes repository contracts and decomposes feature into 3 isolated workstreams.',
      frames: {
        'swarm-lead': {
          behavior: 'thinking',
          toolName: 'read_codebase_graph',
          toolPhase: 'analyzing',
          taskTitle: 'Decompose RBAC audit-trail feature into parallel tracks',
          statusSummary: 'Agent analyzing module boundaries and drafting subagent contracts',
          lastMessagePreview: 'Identified 3 independent tracks: API routes, React views, and SQL migrations.',
          inputTokens: 8400,
          outputTokens: 2100,
          contextTokens: 18500,
          completedTasks: 0,
        },
      },
      handoffs: [],
      events: [
        {
          agentId: 'swarm-lead',
          type: 'task_start',
          message: 'Planning full-stack RBAC audit feature decomposition across API, UI, and DB layers',
        },
      ],
    },
    {
      title: 'Parallel Subagent Dispatch',
      description: 'Lead Coordinator spawns API Architect, UI Builder, and DB Migrator with strict file ownership.',
      frames: {
        'swarm-lead': {
          behavior: 'meeting',
          toolName: 'spawn_subagents',
          toolPhase: 'dispatching',
          taskTitle: 'Dispatching 3 specialist subagents',
          statusSummary: 'Agent dispatching scoped prompts to 3 parallel subagents',
          lastMessagePreview: 'Spawned API Architect, UI Builder, and DB Migrator with non-overlapping paths.',
          inputTokens: 12600,
          outputTokens: 4300,
          contextTokens: 26400,
          completedTasks: 1,
        },
        'api-architect': {
          behavior: 'receiving_task',
          toolName: 'load_spec',
          toolPhase: 'initializing',
          taskTitle: 'Implement /api/audit-events endpoints & Zod schemas',
          statusSummary: 'Subagent receiving API specification from Lead Coordinator',
          lastMessagePreview: 'Received OpenAPI contract and cursor pagination spec.',
          inputTokens: 3200,
          outputTokens: 450,
          contextTokens: 8200,
          completedTasks: 0,
        },
        'ui-builder': {
          behavior: 'receiving_task',
          toolName: 'load_spec',
          toolPhase: 'initializing',
          taskTitle: 'Build AuditStreamTable & filter controls',
          statusSummary: 'Subagent receiving UI component wireframes and theme tokens',
          lastMessagePreview: 'Received component props contract and 4-theme token map.',
          inputTokens: 3500,
          outputTokens: 520,
          contextTokens: 9100,
          completedTasks: 0,
        },
        'db-migrator': {
          behavior: 'receiving_task',
          toolName: 'load_spec',
          toolPhase: 'initializing',
          taskTitle: 'Create 0042_audit_log_indexes migration',
          statusSummary: 'Subagent receiving Postgres partitioning & index requirements',
          lastMessagePreview: 'Received composite index spec for (org_id, created_at DESC).',
          inputTokens: 2900,
          outputTokens: 380,
          contextTokens: 7400,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'swarm-lead',
          toId: 'api-architect',
          summary: 'Spawned API Architect for /api/audit-events route & cursor pagination',
          promptPreview: 'Own src/app/api/audit/**; expose typed cursor pagination + rate-limit headers.',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'swarm-lead',
          toId: 'ui-builder',
          summary: 'Spawned UI Builder for AuditStreamTable & filter drawer',
          promptPreview: 'Own src/components/audit/**; support Midnight, Void, Cozy, Cyberpunk themes.',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'swarm-lead',
          toId: 'db-migrator',
          summary: 'Spawned DB Migrator for concurrent composite index migration',
          promptPreview: 'Own db/migrations/0042_audit.sql; ensure CREATE INDEX CONCURRENTLY.',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'swarm-lead',
          type: 'message',
          message: 'Dispatched 3 concurrent subagents: API Architect, UI Builder, DB Migrator',
        },
      ],
    },
    {
      title: '3x Concurrent Implementation',
      description: 'All three implementation subagents execute tool calls concurrently in isolated workspaces.',
      frames: {
        'swarm-lead': {
          behavior: 'working',
          toolName: 'monitor_barrier',
          toolPhase: 'watching',
          taskTitle: 'Monitoring 3 active implementation subagents',
          statusSummary: 'Agent tracking 3 parallel implementation streams',
          inputTokens: 15200,
          outputTokens: 4900,
          contextTokens: 31200,
          completedTasks: 1,
        },
        'api-architect': {
          behavior: 'working',
          toolName: 'edit_file',
          toolPhase: 'applying',
          taskTitle: 'Writing cursor-paginated /api/audit-events handler',
          statusSummary: 'Subagent running edit_file (Applying)',
          lastMessagePreview: 'Implemented HMAC webhook signature check and cursor serializer.',
          inputTokens: 14800,
          outputTokens: 6200,
          contextTokens: 34500,
          completedTasks: 0,
        },
        'ui-builder': {
          behavior: 'working',
          toolName: 'edit_file',
          toolPhase: 'applying',
          taskTitle: 'Building virtualized AuditStreamTable & diff drawer',
          statusSummary: 'Subagent running edit_file (Applying)',
          lastMessagePreview: 'Wired keyboard navigation and live SSE badge pulse.',
          inputTokens: 18400,
          outputTokens: 8900,
          contextTokens: 46200,
          completedTasks: 0,
        },
        'db-migrator': {
          behavior: 'working',
          toolName: 'postgres_explain',
          toolPhase: 'benchmarking',
          taskTitle: 'Benchmarking composite index scan latency',
          statusSummary: 'Subagent running postgres_explain (Benchmarking)',
          lastMessagePreview: 'Index scan reduced p99 query cost from 48ms to 1.9ms.',
          inputTokens: 11200,
          outputTokens: 4100,
          contextTokens: 24800,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'delegation',
          fromId: 'swarm-lead',
          toId: 'ui-builder',
          summary: 'Shared finalized Zod event schema from API Architect with UI Builder',
          toolName: 'edit_file',
          tokensDelta: 8900,
          stage: 'execute',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'api-architect',
          type: 'tool_call',
          message: 'edit_file("src/app/api/audit/route.ts") — added cursor pagination',
        },
        {
          agentId: 'db-migrator',
          type: 'tool_call',
          message: 'postgres_explain("SELECT * FROM audit_events WHERE org_id = $1") -> 1.9ms',
        },
      ],
    },
    {
      title: 'Barrier Convergence & Straggler Join',
      description: 'API Architect and DB Migrator complete and wait at barrier while UI Builder finalizes responsive layout.',
      frames: {
        'swarm-lead': {
          behavior: 'thinking',
          toolName: 'await_barrier',
          toolPhase: '2/3 ready',
          taskTitle: 'Waiting for UI Builder to join implementation barrier',
          statusSummary: 'Agent holding join barrier (2/3 subagents ready)',
          inputTokens: 18900,
          outputTokens: 5600,
          contextTokens: 38400,
          completedTasks: 1,
        },
        'api-architect': {
          behavior: 'idle',
          toolName: null,
          toolPhase: null,
          taskTitle: null,
          statusSummary: 'Subagent finished API endpoints; waiting at barrier',
          lastMessagePreview: 'API routes & typed client SDK exported cleanly.',
          inputTokens: 19400,
          outputTokens: 8400,
          contextTokens: 41200,
          completedTasks: 1,
        },
        'ui-builder': {
          behavior: 'working',
          toolName: 'tsc_typecheck',
          toolPhase: 'verifying',
          taskTitle: 'Resolving strict TypeScript props on filter pills',
          statusSummary: 'Subagent running tsc_typecheck (Verifying)',
          lastMessagePreview: 'Finalizing responsive mobile drawer & aria-live announcements.',
          inputTokens: 29600,
          outputTokens: 13400,
          contextTokens: 164000,
          completedTasks: 0,
        },
        'db-migrator': {
          behavior: 'idle',
          toolName: null,
          toolPhase: null,
          taskTitle: null,
          statusSummary: 'Subagent finished SQL migration; waiting at barrier',
          lastMessagePreview: 'Migration 0042 reversible rollback verified.',
          inputTokens: 14100,
          outputTokens: 5300,
          contextTokens: 29800,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'api-architect',
          toId: 'swarm-lead',
          summary: 'API Architect delivered /api/audit-events + OpenAPI schema (27.8k tok)',
          tokensDelta: 27800,
          stage: 'execute',
          edgeStatus: 'waiting_barrier',
        },
        {
          kind: 'barrier_wait',
          fromId: 'db-migrator',
          toId: 'swarm-lead',
          summary: 'DB Migrator completed 0042_audit_log_indexes; holding at join barrier',
          tokensDelta: 19400,
          stage: 'execute',
          edgeStatus: 'waiting_barrier',
        },
      ],
      events: [
        {
          agentId: 'api-architect',
          type: 'task_complete',
          message: 'Completed /api/audit-events handler & schema validation',
        },
        {
          agentId: 'db-migrator',
          type: 'task_complete',
          message: 'Completed zero-downtime SQL migration 0042_audit_log_indexes',
        },
      ],
    },
    {
      title: 'Automated Test Verification Gate',
      description: 'Implementation barrier completes; Lead Coordinator spawns Test Verifier to run unit & E2E suites.',
      frames: {
        'swarm-lead': {
          behavior: 'thinking',
          toolName: 'coordinate_qa',
          toolPhase: 'gating',
          taskTitle: 'Reviewing integration test coverage across merged diff',
          statusSummary: 'Agent gating PR on Test Verifier execution',
          inputTokens: 24500,
          outputTokens: 7100,
          contextTokens: 48900,
          completedTasks: 2,
        },
        'api-architect': {
          behavior: 'idle',
          statusSummary: 'Standing by after implementation handoff',
          inputTokens: 19400,
          outputTokens: 8400,
          contextTokens: 41200,
          completedTasks: 1,
        },
        'ui-builder': {
          behavior: 'idle',
          statusSummary: 'Completed UI components; standing by for test results',
          lastMessagePreview: 'UI components passed strict tsc check.',
          inputTokens: 32800,
          outputTokens: 15100,
          contextTokens: 72000,
          completedTasks: 1,
        },
        'db-migrator': {
          behavior: 'idle',
          statusSummary: 'Standing by after migration handoff',
          inputTokens: 14100,
          outputTokens: 5300,
          contextTokens: 29800,
          completedTasks: 1,
        },
        'test-verifier': {
          behavior: 'debugging',
          toolName: 'vitest_suite',
          toolPhase: 'running 48 tests',
          taskTitle: 'Run API + UI + migration integration suite',
          statusSummary: 'Subagent running vitest_suite (Running 48 Tests)',
          lastMessagePreview: '48/48 assertions passing across pagination, filter state, and index rollback.',
          inputTokens: 16200,
          outputTokens: 5400,
          contextTokens: 38200,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'ui-builder',
          toId: 'swarm-lead',
          summary: 'All 3 implementation subagents joined barrier (95.1k combined tokens)',
          tokensDelta: 47900,
          stage: 'verify',
          edgeStatus: 'completed',
        },
        {
          kind: 'spawn',
          fromId: 'swarm-lead',
          toId: 'test-verifier',
          summary: 'Spawned Test Verifier to validate cross-layer API + UI + DB integration',
          promptPreview: 'Execute vitest integration & boundary pagination edge-case checks.',
          toolName: 'vitest_suite',
          stage: 'verify',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'ui-builder',
          type: 'task_complete',
          message: 'Completed AuditStreamTable UI & theme accessibility checks',
        },
        {
          agentId: 'test-verifier',
          type: 'tool_call',
          message: 'vitest_suite("src/__tests__/audit-integration.test.ts") — 48 passed',
        },
      ],
    },
    {
      title: 'Security & AuthZ Review Gate',
      description: 'Test Verifier passes 100%; Security Reviewer audits tenant isolation, RBAC guards, and SQL parameterization.',
      frames: {
        'swarm-lead': {
          behavior: 'thinking',
          toolName: 'security_gate',
          toolPhase: 'awaiting sign-off',
          taskTitle: 'Awaiting Security Reviewer sign-off',
          statusSummary: 'Agent awaiting OWASP & tenant isolation audit',
          inputTokens: 28400,
          outputTokens: 8200,
          contextTokens: 56200,
          completedTasks: 3,
        },
        'api-architect': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 19400,
          outputTokens: 8400,
          contextTokens: 41200,
          completedTasks: 1,
        },
        'ui-builder': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 32800,
          outputTokens: 15100,
          contextTokens: 72000,
          completedTasks: 1,
        },
        'db-migrator': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 14100,
          outputTokens: 5300,
          contextTokens: 29800,
          completedTasks: 1,
        },
        'test-verifier': {
          behavior: 'idle',
          statusSummary: '48/48 integration tests verified green',
          inputTokens: 18900,
          outputTokens: 6300,
          contextTokens: 42100,
          completedTasks: 1,
        },
        'security-reviewer': {
          behavior: 'researching',
          toolName: 'semgrep_audit',
          toolPhase: 'scanning diff',
          taskTitle: 'Audit cross-tenant RBAC & SQL injection vectors',
          statusSummary: 'Subagent running semgrep_audit (Scanning Diff)',
          lastMessagePreview: 'Verified org_id row-level scoping, DOMPurify sanitization, and parameterized queries.',
          inputTokens: 21300,
          outputTokens: 4800,
          contextTokens: 49500,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'test-verifier',
          toId: 'swarm-lead',
          summary: 'Test Verifier reported 48/48 passing specs & zero regressions',
          tokensDelta: 25200,
          stage: 'verify',
          edgeStatus: 'completed',
        },
        {
          kind: 'spawn',
          fromId: 'swarm-lead',
          toId: 'security-reviewer',
          summary: 'Spawned Security Reviewer for OWASP & tenant isolation audit',
          promptPreview: 'Verify strict tenant scoping on /api/audit-events and XSS sanitization.',
          toolName: 'semgrep_audit',
          stage: 'verify',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'test-verifier',
          type: 'task_complete',
          message: 'Integration test suite passed (48 tests, 0 failures)',
        },
        {
          agentId: 'security-reviewer',
          type: 'tool_call',
          message: 'semgrep_audit("--config p/owasp-top-ten") — 0 findings',
        },
      ],
    },
    {
      title: 'Final PR Synthesis & Handoff',
      description: 'Security Reviewer signs off; Lead Coordinator synthesizes unified PR changelog, test evidence, and rollout notes.',
      frames: {
        'swarm-lead': {
          behavior: 'reporting',
          toolName: 'create_pull_request',
          toolPhase: 'publishing',
          taskTitle: 'Synthesizing final PR package & validation summary',
          statusSummary: 'Agent synthesizing 5-subagent deliverables into ready PR',
          lastMessagePreview: 'PR #184 ready: API + UI + DB migration verified with 48 tests & clean security audit.',
          inputTokens: 34800,
          outputTokens: 11600,
          contextTokens: 68400,
          completedTasks: 4,
        },
        'api-architect': {
          behavior: 'idle',
          statusSummary: 'Completed API contract',
          inputTokens: 19400,
          outputTokens: 8400,
          contextTokens: 41200,
          completedTasks: 1,
        },
        'ui-builder': {
          behavior: 'idle',
          statusSummary: 'Completed UI views',
          inputTokens: 32800,
          outputTokens: 15100,
          contextTokens: 72000,
          completedTasks: 1,
        },
        'db-migrator': {
          behavior: 'idle',
          statusSummary: 'Completed SQL migration',
          inputTokens: 14100,
          outputTokens: 5300,
          contextTokens: 29800,
          completedTasks: 1,
        },
        'test-verifier': {
          behavior: 'idle',
          statusSummary: 'Verified 48/48 tests',
          inputTokens: 18900,
          outputTokens: 6300,
          contextTokens: 42100,
          completedTasks: 1,
        },
        'security-reviewer': {
          behavior: 'reporting',
          toolName: null,
          toolPhase: null,
          taskTitle: 'Publishing clean security attestation',
          statusSummary: 'Subagent streaming signed security clearance',
          lastMessagePreview: 'Security review approved: 0 vulnerabilities, strict tenant isolation confirmed.',
          inputTokens: 23600,
          outputTokens: 6100,
          contextTokens: 53000,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'security-reviewer',
          toId: 'swarm-lead',
          summary: 'Security Reviewer approved PR: 0 vulnerabilities across API, UI, and SQL diff',
          tokensDelta: 29700,
          stage: 'synthesize',
          edgeStatus: 'streaming_result',
        },
      ],
      events: [
        {
          agentId: 'security-reviewer',
          type: 'task_complete',
          message: 'Completed OWASP & RBAC security review — approved',
        },
        {
          agentId: 'swarm-lead',
          type: 'task_complete',
          message: 'Synthesized full-stack PR #184 with 5 specialist subagent artifacts',
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Preset 2: deep-research (Parallel Research & Synthesis Pipeline)
// ---------------------------------------------------------------------------

const DEEP_RESEARCH_BLUEPRINT: ScenarioBlueprint = {
  meta: SCENARIO_PRESET_MAP['deep-research'],
  actors: [
    {
      id: 'lead-researcher',
      name: 'Lead Researcher',
      emoji: '🔭',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:lead-researcher:main',
      parentId: null,
      parentSessionKey: null,
      rootId: 'lead-researcher',
      depth: 0,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'Research Framing & Hypothesis Matrix',
      spawnAtStep: 0,
    },
    {
      id: 'web-scout',
      name: 'Web Scout',
      emoji: '🌐',
      color: '#29B6F6',
      avatar: 'casual',
      model: 'gemini-2.5-pro',
      modelProvider: 'google',
      sessionKey: 'agent:lead-researcher:subagent:web-scout',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 200000,
      roleTitle: 'Docs, Release Notes & Ecosystem Blogs',
      spawnAtStep: 1,
    },
    {
      id: 'paper-scout',
      name: 'Paper Scout',
      emoji: '📄',
      color: '#AB47BC',
      avatar: 'wizard',
      model: 'claude-sonnet-4-5',
      modelProvider: 'anthropic',
      sessionKey: 'agent:lead-researcher:subagent:paper-scout',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 200000,
      roleTitle: 'arXiv Multi-Agent Orchestration Literature',
      spawnAtStep: 1,
    },
    {
      id: 'code-scout',
      name: 'Code Scout',
      emoji: '💻',
      color: '#66BB6A',
      avatar: 'hoodie',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:lead-researcher:subagent:code-scout',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 128000,
      roleTitle: 'OSS Framework Repo Architecture Analysis',
      spawnAtStep: 1,
    },
    {
      id: 'bench-scout',
      name: 'Benchmark Scout',
      emoji: '📊',
      color: '#FFCA28',
      avatar: 'robot',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:lead-researcher:subagent:bench-scout',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 128000,
      roleTitle: 'SWE-bench & Latency/Cost Telemetry Mining',
      spawnAtStep: 1,
    },
    {
      id: 'fact-checker',
      name: 'Fact-Checker',
      emoji: '🔍',
      color: '#FF7043',
      avatar: 'suit',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:lead-researcher:subagent:fact-checker',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'Source Verification & Contradiction Audit',
      spawnAtStep: 4,
    },
    {
      id: 'exec-synthesizer',
      name: 'Executive Synthesizer',
      emoji: '📝',
      color: '#26A69A',
      avatar: 'glasses',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:lead-researcher:subagent:exec-synthesizer',
      parentId: 'lead-researcher',
      parentSessionKey: 'agent:lead-researcher:main',
      rootId: 'lead-researcher',
      depth: 1,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'Structured Decision Matrix & Executive Brief',
      spawnAtStep: 5,
    },
  ],
  steps: [
    {
      title: 'Hypothesis & Query Planning',
      description: 'Lead Researcher formulates evaluation taxonomy for multi-agent orchestration topologies.',
      frames: {
        'lead-researcher': {
          behavior: 'thinking',
          toolName: 'draft_taxonomy',
          toolPhase: 'planning',
          taskTitle: 'Formulate 4-axis research rubric on agentic workflows',
          statusSummary: 'Agent structuring research questions across Web, Papers, Code & Benchmarks',
          inputTokens: 7200,
          outputTokens: 2400,
          contextTokens: 14800,
          completedTasks: 0,
        },
      },
      handoffs: [],
      events: [
        {
          agentId: 'lead-researcher',
          type: 'task_start',
          message: 'Defined 4-track investigation: ecosystem docs, arXiv papers, OSS repos, and latency/cost benchmarks',
        },
      ],
    },
    {
      title: '4x Scout Fan-Out Dispatch',
      description: 'Lead Researcher spawns Web, Paper, Code, and Benchmark scouts simultaneously.',
      frames: {
        'lead-researcher': {
          behavior: 'meeting',
          toolName: 'spawn_scouts',
          toolPhase: 'dispatching 4x',
          taskTitle: 'Dispatching 4 parallel domain scouts',
          statusSummary: 'Agent dispatching 4 concurrent research scouts',
          inputTokens: 11800,
          outputTokens: 4600,
          contextTokens: 24200,
          completedTasks: 1,
        },
        'web-scout': {
          behavior: 'receiving_task',
          toolName: 'web_search',
          toolPhase: 'queued',
          taskTitle: 'Survey production multi-agent orchestration postmortems',
          statusSummary: 'Subagent receiving Web Scout query rubric',
          inputTokens: 2400,
          outputTokens: 320,
          contextTokens: 5400,
          completedTasks: 0,
        },
        'paper-scout': {
          behavior: 'receiving_task',
          toolName: 'arxiv_search',
          toolPhase: 'queued',
          taskTitle: 'Extract scaling laws for multi-agent debate vs DAGs',
          statusSummary: 'Subagent receiving arXiv literature queries',
          inputTokens: 2600,
          outputTokens: 390,
          contextTokens: 6100,
          completedTasks: 0,
        },
        'code-scout': {
          behavior: 'receiving_task',
          toolName: 'github_code_search',
          toolPhase: 'queued',
          taskTitle: 'Inspect subagent session protocols in OSS runtimes',
          statusSummary: 'Subagent receiving GitHub repository targets',
          inputTokens: 2500,
          outputTokens: 350,
          contextTokens: 5800,
          completedTasks: 0,
        },
        'bench-scout': {
          behavior: 'receiving_task',
          toolName: 'dataset_query',
          toolPhase: 'queued',
          taskTitle: 'Compare token-per-resolved-task across swarm topologies',
          statusSummary: 'Subagent receiving benchmark evaluation criteria',
          inputTokens: 2300,
          outputTokens: 310,
          contextTokens: 5200,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'web-scout',
          summary: 'Spawned Web Scout for engineering postmortems & vendor docs',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'paper-scout',
          summary: 'Spawned Paper Scout for 2025-2026 arXiv multi-agent topology studies',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'code-scout',
          summary: 'Spawned Code Scout to trace handoff & barrier primitives in OSS repos',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'bench-scout',
          summary: 'Spawned Benchmark Scout to aggregate SWE-bench & GAIA cost/accuracy curves',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'lead-researcher',
          type: 'message',
          message: 'Launched 4 parallel research scouts (Web, Paper, Code, Benchmark)',
        },
      ],
    },
    {
      title: 'Deep Corpus Retrieval',
      description: 'All 4 scouts stream sources, parse PDFs, inspect ASTs, and normalize benchmark tables.',
      frames: {
        'lead-researcher': {
          behavior: 'working',
          toolName: 'collect_evidence',
          toolPhase: 'indexing',
          taskTitle: 'Indexing incoming citations from 4 active scouts',
          statusSummary: 'Agent indexing live evidence clusters',
          inputTokens: 16400,
          outputTokens: 5200,
          contextTokens: 36800,
          completedTasks: 1,
        },
        'web-scout': {
          behavior: 'researching',
          toolName: 'web_fetch',
          toolPhase: 'reading 14 articles',
          taskTitle: 'Extracting failure modes from production swarm case studies',
          statusSummary: 'Subagent running web_fetch (Reading 14 Articles)',
          inputTokens: 28400,
          outputTokens: 6800,
          contextTokens: 64200,
          completedTasks: 0,
        },
        'paper-scout': {
          behavior: 'researching',
          toolName: 'arxiv_pdf_parse',
          toolPhase: 'extracting tables',
          taskTitle: 'Parsing communication overhead bounds across 9 papers',
          statusSummary: 'Subagent running arxiv_pdf_parse (Extracting Tables)',
          inputTokens: 34200,
          outputTokens: 7900,
          contextTokens: 82000,
          completedTasks: 0,
        },
        'code-scout': {
          behavior: 'researching',
          toolName: 'ast_grep',
          toolPhase: 'scanning 6 repos',
          taskTitle: 'Mapping state-machine & cancellation propagation patterns',
          statusSummary: 'Subagent running ast_grep (Scanning 6 Repos)',
          inputTokens: 22600,
          outputTokens: 5900,
          contextTokens: 51000,
          completedTasks: 0,
        },
        'bench-scout': {
          behavior: 'working',
          toolName: 'python_stats',
          toolPhase: 'computing pareto',
          taskTitle: 'Computing Pareto frontier of pass@1 vs token spend',
          statusSummary: 'Subagent running python_stats (Computing Pareto)',
          inputTokens: 19800,
          outputTokens: 6400,
          contextTokens: 44500,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'delegation',
          fromId: 'lead-researcher',
          toId: 'bench-scout',
          summary: 'Requested token-amplification breakdown by fan-out width (k=1..8)',
          toolName: 'python_stats',
          stage: 'execute',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'paper-scout',
          type: 'tool_call',
          message: 'arxiv_pdf_parse("2602.11842v2") — extracted DAG vs mesh scaling table',
        },
        {
          agentId: 'bench-scout',
          type: 'tool_call',
          message: 'python_stats("pareto_frontier.py") — 3-5x fan-out optimal on multi-file tasks',
        },
      ],
    },
    {
      title: 'Evidence Barrier & Straggler Parse',
      description: '3 scouts finish and wait at barrier while Paper Scout completes high-context appendix extraction.',
      frames: {
        'lead-researcher': {
          behavior: 'thinking',
          toolName: 'await_barrier',
          toolPhase: '3/4 scouts done',
          taskTitle: 'Holding evidence barrier for Paper Scout appendix digest',
          statusSummary: 'Agent waiting at barrier (3/4 scouts reported)',
          inputTokens: 24200,
          outputTokens: 6800,
          contextTokens: 58000,
          completedTasks: 1,
        },
        'web-scout': {
          behavior: 'idle',
          statusSummary: 'Finished 14 field reports; waiting at barrier',
          inputTokens: 32100,
          outputTokens: 8400,
          contextTokens: 71000,
          completedTasks: 1,
        },
        'paper-scout': {
          behavior: 'researching',
          toolName: 'arxiv_pdf_parse',
          toolPhase: 'appendix proofs',
          taskTitle: 'Finishing appendix ablation tables',
          statusSummary: 'Subagent running arxiv_pdf_parse (Appendix Proofs)',
          inputTokens: 48600,
          outputTokens: 11200,
          contextTokens: 172000,
          completedTasks: 0,
        },
        'code-scout': {
          behavior: 'idle',
          statusSummary: 'Finished 6 OSS repo traces; waiting at barrier',
          inputTokens: 26400,
          outputTokens: 7300,
          contextTokens: 59000,
          completedTasks: 1,
        },
        'bench-scout': {
          behavior: 'idle',
          statusSummary: 'Finished Pareto tables; waiting at barrier',
          inputTokens: 23100,
          outputTokens: 7800,
          contextTokens: 52000,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'barrier_wait',
          fromId: 'web-scout',
          toId: 'lead-researcher',
          summary: 'Web Scout uploaded 14 annotated case studies; waiting at barrier',
          tokensDelta: 40500,
          stage: 'execute',
          edgeStatus: 'waiting_barrier',
        },
        {
          kind: 'barrier_wait',
          fromId: 'bench-scout',
          toId: 'lead-researcher',
          summary: 'Benchmark Scout uploaded Pareto dataset; waiting for Paper Scout',
          tokensDelta: 30900,
          stage: 'execute',
          edgeStatus: 'waiting_barrier',
        },
      ],
      events: [
        {
          agentId: 'code-scout',
          type: 'task_complete',
          message: 'Completed OSS runtime architecture comparison across 6 repositories',
        },
      ],
    },
    {
      title: 'Cross-Source Fact-Checking',
      description: 'All 4 scouts join barrier; Fact-Checker verifies primary citations, dates, and statistical claims.',
      frames: {
        'lead-researcher': {
          behavior: 'thinking',
          toolName: 'review_citations',
          toolPhase: 'auditing',
          taskTitle: 'Overseeing Fact-Checker verification across 49 citations',
          statusSummary: 'Agent validating scout claims with Fact-Checker',
          inputTokens: 31500,
          outputTokens: 8100,
          contextTokens: 76000,
          completedTasks: 2,
        },
        'web-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 32100,
          outputTokens: 8400,
          contextTokens: 71000,
          completedTasks: 1,
        },
        'paper-scout': {
          behavior: 'idle',
          statusSummary: 'Completed 9-paper synthesis',
          inputTokens: 52400,
          outputTokens: 12900,
          contextTokens: 118000,
          completedTasks: 1,
        },
        'code-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 26400,
          outputTokens: 7300,
          contextTokens: 59000,
          completedTasks: 1,
        },
        'bench-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 23100,
          outputTokens: 7800,
          contextTokens: 52000,
          completedTasks: 1,
        },
        'fact-checker': {
          behavior: 'debugging',
          toolName: 'verify_citations',
          toolPhase: 'checking 49 refs',
          taskTitle: 'Cross-check DOIs, commit SHAs & benchmark sample sizes',
          statusSummary: 'Subagent running verify_citations (Checking 49 Refs)',
          lastMessagePreview: 'Confirmed 47/49 citations; flagged 2 cherry-picked blog numbers for normalization.',
          inputTokens: 29400,
          outputTokens: 6700,
          contextTokens: 84000,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'paper-scout',
          toId: 'lead-researcher',
          summary: 'All 4 domain scouts completed retrieval barrier (170.4k scout tokens)',
          tokensDelta: 65300,
          stage: 'verify',
          edgeStatus: 'completed',
        },
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'fact-checker',
          summary: 'Spawned Fact-Checker to audit 49 citations & reconcile conflicting benchmarks',
          toolName: 'verify_citations',
          stage: 'verify',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'paper-scout',
          type: 'task_complete',
          message: 'Completed arXiv ablation digest (9 papers)',
        },
        {
          agentId: 'fact-checker',
          type: 'tool_call',
          message: 'verify_citations("corpus_49_refs.json") — reconciled 2 sample-size discrepancies',
        },
      ],
    },
    {
      title: 'Executive Brief Drafting',
      description: 'Fact-Checker clears verified corpus; Executive Synthesizer composes decision matrix and architecture recommendations.',
      frames: {
        'lead-researcher': {
          behavior: 'working',
          toolName: 'review_brief',
          toolPhase: 'co-editing',
          taskTitle: 'Co-reviewing executive architecture recommendations',
          statusSummary: 'Agent reviewing Executive Synthesizer draft',
          inputTokens: 36800,
          outputTokens: 9600,
          contextTokens: 89000,
          completedTasks: 3,
        },
        'web-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 32100,
          outputTokens: 8400,
          contextTokens: 71000,
          completedTasks: 1,
        },
        'paper-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 52400,
          outputTokens: 12900,
          contextTokens: 118000,
          completedTasks: 1,
        },
        'code-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 26400,
          outputTokens: 7300,
          contextTokens: 59000,
          completedTasks: 1,
        },
        'bench-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 23100,
          outputTokens: 7800,
          contextTokens: 52000,
          completedTasks: 1,
        },
        'fact-checker': {
          behavior: 'idle',
          statusSummary: '49/49 citations audited & normalized',
          inputTokens: 31800,
          outputTokens: 7400,
          contextTokens: 88000,
          completedTasks: 1,
        },
        'exec-synthesizer': {
          behavior: 'working',
          toolName: 'write_markdown_report',
          toolPhase: 'synthesizing',
          taskTitle: 'Synthesize verified findings into Executive Decision Brief',
          statusSummary: 'Subagent running write_markdown_report (Synthesizing)',
          lastMessagePreview: 'Drafting trade-off matrix: Parallel Fan-Out vs Hierarchical Swarm vs Review Loop.',
          inputTokens: 38200,
          outputTokens: 11400,
          contextTokens: 96000,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'fact-checker',
          toId: 'lead-researcher',
          summary: 'Fact-Checker delivered audited citation table (100% primary source links)',
          tokensDelta: 39200,
          stage: 'verify',
          edgeStatus: 'completed',
        },
        {
          kind: 'spawn',
          fromId: 'lead-researcher',
          toId: 'exec-synthesizer',
          summary: 'Spawned Executive Synthesizer to produce final architecture report',
          toolName: 'write_markdown_report',
          stage: 'synthesize',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'fact-checker',
          type: 'task_complete',
          message: 'Completed citation audit across all 4 scout corpora',
        },
      ],
    },
    {
      title: 'Verified Report Publication',
      description: 'Executive Synthesizer streams completed report back to Lead Researcher for final delivery.',
      frames: {
        'lead-researcher': {
          behavior: 'reporting',
          toolName: null,
          toolPhase: null,
          taskTitle: 'Delivering verified Multi-Agent Architecture Report',
          statusSummary: 'Agent publishing final synthesized research dossier',
          lastMessagePreview: 'Published 18-page verified dossier with 49 citations and interactive Pareto benchmarks.',
          inputTokens: 42900,
          outputTokens: 13800,
          contextTokens: 104000,
          completedTasks: 4,
        },
        'web-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 32100,
          outputTokens: 8400,
          contextTokens: 71000,
          completedTasks: 1,
        },
        'paper-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 52400,
          outputTokens: 12900,
          contextTokens: 118000,
          completedTasks: 1,
        },
        'code-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 26400,
          outputTokens: 7300,
          contextTokens: 59000,
          completedTasks: 1,
        },
        'bench-scout': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 23100,
          outputTokens: 7800,
          contextTokens: 52000,
          completedTasks: 1,
        },
        'fact-checker': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 31800,
          outputTokens: 7400,
          contextTokens: 88000,
          completedTasks: 1,
        },
        'exec-synthesizer': {
          behavior: 'reporting',
          statusSummary: 'Subagent streaming final executive report',
          lastMessagePreview: 'Executive brief finalized with trade-off matrix & citation appendix.',
          inputTokens: 41500,
          outputTokens: 14900,
          contextTokens: 102000,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'exec-synthesizer',
          toId: 'lead-researcher',
          summary: 'Executive Synthesizer delivered final verified briefing (56.4k tok)',
          tokensDelta: 56400,
          stage: 'synthesize',
          edgeStatus: 'streaming_result',
        },
      ],
      events: [
        {
          agentId: 'exec-synthesizer',
          type: 'task_complete',
          message: 'Completed Executive Decision Brief & benchmark synthesis',
        },
        {
          agentId: 'lead-researcher',
          type: 'task_complete',
          message: 'Published final Multi-Agent Research Dossier',
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Preset 3: incident-warroom (Production Incident War-Room)
// ---------------------------------------------------------------------------

const INCIDENT_WARROOM_BLUEPRINT: ScenarioBlueprint = {
  meta: SCENARIO_PRESET_MAP['incident-warroom'],
  actors: [
    {
      id: 'incident-cmd',
      name: 'Incident Commander',
      emoji: '🚨',
      color: '#EF5350',
      avatar: 'suit',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:incident-cmd:main',
      parentId: null,
      parentSessionKey: null,
      rootId: 'incident-cmd',
      depth: 0,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'SEV-1 Triage & Mitigation Command',
      spawnAtStep: 0,
    },
    {
      id: 'log-hound',
      name: 'Log Hound',
      emoji: '🐕',
      color: '#FFCA28',
      avatar: 'dog',
      model: 'gemini-2.5-pro',
      modelProvider: 'google',
      sessionKey: 'agent:incident-cmd:subagent:log-hound',
      parentId: 'incident-cmd',
      parentSessionKey: 'agent:incident-cmd:main',
      rootId: 'incident-cmd',
      depth: 1,
      maxContextTokens: 200000,
      roleTitle: 'OpenTelemetry Trace & Error Spike Correlation',
      spawnAtStep: 1,
    },
    {
      id: 'repro-runner',
      name: 'Repro Runner',
      emoji: '🧪',
      color: '#42A5F5',
      avatar: 'robot',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:incident-cmd:subagent:repro-runner',
      parentId: 'incident-cmd',
      parentSessionKey: 'agent:incident-cmd:main',
      rootId: 'incident-cmd',
      depth: 1,
      maxContextTokens: 128000,
      roleTitle: 'Deterministic Load & Concurrency Reproduction',
      spawnAtStep: 1,
    },
    {
      id: 'root-debugger',
      name: 'Root-Cause Debugger',
      emoji: '🐛',
      color: '#AB47BC',
      avatar: 'hoodie',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:incident-cmd:subagent:root-debugger',
      parentId: 'incident-cmd',
      parentSessionKey: 'agent:incident-cmd:main',
      rootId: 'incident-cmd',
      depth: 1,
      maxContextTokens: 128000,
      reasoningLevel: 'high',
      roleTitle: 'Git Bisect & Connection Pool Deadlock Fix',
      spawnAtStep: 1,
    },
    {
      id: 'hotfix-deployer',
      name: 'Hotfix Deployer',
      emoji: '🚀',
      color: '#26C6DA',
      avatar: 'superhero',
      model: 'claude-sonnet-4-5',
      modelProvider: 'anthropic',
      sessionKey: 'agent:incident-cmd:subagent:hotfix-deployer',
      parentId: 'incident-cmd',
      parentSessionKey: 'agent:incident-cmd:main',
      rootId: 'incident-cmd',
      depth: 1,
      maxContextTokens: 200000,
      roleTitle: 'Canary Rollout & SLO Burn-Rate Verification',
      spawnAtStep: 5,
    },
  ],
  steps: [
    {
      title: 'SEV-1 Alert & Triage Plan',
      description: 'Incident Commander ingests PagerDuty p99 latency spike alert on checkout-service and declares war-room.',
      frames: {
        'incident-cmd': {
          behavior: 'thinking',
          toolName: 'pagerduty_inspect',
          toolPhase: 'triaging SEV-1',
          taskTitle: 'Triage checkout-service HTTP 503 spike (error rate 14.2%)',
          statusSummary: 'Agent triaging SEV-1 alert and scoping diagnostic subagents',
          lastMessagePreview: 'Error spike started 6m after deploy sha-8f31c9a; preparing 3-way war-room.',
          inputTokens: 6800,
          outputTokens: 1900,
          contextTokens: 15200,
          completedTasks: 0,
        },
      },
      handoffs: [],
      events: [
        {
          agentId: 'incident-cmd',
          type: 'error',
          message: 'SEV-1 triggered: checkout-service 503 error rate jumped to 14.2% in us-east',
        },
      ],
    },
    {
      title: 'War-Room Squad Dispatch',
      description: 'Incident Commander dispatches Log Hound, Repro Runner, and Root-Cause Debugger in parallel.',
      frames: {
        'incident-cmd': {
          behavior: 'meeting',
          toolName: 'dispatch_warroom',
          toolPhase: 'spawning 3x',
          taskTitle: 'Assigning telemetry, repro, and bisect tracks',
          statusSummary: 'Agent dispatching 3 diagnostic subagents',
          inputTokens: 10900,
          outputTokens: 3800,
          contextTokens: 23400,
          completedTasks: 1,
        },
        'log-hound': {
          behavior: 'receiving_task',
          toolName: 'kubectl_logs',
          toolPhase: 'connecting',
          taskTitle: 'Correlate OTel spans for 503 pool timeout',
          statusSummary: 'Subagent connecting to OTel & Kubernetes log stream',
          inputTokens: 2800,
          outputTokens: 410,
          contextTokens: 6400,
          completedTasks: 0,
        },
        'repro-runner': {
          behavior: 'receiving_task',
          toolName: 'k6_repro',
          toolPhase: 'provisioning',
          taskTitle: 'Reproduce pool exhaustion in isolated sandbox',
          statusSummary: 'Subagent spinning up ephemeral repro harness',
          inputTokens: 2600,
          outputTokens: 390,
          contextTokens: 6100,
          completedTasks: 0,
        },
        'root-debugger': {
          behavior: 'receiving_task',
          toolName: 'git_bisect',
          toolPhase: 'initializing',
          taskTitle: 'Bisect commits between v2.14.0 and sha-8f31c9a',
          statusSummary: 'Subagent initializing git bisect range',
          inputTokens: 3100,
          outputTokens: 480,
          contextTokens: 7200,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'incident-cmd',
          toId: 'log-hound',
          summary: 'Spawned Log Hound to correlate OTel traces on checkout-service pods',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'incident-cmd',
          toId: 'repro-runner',
          summary: 'Spawned Repro Runner to reproduce concurrency lock under 200 RPS',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'incident-cmd',
          toId: 'root-debugger',
          summary: 'Spawned Root-Cause Debugger to bisect recent DB transaction changes',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'incident-cmd',
          type: 'message',
          message: 'War-room active: Log Hound, Repro Runner, and Root-Cause Debugger deployed',
        },
      ],
    },
    {
      title: 'Live Trace Correlation & Repro',
      description: 'Log Hound isolates leaked advisory locks while Repro Runner triggers the exact deadlock locally.',
      frames: {
        'incident-cmd': {
          behavior: 'working',
          toolName: 'correlate_clues',
          toolPhase: 'tracking',
          taskTitle: 'Synthesizing live telemetry clues across war-room',
          statusSummary: 'Agent routing Log Hound stack traces to Root-Cause Debugger',
          inputTokens: 15800,
          outputTokens: 4900,
          contextTokens: 34200,
          completedTasks: 1,
        },
        'log-hound': {
          behavior: 'researching',
          toolName: 'otel_trace_query',
          toolPhase: 'streaming spans',
          taskTitle: 'Isolating pg_advisory_lock wait chains',
          statusSummary: 'Subagent running otel_trace_query (Streaming Spans)',
          lastMessagePreview: 'Found unclosed transaction when webhook retry throws early.',
          inputTokens: 26400,
          outputTokens: 6100,
          contextTokens: 68000,
          completedTasks: 0,
        },
        'repro-runner': {
          behavior: 'debugging',
          toolName: 'vitest_concurrency',
          toolPhase: 'running 64 workers',
          taskTitle: 'Triggering connection pool starvation with retry burst',
          statusSummary: 'Subagent running vitest_concurrency (Running 64 Workers)',
          lastMessagePreview: 'Reproduced pool deadlock in 1.8s when 20 retries hit concurrently!',
          inputTokens: 17900,
          outputTokens: 5400,
          contextTokens: 42000,
          completedTasks: 0,
        },
        'root-debugger': {
          behavior: 'debugging',
          toolName: 'git_bisect',
          toolPhase: 'testing commit 4/7',
          taskTitle: 'Inspecting src/db/tx-wrapper.ts early return path',
          statusSummary: 'Subagent running git_bisect (Testing Commit 4/7)',
          inputTokens: 19200,
          outputTokens: 6800,
          contextTokens: 47500,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'delegation',
          fromId: 'incident-cmd',
          toId: 'root-debugger',
          summary: 'Forwarded pg_advisory_lock stack trace from Log Hound to Root-Cause Debugger',
          toolName: 'git_bisect',
          stage: 'execute',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'log-hound',
          type: 'tool_call',
          message: 'otel_trace_query("service=checkout status=503") — leaked tx client in retry handler',
        },
        {
          agentId: 'repro-runner',
          type: 'message',
          message: 'Deterministic reproduction achieved: 20 concurrent webhook retries exhaust pool',
        },
      ],
    },
    {
      title: 'Debugger Sandbox Crash & Error Escalation',
      description: 'Root-Cause Debugger hits a local Docker Postgres OOM/deadlock error on candidate patch v1 and escalates.',
      frames: {
        'incident-cmd': {
          behavior: 'thinking',
          toolName: 'handle_escalation',
          toolPhase: 'mitigating',
          taskTitle: 'Handling Root-Cause Debugger sandbox failure & issuing retry directive',
          statusSummary: 'Agent handling subagent error escalation',
          inputTokens: 20400,
          outputTokens: 6300,
          contextTokens: 44100,
          completedTasks: 1,
        },
        'log-hound': {
          behavior: 'idle',
          statusSummary: 'Completed trace correlation; standing by',
          inputTokens: 29800,
          outputTokens: 7200,
          contextTokens: 74000,
          completedTasks: 1,
        },
        'repro-runner': {
          behavior: 'idle',
          statusSummary: 'Repro harness ready to validate candidate patch',
          inputTokens: 20500,
          outputTokens: 6200,
          contextTokens: 46800,
          completedTasks: 1,
        },
        'root-debugger': {
          behavior: 'panicking',
          toolName: 'pg_sandbox_test',
          toolPhase: 'deadlock ECONNRESET',
          taskTitle: 'Candidate patch v1 deadlocked nested release() hook',
          statusSummary: 'Subagent hit an execution error in pg_sandbox_test',
          lastMessagePreview: 'ERROR: client.release() called twice on nested savepoint rollback!',
          inputTokens: 25600,
          outputTokens: 8100,
          contextTokens: 62000,
          completedTasks: 0,
          failedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'error_escalation',
          fromId: 'root-debugger',
          toId: 'incident-cmd',
          summary: 'Patch v1 failed: double client.release() on nested savepoint threw ECONNRESET',
          toolName: 'pg_sandbox_test',
          stage: 'blocked',
          edgeStatus: 'error',
        },
      ],
      events: [
        {
          agentId: 'root-debugger',
          type: 'task_fail',
          message: 'Failed candidate patch v1: double client.release() in nested savepoint error path',
        },
      ],
    },
    {
      title: 'Retry Recovery & Repro Verification',
      description: 'Root-Cause Debugger recovers with idempotent finally-guard patch v2; Repro Runner verifies 0 leaks under 500 RPS.',
      frames: {
        'incident-cmd': {
          behavior: 'working',
          toolName: 'verify_fix',
          toolPhase: 'reviewing v2',
          taskTitle: 'Verifying patch v2 stress-test metrics',
          statusSummary: 'Agent reviewing idempotent release guard & stress results',
          inputTokens: 25100,
          outputTokens: 7900,
          contextTokens: 53800,
          completedTasks: 2,
        },
        'log-hound': {
          behavior: 'idle',
          statusSummary: 'Monitoring live error budget',
          inputTokens: 29800,
          outputTokens: 7200,
          contextTokens: 74000,
          completedTasks: 1,
        },
        'repro-runner': {
          behavior: 'debugging',
          toolName: 'k6_stress_verify',
          toolPhase: '500 RPS · 0 errors',
          taskTitle: 'Stress-testing patch v2 against 500 RPS retry storm',
          statusSummary: 'Subagent running k6_stress_verify (500 RPS · 0 Errors)',
          lastMessagePreview: 'Zero leaked connections across 10,000 simulated retry faults; p99 = 14ms.',
          inputTokens: 26800,
          outputTokens: 8300,
          contextTokens: 58900,
          completedTasks: 1,
        },
        'root-debugger': {
          behavior: 'reviving',
          toolName: 'edit_file',
          toolPhase: 'retry patch v2',
          taskTitle: 'Applied idempotent once-guarded client.release() in try/finally',
          statusSummary: 'Subagent retrying with idempotent release guard (v2)',
          lastMessagePreview: 'Guarded release() with atomic released flag + regression unit test.',
          inputTokens: 31900,
          outputTokens: 10800,
          contextTokens: 74200,
          completedTasks: 1,
          failedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'delegation',
          fromId: 'incident-cmd',
          toId: 'root-debugger',
          summary: 'Retry directive: wrap tx client release in idempotent once-guard & re-verify',
          promptPreview: 'Ensure savepoint rollback never double-releases pooled connection.',
          toolName: 'edit_file',
          stage: 'verify',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'report_back',
          fromId: 'repro-runner',
          toId: 'incident-cmd',
          summary: 'Repro Runner confirmed 0 pool leaks across 10,000 fault-injected requests',
          tokensDelta: 35100,
          stage: 'verify',
          edgeStatus: 'streaming_result',
        },
      ],
      events: [
        {
          agentId: 'root-debugger',
          type: 'state_change',
          message: 'Recovered from sandbox error; patch v2 passed unit regression tests',
        },
        {
          agentId: 'repro-runner',
          type: 'task_complete',
          message: 'Verified patch v2 under 500 RPS retry storm — 0.00% error rate',
        },
      ],
    },
    {
      title: 'Canary Hotfix Deployment',
      description: 'Incident Commander spawns Hotfix Deployer to roll out v2.14.1 canary and monitor live SLO recovery.',
      frames: {
        'incident-cmd': {
          behavior: 'working',
          toolName: 'watch_slo',
          toolPhase: 'canary 25% -> 100%',
          taskTitle: 'Supervising canary promotion to production fleet',
          statusSummary: 'Agent supervising canary rollout with Hotfix Deployer',
          inputTokens: 29800,
          outputTokens: 9400,
          contextTokens: 63200,
          completedTasks: 3,
        },
        'log-hound': {
          behavior: 'idle',
          statusSummary: 'Confirmed 503 rate dropping on canary pods',
          inputTokens: 31200,
          outputTokens: 7800,
          contextTokens: 77000,
          completedTasks: 1,
        },
        'repro-runner': {
          behavior: 'idle',
          statusSummary: 'Completed stress verification',
          inputTokens: 26800,
          outputTokens: 8300,
          contextTokens: 58900,
          completedTasks: 2,
        },
        'root-debugger': {
          behavior: 'idle',
          statusSummary: 'Completed hotfix commit & regression test',
          inputTokens: 33400,
          outputTokens: 11500,
          contextTokens: 77500,
          completedTasks: 1,
          failedTasks: 1,
        },
        'hotfix-deployer': {
          behavior: 'deploying',
          toolName: 'argo_rollouts_promote',
          toolPhase: 'promoting 100%',
          taskTitle: 'Roll out checkout-service v2.14.1 hotfix',
          statusSummary: 'Subagent running argo_rollouts_promote (Promoting 100%)',
          lastMessagePreview: 'Canary 503 rate 0.01%; promoting v2.14.1 across all 24 production pods.',
          inputTokens: 14200,
          outputTokens: 4100,
          contextTokens: 31000,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'incident-cmd',
          toId: 'hotfix-deployer',
          summary: 'Spawned Hotfix Deployer for progressive canary rollout of v2.14.1',
          toolName: 'argo_rollouts_promote',
          stage: 'execute',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'hotfix-deployer',
          type: 'tool_call',
          message: 'argo_rollouts_promote("checkout-service:v2.14.1") — canary healthy, promoting 100%',
        },
      ],
    },
    {
      title: 'All-Clear & Postmortem Synthesis',
      description: 'Hotfix v2.14.1 live at 100%; Incident Commander closes SEV-1 and publishes root-cause timeline.',
      frames: {
        'incident-cmd': {
          behavior: 'reporting',
          toolName: 'publish_postmortem',
          toolPhase: 'finalizing',
          taskTitle: 'Synthesizing SEV-1 root-cause timeline & action items',
          statusSummary: 'Agent publishing SEV-1 resolution & postmortem summary',
          lastMessagePreview: 'SEV-1 resolved in 14m: checkout 503 rate 0.00%, pool utilization steady at 18%.',
          inputTokens: 35600,
          outputTokens: 12400,
          contextTokens: 74500,
          completedTasks: 4,
        },
        'log-hound': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 31200,
          outputTokens: 7800,
          contextTokens: 77000,
          completedTasks: 1,
        },
        'repro-runner': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 26800,
          outputTokens: 8300,
          contextTokens: 58900,
          completedTasks: 2,
        },
        'root-debugger': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 33400,
          outputTokens: 11500,
          contextTokens: 77500,
          completedTasks: 1,
          failedTasks: 1,
        },
        'hotfix-deployer': {
          behavior: 'reporting',
          statusSummary: 'Subagent confirming 24/24 pods healthy on v2.14.1',
          lastMessagePreview: 'All 24 production pods healthy; SLO burn rate back to nominal.',
          inputTokens: 16900,
          outputTokens: 5200,
          contextTokens: 35800,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'hotfix-deployer',
          toId: 'incident-cmd',
          summary: 'Hotfix Deployer confirmed 100% rollout health; SEV-1 war-room barrier complete',
          tokensDelta: 22100,
          stage: 'synthesize',
          edgeStatus: 'completed',
        },
      ],
      events: [
        {
          agentId: 'hotfix-deployer',
          type: 'task_complete',
          message: 'Deployed checkout-service v2.14.1 to 24/24 pods — 0 errors',
        },
        {
          agentId: 'incident-cmd',
          type: 'task_complete',
          message: 'SEV-1 closed — published automated postmortem & regression test suite',
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// Preset 4: hybrid-fleet (Cloud + Local Multi-Model Hierarchical Swarm)
// ---------------------------------------------------------------------------

const HYBRID_FLEET_BLUEPRINT: ScenarioBlueprint = {
  meta: SCENARIO_PRESET_MAP['hybrid-fleet'],
  actors: [
    {
      id: 'opus-planner',
      name: 'Opus Planner',
      emoji: '🧠',
      color: '#4FC3F7',
      avatar: 'glasses',
      model: 'claude-opus-4-6',
      modelProvider: 'anthropic',
      sessionKey: 'agent:opus-planner:main',
      parentId: null,
      parentSessionKey: null,
      rootId: 'opus-planner',
      depth: 0,
      maxContextTokens: 200000,
      reasoningLevel: 'high',
      roleTitle: 'Cloud Strategic Planner & Budget Router',
      spawnAtStep: 0,
    },
    {
      id: 'codex-lead',
      name: 'Codex Refactor Lead',
      emoji: '⚙️',
      color: '#66BB6A',
      avatar: 'hoodie',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:opus-planner:subagent:codex-lead',
      parentId: 'opus-planner',
      parentSessionKey: 'agent:opus-planner:main',
      rootId: 'opus-planner',
      depth: 1,
      maxContextTokens: 128000,
      reasoningLevel: 'high',
      roleTitle: 'Cloud Code Transform Sub-Coordinator',
      spawnAtStep: 1,
    },
    {
      id: 'local-router',
      name: 'Local Batch Router',
      emoji: '🏠',
      color: '#FFCA28',
      avatar: 'robot',
      model: 'qwen3-coder:30b',
      modelProvider: 'ollama',
      sessionKey: 'agent:opus-planner:subagent:local-router',
      parentId: 'opus-planner',
      parentSessionKey: 'agent:opus-planner:main',
      rootId: 'opus-planner',
      depth: 1,
      maxContextTokens: 32768,
      roleTitle: 'Zero-Cost Local GPU Batch Coordinator',
      spawnAtStep: 1,
    },
    {
      id: 'codex-worker-a',
      name: 'Codex Core Patcher',
      emoji: '🔧',
      color: '#26C6DA',
      avatar: 'casual',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:opus-planner:subagent:codex-lead:subagent:codex-worker-a',
      parentId: 'codex-lead',
      parentSessionKey: 'agent:opus-planner:subagent:codex-lead',
      rootId: 'opus-planner',
      depth: 2,
      maxContextTokens: 128000,
      roleTitle: 'AST Call-Site Migration Worker',
      spawnAtStep: 2,
    },
    {
      id: 'codex-worker-b',
      name: 'Codex Test Updater',
      emoji: '🧪',
      color: '#AB47BC',
      avatar: 'suit',
      model: 'gpt-5.3-codex',
      modelProvider: 'openai',
      sessionKey: 'agent:opus-planner:subagent:codex-lead:subagent:codex-worker-b',
      parentId: 'codex-lead',
      parentSessionKey: 'agent:opus-planner:subagent:codex-lead',
      rootId: 'opus-planner',
      depth: 2,
      maxContextTokens: 128000,
      roleTitle: 'Snapshot & Contract Test Worker',
      spawnAtStep: 2,
    },
    {
      id: 'qwen-indexer',
      name: 'Qwen AST Indexer',
      emoji: '⚡',
      color: '#FFA726',
      avatar: 'cat',
      model: 'qwen3-coder:30b',
      modelProvider: 'ollama',
      sessionKey: 'agent:opus-planner:subagent:local-router:subagent:qwen-indexer',
      parentId: 'local-router',
      parentSessionKey: 'agent:opus-planner:subagent:local-router',
      rootId: 'opus-planner',
      depth: 2,
      maxContextTokens: 32768,
      roleTitle: 'Local Fast Symbol Graph Indexer',
      spawnAtStep: 2,
    },
    {
      id: 'ollama-embedder',
      name: 'Ollama Doc Chunker',
      emoji: '🦙',
      color: '#EC407A',
      avatar: 'duckbot',
      model: 'llama3.3:8b',
      modelProvider: 'ollama',
      sessionKey: 'agent:opus-planner:subagent:local-router:subagent:ollama-embedder',
      parentId: 'local-router',
      parentSessionKey: 'agent:opus-planner:subagent:local-router',
      rootId: 'opus-planner',
      depth: 2,
      maxContextTokens: 32768,
      roleTitle: 'High-Throughput Local Docstring Summarizer',
      spawnAtStep: 2,
    },
  ],
  steps: [
    {
      title: 'Cost-Aware Tiered Fleet Planning',
      description: 'Claude Opus Planner partitions 420-file SDK migration between Cloud Codex workers and free Local Ollama indexers.',
      frames: {
        'opus-planner': {
          behavior: 'thinking',
          toolName: 'partition_workload',
          toolPhase: 'optimizing cost',
          taskTitle: 'Partition 420-file v3 SDK migration across cloud + local models',
          statusSummary: 'Agent routing bulk AST indexing to local Ollama & complex transforms to Codex',
          lastMessagePreview: 'Offloading 78% of bulk file scanning to local GPU (est. cloud savings: 64%).',
          inputTokens: 9100,
          outputTokens: 2700,
          contextTokens: 19400,
          completedTasks: 0,
        },
      },
      handoffs: [],
      events: [
        {
          agentId: 'opus-planner',
          type: 'task_start',
          message: 'Created hybrid cloud/local execution plan for 420-file SDK v3 migration',
        },
      ],
    },
    {
      title: 'Tier-1 Sub-Coordinator Spawn',
      description: 'Opus Planner spawns Codex Refactor Lead (OpenAI) and Local Batch Router (Ollama) as Tier-1 coordinators.',
      frames: {
        'opus-planner': {
          behavior: 'meeting',
          toolName: 'spawn_tier1',
          toolPhase: 'delegating',
          taskTitle: 'Delegating cloud refactor & local indexing subtrees',
          statusSummary: 'Agent spawning Tier-1 Cloud & Local sub-coordinators',
          inputTokens: 13400,
          outputTokens: 4500,
          contextTokens: 28100,
          completedTasks: 1,
        },
        'codex-lead': {
          behavior: 'receiving_task',
          toolName: 'prepare_codex_pool',
          toolPhase: 'initializing',
          taskTitle: 'Coordinate Codex AST patch & test workers',
          statusSummary: 'Subagent initializing Cloud Codex worker pool',
          inputTokens: 3800,
          outputTokens: 640,
          contextTokens: 9200,
          completedTasks: 0,
        },
        'local-router': {
          behavior: 'receiving_task',
          toolName: 'ollama_ps',
          toolPhase: 'warming VRAM',
          taskTitle: 'Coordinate local Qwen + Llama high-throughput batch',
          statusSummary: 'Subagent warming local Ollama GPU workers',
          inputTokens: 2900,
          outputTokens: 510,
          contextTokens: 6800,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'opus-planner',
          toId: 'codex-lead',
          summary: 'Spawned Codex Refactor Lead (openai/gpt-5.3-codex) for semantic code transforms',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'opus-planner',
          toId: 'local-router',
          summary: 'Spawned Local Batch Router (ollama/qwen3-coder:30b) for 420-file symbol indexing',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'opus-planner',
          type: 'message',
          message: 'Tier-1 coordinators online: Codex Refactor Lead (Cloud) + Local Batch Router (Ollama)',
        },
      ],
    },
    {
      title: 'Depth-2 Hierarchical Swarm Expansion',
      description: 'Both Tier-1 leads spawn Depth-2 specialist workers (7 agents active across Anthropic, OpenAI & Ollama).',
      frames: {
        'opus-planner': {
          behavior: 'working',
          toolName: 'fleet_telemetry',
          toolPhase: 'monitoring 6 descendants',
          taskTitle: 'Monitoring 2-tier hybrid fleet throughput',
          statusSummary: 'Agent supervising 6 active descendants across 3 model providers',
          inputTokens: 17200,
          outputTokens: 5400,
          contextTokens: 35600,
          completedTasks: 1,
        },
        'codex-lead': {
          behavior: 'meeting',
          toolName: 'dispatch_codex_workers',
          toolPhase: 'fan-out 2x',
          taskTitle: 'Dispatching Core Patcher & Test Updater subagents',
          statusSummary: 'Subagent delegating AST transform shards to Depth-2 Codex workers',
          inputTokens: 8400,
          outputTokens: 2200,
          contextTokens: 18600,
          completedTasks: 0,
        },
        'local-router': {
          behavior: 'meeting',
          toolName: 'dispatch_local_batch',
          toolPhase: 'fan-out 2x',
          taskTitle: 'Dispatching Qwen AST Indexer & Ollama Doc Chunker',
          statusSummary: 'Subagent dispatching 420-file batch to local GPU workers',
          inputTokens: 6900,
          outputTokens: 1800,
          contextTokens: 14200,
          completedTasks: 0,
        },
        'codex-worker-a': {
          behavior: 'working',
          toolName: 'jscodeshift_apply',
          toolPhase: 'shard 1..40',
          taskTitle: 'Migrate deprecated createClient() call sites',
          statusSummary: 'Subagent running jscodeshift_apply (Shard 1..40)',
          inputTokens: 14200,
          outputTokens: 5800,
          contextTokens: 32400,
          completedTasks: 0,
        },
        'codex-worker-b': {
          behavior: 'working',
          toolName: 'edit_test_fixtures',
          toolPhase: 'updating mocks',
          taskTitle: 'Migrate v3 mock client fixtures across test files',
          statusSummary: 'Subagent running edit_test_fixtures (Updating Mocks)',
          inputTokens: 12800,
          outputTokens: 4900,
          contextTokens: 29100,
          completedTasks: 0,
        },
        'qwen-indexer': {
          behavior: 'researching',
          toolName: 'local_ast_index',
          toolPhase: '210/420 files',
          taskTitle: 'Build symbol dependency map on local GPU',
          statusSummary: 'Subagent running local_ast_index (210/420 Files)',
          inputTokens: 42000,
          outputTokens: 9600,
          contextTokens: 24500,
          completedTasks: 0,
        },
        'ollama-embedder': {
          behavior: 'researching',
          toolName: 'batch_summarize',
          toolPhase: '185 tok/s',
          taskTitle: 'Extract breaking API notes from 420 module headers',
          statusSummary: 'Subagent running batch_summarize (185 tok/s)',
          inputTokens: 38500,
          outputTokens: 8200,
          contextTokens: 22800,
          completedTasks: 0,
        },
      },
      handoffs: [
        {
          kind: 'spawn',
          fromId: 'codex-lead',
          toId: 'codex-worker-a',
          summary: 'Spawned Codex Core Patcher (Depth 2) for call-site AST rewrites',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'codex-lead',
          toId: 'codex-worker-b',
          summary: 'Spawned Codex Test Updater (Depth 2) for test fixture migration',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'local-router',
          toId: 'qwen-indexer',
          summary: 'Spawned Qwen AST Indexer (Depth 2 · Ollama) for fast symbol graph extraction',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
        {
          kind: 'spawn',
          fromId: 'local-router',
          toId: 'ollama-embedder',
          summary: 'Spawned Ollama Doc Chunker (Depth 2 · Llama 3.3) for header summarization',
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        },
      ],
      events: [
        {
          agentId: 'qwen-indexer',
          type: 'tool_call',
          message: 'local_ast_index("src/**/*.ts") — indexed 210/420 files locally at 0 cloud cost',
        },
      ],
    },
    {
      title: 'High-Throughput Local Batch Join',
      description: 'Local Qwen & Ollama workers complete 420-file index and stream symbol map up to Cloud Codex workers.',
      frames: {
        'opus-planner': {
          behavior: 'working',
          toolName: 'bridge_symbol_map',
          toolPhase: 'routing local -> cloud',
          taskTitle: 'Piping compact local symbol index to Codex Refactor Lead',
          statusSummary: 'Agent bridging compact local AST map into Codex context',
          inputTokens: 22600,
          outputTokens: 6900,
          contextTokens: 46200,
          completedTasks: 2,
        },
        'codex-lead': {
          behavior: 'working',
          toolName: 'apply_symbol_map',
          toolPhase: 'coordinating',
          taskTitle: 'Applying local dependency graph to remaining edge-case modules',
          statusSummary: 'Subagent coordinating final call-site transforms',
          inputTokens: 15600,
          outputTokens: 4800,
          contextTokens: 36400,
          completedTasks: 1,
        },
        'local-router': {
          behavior: 'reporting',
          toolName: null,
          toolPhase: null,
          taskTitle: 'Streaming compacted 420-file symbol index to Opus Planner',
          statusSummary: 'Subagent streaming compacted symbol map to Opus Planner',
          lastMessagePreview: '420/420 files indexed locally; 94% context compression achieved.',
          inputTokens: 12400,
          outputTokens: 3900,
          contextTokens: 27900,
          completedTasks: 1,
        },
        'codex-worker-a': {
          behavior: 'working',
          toolName: 'jscodeshift_apply',
          toolPhase: 'shard 41..84',
          taskTitle: 'Rewriting async streaming interceptors',
          statusSummary: 'Subagent running jscodeshift_apply (Shard 41..84)',
          inputTokens: 26800,
          outputTokens: 11400,
          contextTokens: 61500,
          completedTasks: 1,
        },
        'codex-worker-b': {
          behavior: 'working',
          toolName: 'edit_test_fixtures',
          toolPhase: 'updating specs',
          taskTitle: 'Updating streaming mock assertions',
          statusSummary: 'Subagent running edit_test_fixtures (Updating Specs)',
          inputTokens: 23400,
          outputTokens: 9700,
          contextTokens: 53200,
          completedTasks: 1,
        },
        'qwen-indexer': {
          behavior: 'idle',
          statusSummary: 'Completed 420-file AST index',
          inputTokens: 64200,
          outputTokens: 14100,
          contextTokens: 28400,
          completedTasks: 1,
        },
        'ollama-embedder': {
          behavior: 'idle',
          statusSummary: 'Completed 420 module summaries',
          inputTokens: 58900,
          outputTokens: 12600,
          contextTokens: 26100,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'qwen-indexer',
          toId: 'local-router',
          summary: 'Local GPU workers finished 420-file batch (149.8k local tokens)',
          tokensDelta: 149800,
          stage: 'execute',
          edgeStatus: 'completed',
        },
        {
          kind: 'report_back',
          fromId: 'local-router',
          toId: 'opus-planner',
          summary: 'Local Batch Router delivered compacted symbol graph (14KB JSON)',
          tokensDelta: 16300,
          stage: 'execute',
          edgeStatus: 'streaming_result',
        },
      ],
      events: [
        {
          agentId: 'local-router',
          type: 'task_complete',
          message: 'Completed 420-file local Ollama indexing batch — 94% context reduction',
        },
      ],
    },
    {
      title: 'Cross-Package Type & Test Verification',
      description: 'Codex Test Updater runs full workspace verification while Codex Core Patcher seals final exports.',
      frames: {
        'opus-planner': {
          behavior: 'thinking',
          toolName: 'verify_migration',
          toolPhase: 'auditing',
          taskTitle: 'Auditing workspace build & test verification across 84 changed files',
          statusSummary: 'Agent auditing cross-package verification metrics',
          inputTokens: 27400,
          outputTokens: 8200,
          contextTokens: 55800,
          completedTasks: 2,
        },
        'codex-lead': {
          behavior: 'debugging',
          toolName: 'workspace_typecheck',
          toolPhase: 'checking 84 files',
          taskTitle: 'Verifying zero type errors across migrated packages',
          statusSummary: 'Subagent running workspace_typecheck (Checking 84 Files)',
          inputTokens: 21400,
          outputTokens: 6900,
          contextTokens: 49200,
          completedTasks: 1,
        },
        'local-router': {
          behavior: 'idle',
          statusSummary: 'Local batch complete; GPU idle',
          inputTokens: 12400,
          outputTokens: 3900,
          contextTokens: 12000,
          completedTasks: 1,
        },
        'codex-worker-a': {
          behavior: 'idle',
          statusSummary: 'Completed 84 call-site migrations',
          inputTokens: 31200,
          outputTokens: 13800,
          contextTokens: 68400,
          completedTasks: 2,
        },
        'codex-worker-b': {
          behavior: 'debugging',
          toolName: 'vitest_workspace',
          toolPhase: 'running 312 tests',
          taskTitle: 'Executing full 312-test workspace verification',
          statusSummary: 'Subagent running vitest_workspace (Running 312 Tests)',
          lastMessagePreview: '312/312 tests green across core, cli, and sdk packages.',
          inputTokens: 29800,
          outputTokens: 12100,
          contextTokens: 66000,
          completedTasks: 1,
        },
        'qwen-indexer': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 64200,
          outputTokens: 14100,
          contextTokens: 10200,
          completedTasks: 1,
        },
        'ollama-embedder': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 58900,
          outputTokens: 12600,
          contextTokens: 9800,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'report_back',
          fromId: 'codex-worker-a',
          toId: 'codex-lead',
          summary: 'Codex Core Patcher finished all 84 call-site AST transforms',
          tokensDelta: 45000,
          stage: 'verify',
          edgeStatus: 'waiting_barrier',
        },
      ],
      events: [
        {
          agentId: 'codex-worker-b',
          type: 'tool_call',
          message: 'vitest_workspace("--run") — 312/312 tests passing',
        },
      ],
    },
    {
      title: 'Tier-1 Codex Subtree Convergence',
      description: 'Codex workers join at Codex Refactor Lead, which streams verified migration bundle up to Opus Planner.',
      frames: {
        'opus-planner': {
          behavior: 'working',
          toolName: 'assemble_release_notes',
          toolPhase: 'drafting',
          taskTitle: 'Consolidating cloud + local fleet telemetry and migration diff',
          statusSummary: 'Agent consolidating verified v3 migration summary',
          inputTokens: 32900,
          outputTokens: 10400,
          contextTokens: 67200,
          completedTasks: 3,
        },
        'codex-lead': {
          behavior: 'reporting',
          toolName: null,
          toolPhase: null,
          taskTitle: 'Reporting 84-file verified diff & 312 green tests',
          statusSummary: 'Subagent streaming verified Codex bundle to Opus Planner',
          inputTokens: 24800,
          outputTokens: 8400,
          contextTokens: 54600,
          completedTasks: 2,
        },
        'local-router': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 12400,
          outputTokens: 3900,
          contextTokens: 12000,
          completedTasks: 1,
        },
        'codex-worker-a': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 31200,
          outputTokens: 13800,
          contextTokens: 68400,
          completedTasks: 2,
        },
        'codex-worker-b': {
          behavior: 'idle',
          statusSummary: 'Completed 312 tests',
          inputTokens: 32100,
          outputTokens: 13400,
          contextTokens: 70200,
          completedTasks: 2,
        },
        'qwen-indexer': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 64200,
          outputTokens: 14100,
          contextTokens: 10200,
          completedTasks: 1,
        },
        'ollama-embedder': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 58900,
          outputTokens: 12600,
          contextTokens: 9800,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'codex-worker-b',
          toId: 'codex-lead',
          summary: 'Depth-2 Codex workers joined barrier (84 files patched, 312 tests green)',
          tokensDelta: 45500,
          stage: 'synthesize',
          edgeStatus: 'completed',
        },
        {
          kind: 'report_back',
          fromId: 'codex-lead',
          toId: 'opus-planner',
          summary: 'Codex Refactor Lead delivered verified migration diff to Opus Planner',
          tokensDelta: 33200,
          stage: 'synthesize',
          edgeStatus: 'streaming_result',
        },
      ],
      events: [
        {
          agentId: 'codex-lead',
          type: 'task_complete',
          message: 'Verified all 84 migrated files & 312 unit/integration tests',
        },
      ],
    },
    {
      title: 'Hybrid Fleet Synthesis Complete',
      description: 'Opus Planner publishes final migration report with cloud/local token breakdown and 64% cost savings.',
      frames: {
        'opus-planner': {
          behavior: 'reporting',
          toolName: null,
          toolPhase: null,
          taskTitle: 'Finalizing SDK v3 migration & fleet efficiency report',
          statusSummary: 'Agent publishing completed SDK v3 migration & cost report',
          lastMessagePreview: 'SDK v3 migration complete: 420 files indexed locally, 84 patched via Codex, 312 tests passing.',
          inputTokens: 37400,
          outputTokens: 13900,
          contextTokens: 76000,
          completedTasks: 4,
        },
        'codex-lead': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 24800,
          outputTokens: 8400,
          contextTokens: 54600,
          completedTasks: 2,
        },
        'local-router': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 12400,
          outputTokens: 3900,
          contextTokens: 12000,
          completedTasks: 1,
        },
        'codex-worker-a': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 31200,
          outputTokens: 13800,
          contextTokens: 68400,
          completedTasks: 2,
        },
        'codex-worker-b': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 32100,
          outputTokens: 13400,
          contextTokens: 70200,
          completedTasks: 2,
        },
        'qwen-indexer': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 64200,
          outputTokens: 14100,
          contextTokens: 10200,
          completedTasks: 1,
        },
        'ollama-embedder': {
          behavior: 'idle',
          statusSummary: 'Completed',
          inputTokens: 58900,
          outputTokens: 12600,
          contextTokens: 9800,
          completedTasks: 1,
        },
      },
      handoffs: [
        {
          kind: 'barrier_complete',
          fromId: 'codex-lead',
          toId: 'opus-planner',
          summary: 'Full 7-agent Cloud + Local fleet converged cleanly at Opus Planner',
          tokensDelta: 347100,
          stage: 'synthesize',
          edgeStatus: 'completed',
        },
      ],
      events: [
        {
          agentId: 'opus-planner',
          type: 'task_complete',
          message: 'Published SDK v3 migration package (64% cloud token cost saved via local Ollama tier)',
        },
      ],
    },
  ],
};

const BLUEPRINTS: Record<ScenarioPresetId, ScenarioBlueprint> = {
  'pr-swarm': PR_SWARM_BLUEPRINT,
  'deep-research': DEEP_RESEARCH_BLUEPRINT,
  'incident-warroom': INCIDENT_WARROOM_BLUEPRINT,
  'hybrid-fleet': HYBRID_FLEET_BLUEPRINT,
};

// ---------------------------------------------------------------------------
// Deterministic Snapshot Materialization
// ---------------------------------------------------------------------------

const MAX_SIM_EVENTS = 80;
const MAX_SIM_HANDOFFS = 60;
const DEFAULT_BASE_TIMESTAMP = 1766730000000;
const STEP_DURATION_MS = 4000;

function buildDeterministicTokenSeries(
  inputTotal: number,
  outputTotal: number,
  now: number,
): TokenUsage[] {
  const points = 12;
  const series: TokenUsage[] = [];
  for (let i = 0; i < points; i++) {
    const weight = (i + 1) / ((points * (points + 1)) / 2);
    const input = Math.round(inputTotal * weight);
    const output = Math.round(outputTotal * weight);
    series.push({
      timestamp: now - (points - 1 - i) * 60000,
      input,
      output,
      total: input + output,
    });
  }
  return series;
}

function materializeStep(
  blueprint: ScenarioBlueprint,
  tick: number,
  stepIndex: number,
  loopCount: number,
  currentTimestamp: number,
  priorEvents: ActivityEvent[],
  priorHandoffs: HandoffEvent[],
): {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  events: ActivityEvent[];
  handoffs: HandoffEvent[];
  systemStats: SystemStats;
  topology: WorkflowTopology;
} {
  const step = blueprint.steps[stepIndex];

  // Once Loop >= 1, keep previously spawned subagents visible or follow step spawn schedule cleanly:
  // Following `actor.spawnAtStep <= stepIndex` makes every cycle show clean dynamic subagent spawning!
  const visibleSpecs = blueprint.actors.filter((actor) => actor.spawnAtStep <= stepIndex);
  const visibleIdSet = new Set(visibleSpecs.map((a) => a.id));

  const actorMap = new Map(blueprint.actors.map((a) => [a.id, a]));

  const agents: AgentConfig[] = visibleSpecs.map((spec) => {
    const childIds = visibleSpecs
      .filter((candidate) => candidate.parentId === spec.id)
      .map((candidate) => candidate.id);
    const frame = step.frames[spec.id];

    return {
      id: spec.id,
      name: spec.name,
      emoji: spec.emoji,
      color: spec.color,
      avatar: spec.avatar,
      model: spec.model,
      modelProvider: spec.modelProvider,
      channel: 'openclaw-sim',
      sessionKey: spec.sessionKey,
      sessionKind: 'direct',
      label: spec.roleTitle,
      displayName: spec.name,
      derivedTitle: spec.roleTitle,
      lastMessagePreview: frame?.lastMessagePreview ?? frame?.statusSummary ?? null,
      isSubagent: spec.depth >= 1,
      parentId: spec.parentId && visibleIdSet.has(spec.parentId) ? spec.parentId : null,
      parentSessionKey: spec.parentSessionKey,
      rootId: spec.rootId,
      depth: spec.depth,
      subagentIds: childIds,
      sendPolicy: 'allow',
      reasoningLevel: spec.reasoningLevel ?? null,
      thinkingLevel: spec.reasoningLevel ?? null,
    };
  });

  // Loop multiplier adds realistic cumulative token totals across multi-round simulations
  const lastStepIdx = blueprint.steps.length - 1;
  const finalStepFrames = blueprint.steps[lastStepIdx].frames;

  const agentStates: Record<string, AgentDashboardState> = {};

  for (const spec of visibleSpecs) {
    const frame = step.frames[spec.id] ?? {
      behavior: 'idle' as AgentBehavior,
      statusSummary: 'Standing by',
      inputTokens: 2000,
      outputTokens: 600,
      contextTokens: 4500,
      completedTasks: 0,
    };

    const cycleInputBase = (finalStepFrames[spec.id]?.inputTokens ?? 20000) * loopCount;
    const cycleOutputBase = (finalStepFrames[spec.id]?.outputTokens ?? 8000) * loopCount;
    const cycleTasksBase = (finalStepFrames[spec.id]?.completedTasks ?? 1) * loopCount;
    const cycleFailsBase = (finalStepFrames[spec.id]?.failedTasks ?? 0) * loopCount;

    const inputTokens = cycleInputBase + frame.inputTokens;
    const outputTokens = cycleOutputBase + frame.outputTokens;
    const totalTokens = inputTokens + outputTokens;
    const completedCount = cycleTasksBase + frame.completedTasks;
    const failedCount = cycleFailsBase + (frame.failedTasks ?? 0);

    const active = isActiveBehavior(frame.behavior) || frame.behavior === 'reviving';
    const currentTask: AgentTask | null =
      active || frame.taskTitle
        ? {
            id: `sim-task-${spec.id}-t${tick}`,
            title: frame.taskTitle ?? frame.statusSummary,
            status:
              frame.behavior === 'panicking' || frame.behavior === 'dead'
                ? 'failed'
                : active
                  ? 'active'
                  : 'completed',
            startedAt: currentTimestamp - 2500,
            completedAt: active ? undefined : currentTimestamp,
            tokenUsage: frame.inputTokens + frame.outputTokens,
          }
        : null;

    const taskHistory: AgentTask[] = [];
    for (let c = 0; c < completedCount; c++) {
      taskHistory.push({
        id: `sim-hist-ok-${spec.id}-${c}`,
        title: `${spec.roleTitle} (#${c + 1})`,
        status: 'completed',
        startedAt: currentTimestamp - (c + 2) * 12000,
        completedAt: currentTimestamp - (c + 1) * 9000,
        tokenUsage: Math.round(totalTokens / Math.max(1, completedCount + 1)),
      });
    }
    for (let f = 0; f < failedCount; f++) {
      taskHistory.push({
        id: `sim-hist-fail-${spec.id}-${f}`,
        title: `${spec.roleTitle} sandbox attempt (#${f + 1})`,
        status: 'failed',
        startedAt: currentTimestamp - (f + 1) * 8000,
        completedAt: currentTimestamp - (f + 1) * 6000,
        tokenUsage: 4200,
      });
    }

    const sessionLog = [
      `Model: ${spec.modelProvider}/${spec.model}`,
      `Role: ${spec.depth === 0 ? 'Coordinator' : `Subagent (Depth ${spec.depth})`} · ${spec.roleTitle}`,
      `Tokens: ${totalTokens.toLocaleString()} total (${inputTokens.toLocaleString()} in / ${outputTokens.toLocaleString()} out)`,
      `Context: ${frame.contextTokens.toLocaleString()} / ${spec.maxContextTokens.toLocaleString()}`,
      `Status: ${frame.statusSummary}`,
      frame.toolName
        ? `Tool: ${frame.toolName}${frame.toolPhase ? ` (${frame.toolPhase})` : ''}`
        : '',
    ].filter(Boolean);

    agentStates[spec.id] = {
      behavior: frame.behavior,
      officeState: behaviorToOfficeState(frame.behavior),
      currentTask,
      taskHistory,
      tokenUsage: buildDeterministicTokenSeries(inputTokens, outputTokens, currentTimestamp),
      inputTokens,
      outputTokens,
      totalTokens,
      usageKnown: true,
      contextTokens: frame.contextTokens,
      maxContextTokens: spec.maxContextTokens,
      totalTasks: completedCount + failedCount + (active ? 1 : 0),
      lastActivity: currentTimestamp,
      sessionLog,
      streamType: active ? 'tool' : null,
      toolName: frame.toolName ?? null,
      toolPhase: frame.toolPhase ?? null,
      statusSummary: frame.statusSummary,
      lastRunId: `run-${blueprint.meta.id}-t${tick}`,
      lastMessagePreview: frame.lastMessagePreview ?? frame.statusSummary,
      sendPolicy: 'allow',
      reasoningLevel: spec.reasoningLevel ?? null,
      thinkingLevel: spec.reasoningLevel ?? null,
      uptime: (tick + 1) * 4,
    };
  }

  // Emit deterministic ActivityEvents for this tick
  const stepEvents: ActivityEvent[] = step.events.map((evSpec, idx) => {
    const actor = actorMap.get(evSpec.agentId);
    return {
      id: `sim-ev-${blueprint.meta.id}-t${tick}-${idx}`,
      agentId: evSpec.agentId,
      agentName: actor?.name ?? evSpec.agentId,
      agentEmoji: actor?.emoji ?? '🤖',
      type: evSpec.type,
      message: evSpec.message,
      timestamp: currentTimestamp + idx,
    };
  });

  const events = [...stepEvents.reverse(), ...priorEvents].slice(0, MAX_SIM_EVENTS);

  // Emit deterministic HandoffEvents for this tick
  const stepHandoffs: HandoffEvent[] = step.handoffs.map((hSpec, idx) => {
    const fromActor = actorMap.get(hSpec.fromId);
    const toActor = actorMap.get(hSpec.toId);
    return {
      id: `sim-ho-${blueprint.meta.id}-t${tick}-${idx}`,
      kind: hSpec.kind,
      fromAgentId: hSpec.fromId,
      fromAgentName: fromActor?.name ?? hSpec.fromId,
      fromAgentEmoji: fromActor?.emoji ?? '🤖',
      toAgentId: hSpec.toId,
      toAgentName: toActor?.name ?? hSpec.toId,
      toAgentEmoji: toActor?.emoji ?? '🤖',
      summary: hSpec.summary,
      promptPreview: hSpec.promptPreview,
      toolName: hSpec.toolName ?? null,
      tokensDelta: hSpec.tokensDelta,
      timestamp: currentTimestamp + idx,
      stage: hSpec.stage,
      edgeStatus: hSpec.edgeStatus,
    };
  });

  const handoffs = [...stepHandoffs.reverse(), ...priorHandoffs].slice(0, MAX_SIM_HANDOFFS);

  const topology = buildWorkflowTopology(agents, agentStates, events, { handoffs });

  const completedTasksTotal = Object.values(agentStates).reduce(
    (sum, s) => sum + s.taskHistory.filter((t) => t.status === 'completed').length,
    0,
  );
  const failedTasksTotal = Object.values(agentStates).reduce(
    (sum, s) => sum + s.taskHistory.filter((t) => t.status === 'failed').length,
    0,
  );

  const systemStats: SystemStats = {
    totalAgents: agents.length,
    mainAgents: agents.filter((a) => !a.isSubagent).length,
    subAgents: agents.filter((a) => a.isSubagent).length,
    activeAgents: topology.activeConcurrency,
    totalTokens: topology.totals.totalTokens,
    totalTasks: completedTasksTotal + failedTasksTotal + topology.activeConcurrency,
    completedTasks: completedTasksTotal,
    failedTasks: failedTasksTotal,
    totalBroadcasts: handoffs.filter((h) => h.kind === 'spawn' || h.kind === 'delegation').length,
    activeThreads: topology.allEdges.length,
    uptime: (tick + 1) * 4,
    connected: false,
  };

  return {
    agents,
    agentStates,
    events,
    handoffs,
    systemStats,
    topology,
  };
}

// ---------------------------------------------------------------------------
// Public Simulator Lifecycle & Playback API
// ---------------------------------------------------------------------------

/** Compute polling/timer interval in milliseconds for a given playback speed. */
export function getScenarioIntervalMs(
  speed: PlaybackSpeed,
  baseMs = 2400,
): number {
  return Math.max(250, Math.round(baseMs / speed));
}

/** Create an initial deterministic ScenarioState for the selected preset. */
export function createScenarioState(
  presetId: ScenarioPresetId = DEFAULT_SCENARIO_PRESET,
  options: CreateScenarioOptions = {},
): ScenarioState {
  const blueprint = BLUEPRINTS[presetId] ?? BLUEPRINTS[DEFAULT_SCENARIO_PRESET];
  const resolvedPresetId = blueprint.meta.id;
  const paused = options.paused ?? false;
  const speed: PlaybackSpeed = options.speed ?? 1;
  const baseTimestamp = options.now ?? DEFAULT_BASE_TIMESTAMP;

  const initialStepCount = Math.max(0, Math.floor(options.initialStep ?? 0));

  let state: ScenarioState = {
    presetId: resolvedPresetId,
    preset: blueprint.meta,
    tick: 0,
    stepIndex: 0,
    totalSteps: blueprint.steps.length,
    loopCount: 0,
    stepTitle: blueprint.steps[0].title,
    stepDescription: blueprint.steps[0].description,
    paused,
    speed,
    baseTimestamp,
    currentTimestamp: baseTimestamp,
    ...materializeStep(blueprint, 0, 0, 0, baseTimestamp, [], []),
  };

  if (initialStepCount > 0) {
    state = advanceScenarioTick(state, {
      force: true,
      steps: initialStepCount,
    });
  }

  return state;
}

/**
 * Advance the scenario deterministically by 1 (or `options.steps`) ticks.
 * When `state.paused` is true and `options.force` is not set, returns `state` unchanged.
 */
export function advanceScenarioTick(
  state: ScenarioState,
  options: AdvanceScenarioOptions = {},
): ScenarioState {
  if (state.paused && !options.force) {
    return state;
  }

  const stepsToRun = Math.max(1, Math.floor(options.steps ?? 1));
  const blueprint = BLUEPRINTS[state.presetId] ?? BLUEPRINTS[DEFAULT_SCENARIO_PRESET];

  let curr = state;
  for (let i = 0; i < stepsToRun; i++) {
    const nextTick = curr.tick + 1;
    const nextStepIndex = nextTick % blueprint.steps.length;
    const nextLoopCount = Math.floor(nextTick / blueprint.steps.length);
    const nextTimestamp =
      i === stepsToRun - 1 && typeof options.now === 'number'
        ? options.now
        : curr.currentTimestamp + STEP_DURATION_MS;

    const stepMeta = blueprint.steps[nextStepIndex];
    const snapshot = materializeStep(
      blueprint,
      nextTick,
      nextStepIndex,
      nextLoopCount,
      nextTimestamp,
      curr.events,
      curr.handoffs,
    );

    curr = {
      ...curr,
      tick: nextTick,
      stepIndex: nextStepIndex,
      totalSteps: blueprint.steps.length,
      loopCount: nextLoopCount,
      stepTitle: stepMeta.title,
      stepDescription: stepMeta.description,
      currentTimestamp: nextTimestamp,
      ...snapshot,
    };
  }

  return curr;
}

/** Manually advance one step even when playback is paused. */
export function stepScenario(state: ScenarioState, now?: number): ScenarioState {
  return advanceScenarioTick(state, { force: true, steps: 1, now });
}

/** Reset current preset back to step 0 while preserving speed & pause preference. */
export function resetScenario(state: ScenarioState, now?: number): ScenarioState {
  return createScenarioState(state.presetId, {
    paused: state.paused,
    speed: state.speed,
    now: now ?? state.baseTimestamp,
  });
}

/** Pause or resume scenario playback. */
export function setScenarioPaused(
  state: ScenarioState,
  paused: boolean,
): ScenarioState {
  if (state.paused === paused) return state;
  return { ...state, paused };
}

/** Update playback speed multiplier (`0.5 | 1 | 2`). */
export function setScenarioSpeed(
  state: ScenarioState,
  speed: PlaybackSpeed,
): ScenarioState {
  if (state.speed === speed) return state;
  return { ...state, speed };
}

/** Switch to a different scenario preset at step 0 while preserving speed & pause state. */
export function switchScenarioPreset(
  state: ScenarioState,
  presetId: ScenarioPresetId,
  now?: number,
): ScenarioState {
  return createScenarioState(presetId, {
    paused: state.paused,
    speed: state.speed,
    now: now ?? state.currentTimestamp,
  });
}

/** Reducer-style playback controller for clean React `useReducer` / state integration. */
export function controlScenarioPlayback(
  state: ScenarioState,
  action: ScenarioPlaybackAction,
): ScenarioState {
  switch (action.type) {
    case 'pause':
      return setScenarioPaused(state, true);
    case 'resume':
      return setScenarioPaused(state, false);
    case 'toggle_pause':
      return setScenarioPaused(state, !state.paused);
    case 'set_speed':
      return setScenarioSpeed(state, action.speed);
    case 'step':
      return stepScenario(state, action.now);
    case 'reset':
      return resetScenario(state, action.now);
    case 'select_preset':
      return switchScenarioPreset(state, action.presetId, action.now);
    default:
      return state;
  }
}
