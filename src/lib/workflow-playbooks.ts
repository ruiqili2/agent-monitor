// ============================================================================
// Multi-Agent Workflow Playbooks & Orchestration Dispatch Engine
// Upgrades single-prompt autowork into structured multi-stage agent workflows
// with role assignment, guardrail budgets, and stage-level prompt compilation.
// ============================================================================

import type { AgentBehavior, AgentConfig, AgentDashboardState } from '@/lib/types';

// ---------------------------------------------------------------------------
// Core Types
// ---------------------------------------------------------------------------

export type BuiltInPlaybookId =
  | 'feature-swarm'
  | 'bug-hunt'
  | 'red-team-audit'
  | 'context-hygiene';

export type StageExecutionMode = 'sequential' | 'parallel_fanout' | 'review_gate';

export type PlaybookAgentRole = 'lead' | 'worker' | 'reviewer';

export type PlaybookCategory = 'delivery' | 'reliability' | 'security' | 'hygiene';

export interface PlaybookGuardrailBudget {
  /** Maximum concurrent subagents / parallel workers permitted in fan-out stages */
  maxSubagents: number;
  /** Total token ceiling across all stages of the playbook run */
  maxTokensBudget: number;
  /** Per-stage execution timeout in minutes */
  timeoutMinutes: number;
}

export interface PlaybookGuardrailBounds {
  maxSubagents: [min: number, max: number];
  maxTokensBudget: [min: number, max: number];
  timeoutMinutes: [min: number, max: number];
}

export interface PlaybookRoleRule {
  role: PlaybookAgentRole;
  label: string;
  minCount: number;
  maxCount: number;
  /** Substring hints matched case-insensitively against `agent.model` / `agent.modelProvider` */
  preferredModels: string[];
  /** Whether top-level (`!isSubagent`) sessions are preferred for this slot */
  preferPrimaryAgent: boolean;
  /** Behaviors indicating an agent is healthy/ready for this role */
  preferredBehaviors?: AgentBehavior[];
  description: string;
}

export interface StageWorkstreamSlot {
  slotId: string;
  label: string;
  focus: string;
  scopeHint: string;
}

export interface PlaybookStage {
  id: string;
  name: string;
  emoji: string;
  executionMode: StageExecutionMode;
  targetRole: PlaybookAgentRole;
  maxParallelism: number;
  /** Percentage (1-100) of `maxTokensBudget` allocated to this stage */
  tokenSharePct: number;
  estimatedMinutes: number;
  /** Expected OpenClaw agent behaviors while this stage is executing */
  expectedBehaviors: AgentBehavior[];
  objective: string;
  promptTemplate: string;
  deliverables: string[];
  exitCriteria: string[];
  fileScopeHint?: string;
  workstreamSlots?: StageWorkstreamSlot[];
}

export interface WorkflowPlaybook {
  id: string;
  name: string;
  shortLabel: string;
  emoji: string;
  category: PlaybookCategory;
  tagline: string;
  description: string;
  defaultTaskBrief: string;
  defaultGuardrails: PlaybookGuardrailBudget;
  guardrailBounds: PlaybookGuardrailBounds;
  roleRules: Record<PlaybookAgentRole, PlaybookRoleRule>;
  stages: PlaybookStage[];
  tags: string[];
}

export interface PlaybookRoleAssignments {
  lead: string[];
  worker: string[];
  reviewer: string[];
}

export type StageRunStatus =
  | 'pending'
  | 'running'
  | 'awaiting_review'
  | 'completed'
  | 'failed'
  | 'skipped';

export type PlaybookRunStatus =
  | 'idle'
  | 'running'
  | 'awaiting_review'
  | 'completed'
  | 'failed';

export interface DispatchedStagePromptRecord {
  agentId: string;
  agentName: string;
  role: PlaybookAgentRole;
  workstreamLabel?: string;
  mode: 'direct' | 'broadcast';
  prompt: string;
  timestamp: number;
}

export interface PlaybookStageRun {
  stageId: string;
  stageName: string;
  executionMode: StageExecutionMode;
  targetRole: PlaybookAgentRole;
  status: StageRunStatus;
  assignedAgentIds: string[];
  tokenCeiling: number;
  tokensUsed: number;
  startedAt?: number;
  completedAt?: number;
  dispatchedPrompts: DispatchedStagePromptRecord[];
  notes?: string;
}

export interface PlaybookRunState {
  runId: string;
  playbookId: string;
  playbookName: string;
  taskBrief: string;
  status: PlaybookRunStatus;
  currentStageIndex: number;
  guardrails: PlaybookGuardrailBudget;
  roleAssignments: PlaybookRoleAssignments;
  stageRuns: PlaybookStageRun[];
  startedAt: number | null;
  updatedAt: number;
  completedAt?: number;
  totalTokensUsed: number;
}

export interface CompileStagePromptOptions {
  playbook: WorkflowPlaybook;
  stage: PlaybookStage;
  stageIndex?: number;
  taskBrief?: string;
  guardrails?: Partial<PlaybookGuardrailBudget>;
  assignedAgent?: Pick<AgentConfig, 'id' | 'name' | 'emoji' | 'model' | 'isSubagent'> | null;
  coAssignedAgents?: Array<Pick<AgentConfig, 'id' | 'name' | 'emoji'>>;
  roleAssignments?: PlaybookRoleAssignments;
  allAgents?: AgentConfig[];
  workstreamIndex?: number;
  previousStageNotes?: string;
  mode?: 'direct' | 'broadcast';
}

export interface CompiledAgentDispatch {
  agentId: string;
  agentName: string;
  agentEmoji: string;
  role: PlaybookAgentRole;
  workstreamSlot?: StageWorkstreamSlot;
  tokenCeiling: number;
  prompt: string;
}

export interface StageDispatchPlan {
  playbookId: string;
  stageId: string;
  stageIndex: number;
  executionMode: StageExecutionMode;
  targetRole: PlaybookAgentRole;
  stageTokenCeiling: number;
  perAgentTokenCeiling: number;
  timeoutMinutes: number;
  dispatches: CompiledAgentDispatch[];
  broadcastPrompt: string;
}

export interface AgentLiveTelemetrySnapshot {
  agentId: string;
  agentName: string;
  agentEmoji: string;
  behavior: AgentBehavior;
  isMatchingExpectedBehavior: boolean;
  isAnomaly: boolean;
  totalTokens: number;
  contextUtilizationPct: number | null;
  toolName?: string | null;
  statusSummary?: string;
}

export interface PlaybookLiveTelemetry {
  activeStageId: string | null;
  assignedCount: number;
  workingCount: number;
  matchingBehaviorCount: number;
  anomalyCount: number;
  observedStageTokens: number;
  totalObservedTokens: number;
  budgetUtilizationPct: number;
  isNearBudgetCeiling: boolean;
  isOverBudgetCeiling: boolean;
  agentSnapshots: AgentLiveTelemetrySnapshot[];
}

// ---------------------------------------------------------------------------
// Curated Built-in Playbooks
// ---------------------------------------------------------------------------

export const BUILT_IN_PLAYBOOKS: readonly WorkflowPlaybook[] = [
  // 1. Parallel Feature Swarm
  {
    id: 'feature-swarm',
    name: 'Parallel Feature Swarm',
    shortLabel: 'Feature Swarm',
    emoji: '🐝',
    category: 'delivery',
    tagline: 'Lead spec → disjoint parallel subagent implementation → verification → review polish.',
    description:
      'Decomposes a feature into conflict-free file-ownership slices executed concurrently by up to 4 worker subagents, followed by automated test/build verification and an independent review gate.',
    defaultTaskBrief:
      'Deliver the requested end-to-end feature across state logic, UI components, and unit tests with zero merge conflicts.',
    defaultGuardrails: {
      maxSubagents: 4,
      maxTokensBudget: 160_000,
      timeoutMinutes: 30,
    },
    guardrailBounds: {
      maxSubagents: [1, 8],
      maxTokensBudget: [30_000, 500_000],
      timeoutMinutes: [5, 120],
    },
    roleRules: {
      lead: {
        role: 'lead',
        label: 'Architecture Lead',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'gpt-5', 'o3', 'sonnet', 'gemini'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'thinking', 'researching', 'working'],
        description: 'Defines shared interfaces, acceptance criteria, and disjoint file ownership boundaries.',
      },
      worker: {
        role: 'worker',
        label: 'Swarm Subagents',
        minCount: 1,
        maxCount: 4,
        preferredModels: ['codex', 'sonnet', 'gpt-5', 'gemini', 'flash'],
        preferPrimaryAgent: false,
        preferredBehaviors: ['idle', 'working', 'receiving_task'],
        description: 'Implements isolated workstreams in parallel without touching sibling-owned paths.',
      },
      reviewer: {
        role: 'reviewer',
        label: 'Integration Reviewer',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'sonnet', 'gpt-5', 'o3', 'claude'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'thinking', 'reporting'],
        description: 'Audits cross-slice contracts, edge cases, UX polish, and final diff cleanliness.',
      },
    },
    stages: [
      {
        id: 'plan-and-spec',
        name: 'Plan & Spec',
        emoji: '📐',
        executionMode: 'sequential',
        targetRole: 'lead',
        maxParallelism: 1,
        tokenSharePct: 20,
        estimatedMinutes: 6,
        expectedBehaviors: ['thinking', 'researching', 'meeting'],
        objective:
          'Produce a crisp technical specification, shared TypeScript contracts, and up to 4 strictly disjoint file-ownership scopes.',
        fileScopeHint: 'Read-only discovery across src/ + interface contract definition',
        promptTemplate:
          'Inspect the codebase, finalize shared interfaces, and partition the feature into conflict-free workstreams with explicit owned file paths and acceptance checks.',
        deliverables: [
          'Shared data & props contract specification',
          'Disjoint file-ownership map (1 slice per parallel worker)',
          'Concrete verification commands for test, lint, and build',
        ],
        exitCriteria: [
          'Zero overlapping write paths across worker slices',
          'Every public function/prop signature is unambiguous',
        ],
      },
      {
        id: 'parallel-implementation',
        name: 'Parallel Implementation',
        emoji: '⚡',
        executionMode: 'parallel_fanout',
        targetRole: 'worker',
        maxParallelism: 4,
        tokenSharePct: 45,
        estimatedMinutes: 12,
        expectedBehaviors: ['working', 'receiving_task', 'thinking'],
        objective:
          'Execute assigned workstream slices concurrently while strictly respecting disjoint file boundaries.',
        fileScopeHint: 'Strictly confined to assigned workstream file globs',
        promptTemplate:
          'Implement your assigned workstream slice completely. Stay strictly inside your owned file scope, follow project conventions, and self-verify types before handoff.',
        deliverables: [
          'Complete implementation inside owned file paths',
          'Exported APIs aligned with Stage 1 contract',
          'Handoff summary listing touched files and exported symbols',
        ],
        exitCriteria: [
          'No edits outside assigned file scope',
          'All required exports and edge-case guards implemented',
        ],
        workstreamSlots: [
          {
            slotId: 'slice-domain',
            label: 'Workstream A · Core Engine & State',
            focus: 'Domain models, pure state transitions, and business logic helpers',
            scopeHint: 'src/lib/** (assigned module only)',
          },
          {
            slotId: 'slice-ui',
            label: 'Workstream B · Interactive UI Surface',
            focus: 'Client components, theme-aware layout, and accessible controls',
            scopeHint: 'src/components/** (assigned folder only)',
          },
          {
            slotId: 'slice-integration',
            label: 'Workstream C · Hooks & API Wiring',
            focus: 'Data hooks, event handlers, and telemetry adapters',
            scopeHint: 'src/hooks/** or src/app/api/** (assigned route only)',
          },
          {
            slotId: 'slice-tests',
            label: 'Workstream D · Unit & Component Tests',
            focus: 'Focused Vitest + Testing Library coverage for new behavior and edge cases',
            scopeHint: 'src/__tests__/** (assigned test suite only)',
          },
        ],
      },
      {
        id: 'test-build-verification',
        name: 'Test & Build Verification',
        emoji: '🧪',
        executionMode: 'sequential',
        targetRole: 'worker',
        maxParallelism: 1,
        tokenSharePct: 20,
        estimatedMinutes: 7,
        expectedBehaviors: ['debugging', 'working', 'deploying'],
        objective:
          'Run targeted and suite-level Vitest tests, ESLint, and Next.js build checks; fix any integration seam mismatches.',
        fileScopeHint: 'Verification across integrated feature files',
        promptTemplate:
          'Run `npm test`, `npm run lint`, and `npm run build`. Diagnose and fix any type mismatches, lint warnings, or failing assertions caused by the new changes.',
        deliverables: [
          'Green Vitest execution output',
          'Zero ESLint errors across touched modules',
          'Clean Next.js production build verification',
        ],
        exitCriteria: [
          '`npm test`, `npm run lint`, and `npm run build` exit with code 0',
        ],
      },
      {
        id: 'code-review-polish',
        name: 'Code Review & Polish',
        emoji: '🔍',
        executionMode: 'review_gate',
        targetRole: 'reviewer',
        maxParallelism: 1,
        tokenSharePct: 15,
        estimatedMinutes: 5,
        expectedBehaviors: ['thinking', 'reporting', 'meeting'],
        objective:
          'Perform an independent high-signal code review for regressions, boundary bugs, theme consistency, and UX polish.',
        fileScopeHint: 'Full branch diff inspection + surgical polish',
        promptTemplate:
          'Review the net branch diff against the mission brief. Verify boundary conditions, accessibility, theme variables, and absence of stray files before approving the gate.',
        deliverables: [
          'High-confidence diff review checklist',
          'Surgical polish fixes (if any)',
          'Final sign-off summary ready for merge',
        ],
        exitCriteria: [
          'Zero high-severity defects or unhandled edge cases',
          'Reviewer explicitly approves gate',
        ],
      },
    ],
    tags: ['parallel', 'subagents', 'disjoint-scopes', 'full-stack'],
  },

  // 2. Bug Triage -> Repro -> Surgical Fix
  {
    id: 'bug-hunt',
    name: 'Bug Triage → Repro → Surgical Fix',
    shortLabel: 'Bug Hunt',
    emoji: '🐞',
    category: 'reliability',
    tagline: 'Root-cause trace → deterministic failing test → minimal surgical patch → regression gate.',
    description:
      'Enforces disciplined test-first debugging: isolate the exact root cause before touching code, lock the symptom in a failing test, land the smallest complete fix, and verify zero regressions.',
    defaultTaskBrief:
      'Isolate the reported defect, reproduce it deterministically in Vitest, apply a surgical root-cause fix, and verify adjacent flows.',
    defaultGuardrails: {
      maxSubagents: 2,
      maxTokensBudget: 90_000,
      timeoutMinutes: 20,
    },
    guardrailBounds: {
      maxSubagents: [1, 4],
      maxTokensBudget: [20_000, 300_000],
      timeoutMinutes: [5, 90],
    },
    roleRules: {
      lead: {
        role: 'lead',
        label: 'Diagnostician Lead',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'o3', 'gpt-5', 'sonnet'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'debugging', 'thinking', 'researching'],
        description: 'Traces call graphs and state transitions to pinpoint the exact fault mechanism.',
      },
      worker: {
        role: 'worker',
        label: 'Repro & Patch Engineer',
        minCount: 1,
        maxCount: 2,
        preferredModels: ['codex', 'sonnet', 'gpt-5', 'gemini'],
        preferPrimaryAgent: false,
        preferredBehaviors: ['idle', 'debugging', 'working'],
        description: 'Authors the minimal failing test reproduction and implements the surgical fix.',
      },
      reviewer: {
        role: 'reviewer',
        label: 'Regression Gatekeeper',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'sonnet', 'gpt-5', 'claude'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'thinking', 'reporting'],
        description: 'Confirms root-cause alignment, minimal blast radius, and clean regression suite.',
      },
    },
    stages: [
      {
        id: 'root-cause-trace',
        name: 'Root-Cause Trace',
        emoji: '🔬',
        executionMode: 'sequential',
        targetRole: 'lead',
        maxParallelism: 1,
        tokenSharePct: 25,
        estimatedMinutes: 5,
        expectedBehaviors: ['researching', 'debugging', 'thinking'],
        objective:
          'Trace execution paths, state transitions, and inputs from symptom back to the exact offending invariant.',
        fileScopeHint: 'Read-only trace across suspect modules and logs',
        promptTemplate:
          'Do NOT edit production code yet. Trace the symptom end-to-end, cite exact `file:line` locations, and formulate a falsifiable root-cause hypothesis.',
        deliverables: [
          'End-to-end call trace with exact file and line citations',
          'Confirmed root-cause explanation vs ruled-out hypotheses',
        ],
        exitCriteria: [
          'Exact defective condition identified with concrete reproduction inputs',
        ],
      },
      {
        id: 'failing-test-repro',
        name: 'Failing Test Reproduction',
        emoji: '🎯',
        executionMode: 'sequential',
        targetRole: 'worker',
        maxParallelism: 1,
        tokenSharePct: 25,
        estimatedMinutes: 5,
        expectedBehaviors: ['debugging', 'working'],
        objective:
          'Write a focused automated test that deterministically fails on the current bug for the right reason.',
        fileScopeHint: 'src/__tests__/** (test files only)',
        promptTemplate:
          'Write a minimal unit or component test capturing the exact bug trigger and expected behavior. Run Vitest and confirm the new test fails before applying any fix.',
        deliverables: [
          'Deterministic reproduction test case',
          'Captured failure output proving the test hits the root cause',
        ],
        exitCriteria: [
          'Reproduction test fails reliably without production changes',
        ],
      },
      {
        id: 'minimal-patch',
        name: 'Minimal Patch',
        emoji: '🩹',
        executionMode: 'sequential',
        targetRole: 'worker',
        maxParallelism: 1,
        tokenSharePct: 30,
        estimatedMinutes: 6,
        expectedBehaviors: ['working', 'debugging'],
        objective:
          'Apply a surgical, complete fix addressing the root cause without drive-by refactors.',
        fileScopeHint: 'Target defective module(s) only',
        promptTemplate:
          'Implement the minimal complete code change that fixes the root cause and turns the reproduction test green. Avoid unrelated formatting or architectural churn.',
        deliverables: [
          'Surgical production fix',
          'Passing reproduction test run',
        ],
        exitCriteria: [
          'Reproduction test now passes and diff contains zero unrelated changes',
        ],
      },
      {
        id: 'regression-check',
        name: 'Regression Check',
        emoji: '🛡️',
        executionMode: 'review_gate',
        targetRole: 'reviewer',
        maxParallelism: 1,
        tokenSharePct: 20,
        estimatedMinutes: 4,
        expectedBehaviors: ['thinking', 'debugging', 'reporting'],
        objective:
          'Validate neighboring edge cases, full test/lint suite health, and absence of secondary regressions.',
        fileScopeHint: 'Full test suite + patch audit',
        promptTemplate:
          'Audit the patch and test coverage for sibling edge cases (null inputs, race conditions, boundary values). Run full test and lint checks before approving.',
        deliverables: [
          'Full regression suite pass report',
          'Blast-radius & edge-case sign-off',
        ],
        exitCriteria: [
          'All tests and lint checks pass with reviewer gate approval',
        ],
      },
    ],
    tags: ['debugging', 'tdd', 'root-cause', 'surgical-fix'],
  },

  // 3. Parallel Codebase & Security Audit
  {
    id: 'red-team-audit',
    name: 'Parallel Codebase & Security Audit',
    shortLabel: 'Red-Team Audit',
    emoji: '🛡️',
    category: 'security',
    tagline: 'Attack Surface Scan + Logic Bug Review + Performance Bottleneck Check → Deduplicated Report.',
    description:
      'Fans out specialized audit subagents in parallel across security attack surfaces, subtle state/logic bugs, and runtime bottlenecks, then synthesizes a deduplicated, severity-ranked findings report.',
    defaultTaskBrief:
      'Audit API routes, gateway WebSocket/SSE handlers, and client rendering paths for exploitable vulnerabilities, logic flaws, and bottlenecks.',
    defaultGuardrails: {
      maxSubagents: 3,
      maxTokensBudget: 140_000,
      timeoutMinutes: 25,
    },
    guardrailBounds: {
      maxSubagents: [1, 6],
      maxTokensBudget: [30_000, 400_000],
      timeoutMinutes: [5, 90],
    },
    roleRules: {
      lead: {
        role: 'lead',
        label: 'Audit Lead',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'gpt-5', 'o3', 'sonnet'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'researching', 'thinking'],
        description: 'Maps trust boundaries, untrusted inputs, and critical execution paths for the audit crew.',
      },
      worker: {
        role: 'worker',
        label: 'Audit Specialists',
        minCount: 1,
        maxCount: 3,
        preferredModels: ['opus', 'sonnet', 'gpt-5', 'codex', 'gemini'],
        preferPrimaryAgent: false,
        preferredBehaviors: ['idle', 'researching', 'debugging', 'thinking'],
        description: 'Executes parallel Attack Surface Scan, Logic Bug Review, and Performance Bottleneck Check.',
      },
      reviewer: {
        role: 'reviewer',
        label: 'Findings Triage Lead',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['opus', 'gpt-5', 'sonnet', 'claude'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'thinking', 'reporting'],
        description: 'Eliminates false positives, deduplicates overlapping findings, and ranks severity.',
      },
    },
    stages: [
      {
        id: 'threat-surface-mapping',
        name: 'Trust Boundary & Scope Map',
        emoji: '🗺️',
        executionMode: 'sequential',
        targetRole: 'lead',
        maxParallelism: 1,
        tokenSharePct: 15,
        estimatedMinutes: 4,
        expectedBehaviors: ['researching', 'thinking'],
        objective:
          'Inventory external entry points, auth/CSRF guards, gateway RPC surfaces, and high-frequency render loops.',
        fileScopeHint: 'Read-only inventory of src/app/api/**, src/middleware.ts, src/lib/**, src/hooks/**',
        promptTemplate:
          'Map all untrusted inputs, API endpoints, WebSocket/SSE streams, and state stores so parallel audit specialists have concrete target manifests.',
        deliverables: [
          'Trust-boundary & entry-point inventory',
          'Target file manifests for Security, Logic, and Performance tracks',
        ],
        exitCriteria: [
          'All external entry points and privileged operations cataloged',
        ],
      },
      {
        id: 'parallel-audit-fanout',
        name: 'Parallel Audit Fan-Out (Security + Logic + Perf)',
        emoji: '⚡',
        executionMode: 'parallel_fanout',
        targetRole: 'worker',
        maxParallelism: 3,
        tokenSharePct: 55,
        estimatedMinutes: 14,
        expectedBehaviors: ['researching', 'debugging', 'thinking'],
        objective:
          'Run Attack Surface Scan, Logic Bug Review, and Performance Bottleneck Check concurrently with concrete proof-of-concept evidence.',
        fileScopeHint: 'Read-only deep inspection per assigned audit lens',
        promptTemplate:
          'Execute your assigned audit lens deeply. Report only high-confidence findings backed by exact `file:line` citations, trigger scenarios, and concrete remediation steps.',
        deliverables: [
          'Evidence-backed findings with `file:line` citations',
          'Concrete exploit / failure / bottleneck reproduction path per finding',
          'Recommended surgical fix per finding',
        ],
        exitCriteria: [
          'Every reported finding includes verifiable code evidence and impact rating',
        ],
        workstreamSlots: [
          {
            slotId: 'attack-surface-scan',
            label: 'Attack Surface Scan',
            focus: 'Auth/CSRF bypass, injection/XSS, SSRF, path traversal, secret exposure, and rate-limit gaps',
            scopeHint: 'src/app/api/**, src/middleware.ts, src/lib/csrf.ts, src/lib/rate-limiter.ts',
          },
          {
            slotId: 'logic-bug-review',
            label: 'Logic Bug Review',
            focus: 'State desyncs, race conditions, stale closures, unhandled rejections, and off-by-one invariants',
            scopeHint: 'src/lib/**, src/hooks/**, src/components/**',
          },
          {
            slotId: 'perf-bottleneck-check',
            label: 'Performance Bottleneck Check',
            focus: 'Unbounded array/memory growth, redundant re-renders, polling storms, and canvas/worker stalls',
            scopeHint: 'src/engine/**, src/workers/**, src/hooks/**, src/components/**',
          },
        ],
      },
      {
        id: 'deduplicated-findings-report',
        name: 'Deduplicated Findings Report',
        emoji: '📋',
        executionMode: 'review_gate',
        targetRole: 'reviewer',
        maxParallelism: 1,
        tokenSharePct: 30,
        estimatedMinutes: 7,
        expectedBehaviors: ['thinking', 'reporting', 'meeting'],
        objective:
          'Merge all parallel audit tracks into a single deduplicated, false-positive-filtered report ranked by severity (Critical / High / Medium / Low).',
        fileScopeHint: 'Synthesis & verification across reported `file:line` locations',
        promptTemplate:
          'Cross-verify every candidate finding from Attack Surface Scan, Logic Bug Review, and Performance Bottleneck Check. Drop speculative noise, merge duplicates sharing a root cause, and publish a prioritized remediation plan.',
        deliverables: [
          'Deduplicated findings table (Severity, Category, Location, Evidence, Fix)',
          'Filtered false-positive log with rationale',
          'Prioritized remediation action list',
        ],
        exitCriteria: [
          'Zero duplicate root causes and 100% verified `file:line` citations',
        ],
      },
    ],
    tags: ['security', 'red-team', 'logic-audit', 'performance', 'parallel-fanout'],
  },

  // 4. Token-Aware Context Hygiene Sweep
  {
    id: 'context-hygiene',
    name: 'Token-Aware Context Hygiene Sweep',
    shortLabel: 'Context Hygiene',
    emoji: '🧹',
    category: 'hygiene',
    tagline: 'Checkpoint summaries, dead branch pruning, and doc sync under strict token ceilings.',
    description:
      'Prevents context-window bloat and stale repository drift across long-running agent fleets: compacts session checkpoints, inventories dead/merged branches, and syncs docs within a strict token ceiling.',
    defaultTaskBrief:
      'Compact bloated session context into crisp checkpoints, prune stale merged branches/artifacts, and sync repository documentation within strict token guardrails.',
    defaultGuardrails: {
      maxSubagents: 3,
      maxTokensBudget: 48_000,
      timeoutMinutes: 15,
    },
    guardrailBounds: {
      maxSubagents: [1, 4],
      maxTokensBudget: [12_000, 150_000],
      timeoutMinutes: [5, 45],
    },
    roleRules: {
      lead: {
        role: 'lead',
        label: 'Context Steward',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['sonnet', 'gpt-5', 'gemini', 'flash', 'haiku'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'thinking', 'researching'],
        description: 'Audits context-window pressure, token burn rates, and stale workspace artifacts.',
      },
      worker: {
        role: 'worker',
        label: 'Hygiene Workers',
        minCount: 1,
        maxCount: 3,
        preferredModels: ['flash', 'haiku', 'sonnet', 'codex', 'gpt-5'],
        preferPrimaryAgent: false,
        preferredBehaviors: ['idle', 'working'],
        description: 'Executes concise checkpoint summaries, dead branch cleanup checks, and doc updates.',
      },
      reviewer: {
        role: 'reviewer',
        label: 'Budget & Safety Auditor',
        minCount: 1,
        maxCount: 1,
        preferredModels: ['sonnet', 'opus', 'gpt-5', 'claude'],
        preferPrimaryAgent: true,
        preferredBehaviors: ['idle', 'reporting', 'thinking'],
        description: 'Verifies zero unmerged work loss, accurate docs, and strict compliance with token ceilings.',
      },
    },
    stages: [
      {
        id: 'token-context-inventory',
        name: 'Context & Token Pressure Audit',
        emoji: '📊',
        executionMode: 'sequential',
        targetRole: 'lead',
        maxParallelism: 1,
        tokenSharePct: 25,
        estimatedMinutes: 4,
        expectedBehaviors: ['thinking', 'researching'],
        objective:
          'Measure session context saturation, identify high-burn threads, and list candidate branches/docs needing hygiene.',
        fileScopeHint: 'Concise metadata-only inspection (avoid reading large generated files)',
        promptTemplate:
          'Use targeted status/metadata commands only (no full-file dumps). Identify sessions above 70% context capacity, merged/stale branches, and drifted documentation sections.',
        deliverables: [
          'Session context saturation snapshot',
          'Safe-to-prune merged branch candidates vs active branches',
          'Documentation drift checklist',
        ],
        exitCriteria: [
          'Audit completed under 25% of total token budget ceiling',
        ],
      },
      {
        id: 'parallel-hygiene-sweep',
        name: 'Checkpoint, Branch & Doc Sweep',
        emoji: '🧼',
        executionMode: 'parallel_fanout',
        targetRole: 'worker',
        maxParallelism: 3,
        tokenSharePct: 50,
        estimatedMinutes: 7,
        expectedBehaviors: ['working', 'reporting'],
        objective:
          'Distill durable checkpoint summaries, prune verified dead branches/temp files, and sync docs concisely.',
        fileScopeHint: 'Strictly scoped to checkpoints, git branch hygiene, and Markdown docs',
        promptTemplate:
          'Execute your assigned hygiene track with terse tool outputs (`--quiet`, `--no-pager`, bounded reads) to stay well below your strict per-agent token ceiling.',
        deliverables: [
          'Compacted checkpoint handoff notes',
          'Cleaned dead branches / temporary scratch artifacts',
          'Synchronized README / architecture references',
        ],
        exitCriteria: [
          'Zero unmerged commits touched and per-agent token ceiling respected',
        ],
        workstreamSlots: [
          {
            slotId: 'checkpoint-summaries',
            label: 'Checkpoint Summaries',
            focus: 'Distill active decisions, open blockers, and next steps into compact handoff checkpoints',
            scopeHint: 'Session checkpoints & handoff summaries',
          },
          {
            slotId: 'dead-branch-pruning',
            label: 'Dead Branch Pruning',
            focus: 'Identify fully merged branches and stale temporary files without touching active worktrees',
            scopeHint: 'Merged local branches & temporary scratch artifacts',
          },
          {
            slotId: 'doc-sync',
            label: 'Doc Sync',
            focus: 'Align README, scripts, and exported module docs with current codebase reality',
            scopeHint: 'README.md & docs/**',
          },
        ],
      },
      {
        id: 'hygiene-budget-gate',
        name: 'Token Ceiling & Safety Gate',
        emoji: '✅',
        executionMode: 'review_gate',
        targetRole: 'reviewer',
        maxParallelism: 1,
        tokenSharePct: 25,
        estimatedMinutes: 4,
        expectedBehaviors: ['reporting', 'thinking'],
        objective:
          'Confirm git workspace cleanliness, zero data loss, accurate docs, and adherence to the token budget ceiling.',
        fileScopeHint: 'git status / diff --stat & token budget verification',
        promptTemplate:
          'Verify `git status`, review doc diffs for accuracy, confirm no active worktrees or unmerged branches were removed, and report final token budget utilization.',
        deliverables: [
          'Safety & git cleanliness verification',
          'Final token spend vs ceiling report',
        ],
        exitCriteria: [
          'Total tokens consumed <= maxTokensBudget and workspace verified clean',
        ],
      },
    ],
    tags: ['token-budget', 'checkpoints', 'branch-hygiene', 'docs'],
  },
] as const;

export const PLAYBOOK_MAP: Readonly<Record<string, WorkflowPlaybook>> = Object.freeze(
  Object.fromEntries(BUILT_IN_PLAYBOOKS.map((playbook) => [playbook.id, playbook])),
);

// ---------------------------------------------------------------------------
// Playbook Lookup & Guardrail Helpers
// ---------------------------------------------------------------------------

export function listPlaybooks(): WorkflowPlaybook[] {
  return [...BUILT_IN_PLAYBOOKS];
}

export function getPlaybookById(playbookId: string): WorkflowPlaybook | undefined {
  return PLAYBOOK_MAP[playbookId];
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Clamps partial guardrail overrides cleanly within a playbook's allowed bounds.
 */
export function clampGuardrailBudget(
  playbook: WorkflowPlaybook,
  input?: Partial<PlaybookGuardrailBudget>,
): PlaybookGuardrailBudget {
  const { defaultGuardrails, guardrailBounds } = playbook;
  return {
    maxSubagents: clampNumber(
      input?.maxSubagents ?? defaultGuardrails.maxSubagents,
      guardrailBounds.maxSubagents[0],
      guardrailBounds.maxSubagents[1],
    ),
    maxTokensBudget: clampNumber(
      input?.maxTokensBudget ?? defaultGuardrails.maxTokensBudget,
      guardrailBounds.maxTokensBudget[0],
      guardrailBounds.maxTokensBudget[1],
    ),
    timeoutMinutes: clampNumber(
      input?.timeoutMinutes ?? defaultGuardrails.timeoutMinutes,
      guardrailBounds.timeoutMinutes[0],
      guardrailBounds.timeoutMinutes[1],
    ),
  };
}

/**
 * Computes the token ceiling allocated to a specific stage from total playbook budget.
 */
export function calculateStageTokenCeiling(
  playbook: WorkflowPlaybook,
  stageId: string,
  guardrails?: Partial<PlaybookGuardrailBudget>,
): number {
  const effective = clampGuardrailBudget(playbook, guardrails);
  const stage = playbook.stages.find((item) => item.id === stageId);
  if (!stage) return effective.maxTokensBudget;
  return Math.max(1_000, Math.round((effective.maxTokensBudget * stage.tokenSharePct) / 100));
}

// ---------------------------------------------------------------------------
// Smart Agent Role Matching Engine
// ---------------------------------------------------------------------------

const ANOMALY_BEHAVIORS: ReadonlySet<AgentBehavior> = new Set([
  'panicking',
  'dead',
  'overloaded',
  'reviving',
]);

const ACTIVE_WORK_BEHAVIORS: ReadonlySet<AgentBehavior> = new Set([
  'working',
  'thinking',
  'researching',
  'meeting',
  'deploying',
  'debugging',
  'receiving_task',
  'reporting',
]);

function scoreAgentForRole(
  agent: AgentConfig,
  roleRule: PlaybookRoleRule,
  state?: AgentDashboardState,
): number {
  let score = 50;

  // Send policy check: strongly penalize non-sendable sessions
  if (agent.sendPolicy === 'deny' || state?.sendPolicy === 'deny') {
    score -= 100;
  } else if (agent.sendPolicy === 'allow' || state?.sendPolicy === 'allow') {
    score += 10;
  }

  // Primary vs Subagent affinity
  const isSub = Boolean(agent.isSubagent);
  if (roleRule.preferPrimaryAgent) {
    score += isSub ? -18 : 22;
  } else {
    score += isSub ? 16 : 6;
  }

  // Model match bonus (earlier entries in preferredModels carry slightly higher priority)
  const modelHaystack = `${agent.modelProvider ?? ''} ${agent.model ?? ''}`.toLowerCase();
  roleRule.preferredModels.forEach((needle, idx) => {
    if (modelHaystack.includes(needle.toLowerCase())) {
      score += Math.max(6, 20 - idx * 3);
    }
  });

  // Reasoning / thinking metadata bonus for lead & reviewer
  if (roleRule.role === 'lead' || roleRule.role === 'reviewer') {
    const reasoning = `${agent.reasoningLevel ?? state?.reasoningLevel ?? ''} ${agent.thinkingLevel ?? state?.thinkingLevel ?? ''}`.toLowerCase();
    if (reasoning.includes('high') || reasoning.includes('max') || reasoning.includes('xhigh')) {
      score += 12;
    }
  }

  // Live state health & context headroom awareness
  if (state) {
    if (ANOMALY_BEHAVIORS.has(state.behavior)) {
      score -= 45;
    } else if (state.behavior === 'idle') {
      score += 12; // Immediately available
    } else if (roleRule.preferredBehaviors?.includes(state.behavior)) {
      score += 8;
    }

    if (
      typeof state.contextTokens === 'number' &&
      typeof state.maxContextTokens === 'number' &&
      state.maxContextTokens > 0
    ) {
      const ratio = state.contextTokens / state.maxContextTokens;
      if (ratio >= 0.9) score -= 25;
      else if (ratio >= 0.75) score -= 10;
      else score += 6;
    }
  }

  return score;
}

/**
 * Recommends Lead, Worker, and Reviewer assignments from live `AgentConfig[]`
 * using model capabilities, primary/subagent hierarchy, sendPolicy, and live health.
 */
export function recommendRoleAssignments(
  playbook: WorkflowPlaybook,
  agents: AgentConfig[],
  agentStates?: Record<string, AgentDashboardState>,
  guardrails?: Partial<PlaybookGuardrailBudget>,
): PlaybookRoleAssignments {
  if (agents.length === 0) {
    return { lead: [], worker: [], reviewer: [] };
  }

  const effectiveBudget = clampGuardrailBudget(playbook, guardrails);

  // Prefer agents without sendPolicy === 'deny', falling back to all agents only if all are denied
  const sendable = agents.filter(
    (agent) => agent.sendPolicy !== 'deny' && agentStates?.[agent.id]?.sendPolicy !== 'deny',
  );
  const pool = sendable.length > 0 ? sendable : agents;

  // 1. Pick Lead
  const leadRanked = [...pool].sort(
    (a, b) =>
      scoreAgentForRole(b, playbook.roleRules.lead, agentStates?.[b.id]) -
      scoreAgentForRole(a, playbook.roleRules.lead, agentStates?.[a.id]),
  );
  const leadAgent = leadRanked[0];
  const leadIds = leadAgent ? [leadAgent.id] : [];

  // 2. Pick Reviewer (prefer distinct agent from Lead when >= 2 agents exist)
  const reviewerRanked = [...pool].sort((a, b) => {
    const diff =
      scoreAgentForRole(b, playbook.roleRules.reviewer, agentStates?.[b.id]) -
      scoreAgentForRole(a, playbook.roleRules.reviewer, agentStates?.[a.id]);
    if (pool.length > 1) {
      const aIsLead = leadIds.includes(a.id) ? -15 : 0;
      const bIsLead = leadIds.includes(b.id) ? -15 : 0;
      return diff + (bIsLead - aIsLead);
    }
    return diff;
  });
  const distinctReviewer = reviewerRanked.find((candidate) => !leadIds.includes(candidate.id));
  const reviewerAgent = distinctReviewer ?? reviewerRanked[0];
  const reviewerIds = reviewerAgent ? [reviewerAgent.id] : [];

  // 3. Pick Workers (capped by both role rule maxCount and guardrails.maxSubagents)
  const maxStageFanout = Math.max(
    1,
    ...playbook.stages
      .filter((stage) => stage.targetRole === 'worker')
      .map((stage) => stage.maxParallelism),
  );
  const workerCap = Math.max(
    1,
    Math.min(playbook.roleRules.worker.maxCount, effectiveBudget.maxSubagents, maxStageFanout),
  );

  const workerRanked = [...pool].sort((a, b) => {
    let scoreA = scoreAgentForRole(a, playbook.roleRules.worker, agentStates?.[a.id]);
    let scoreB = scoreAgentForRole(b, playbook.roleRules.worker, agentStates?.[b.id]);
    // Prefer dedicated workers distinct from reviewer/lead when enough agents exist
    if (pool.length > 2) {
      if (reviewerIds.includes(a.id)) scoreA -= 14;
      if (reviewerIds.includes(b.id)) scoreB -= 14;
      if (leadIds.includes(a.id)) scoreA -= 8;
      if (leadIds.includes(b.id)) scoreB -= 8;
    }
    return scoreB - scoreA;
  });

  const workerIds = workerRanked.slice(0, Math.min(workerCap, workerRanked.length)).map((a) => a.id);

  return {
    lead: leadIds,
    worker: workerIds,
    reviewer: reviewerIds,
  };
}

// ---------------------------------------------------------------------------
// Stage Prompt Compiler & Dispatch Plan Builder
// ---------------------------------------------------------------------------

function formatExecutionModeLabel(mode: StageExecutionMode): string {
  switch (mode) {
    case 'parallel_fanout':
      return 'PARALLEL FAN-OUT';
    case 'review_gate':
      return 'REVIEW GATE';
    case 'sequential':
    default:
      return 'SEQUENTIAL';
  }
}

function resolveAgentRosterSummary(
  roleAssignments: PlaybookRoleAssignments | undefined,
  allAgents: AgentConfig[] | undefined,
): string | null {
  if (!roleAssignments) return null;
  const byId = new Map((allAgents ?? []).map((agent) => [agent.id, agent]));
  const formatIds = (ids: string[]) =>
    ids.length === 0
      ? 'unassigned'
      : ids
          .map((id) => {
            const found = byId.get(id);
            return found ? `${found.emoji} ${found.name}` : id;
          })
          .join(', ');

  return `Lead: ${formatIds(roleAssignments.lead)} | Workers: ${formatIds(roleAssignments.worker)} | Reviewer: ${formatIds(roleAssignments.reviewer)}`;
}

/**
 * Compiles a structured, self-contained stage execution prompt ready for
 * direct agent dispatch (`sendChat`), global broadcast (`sendGlobalChat`), or autowork.
 */
export function compileStagePrompt(options: CompileStagePromptOptions): string {
  const {
    playbook,
    stage,
    stageIndex,
    taskBrief,
    guardrails,
    assignedAgent,
    coAssignedAgents = [],
    roleAssignments,
    allAgents,
    workstreamIndex = 0,
    previousStageNotes,
    mode = 'direct',
  } = options;

  const effectiveBudget = clampGuardrailBudget(playbook, guardrails);
  const resolvedIndex =
    typeof stageIndex === 'number'
      ? stageIndex
      : Math.max(0, playbook.stages.findIndex((item) => item.id === stage.id));
  const stageNumber = resolvedIndex + 1;
  const totalStages = playbook.stages.length;
  const stageTokenCeiling = calculateStageTokenCeiling(playbook, stage.id, effectiveBudget);

  const parallelCount = Math.max(1, coAssignedAgents.length || 1);
  const perAgentTokenCeiling =
    stage.executionMode === 'parallel_fanout'
      ? Math.max(1_000, Math.floor(stageTokenCeiling / parallelCount))
      : stageTokenCeiling;

  const mission = (taskBrief ?? '').trim() || playbook.defaultTaskBrief;
  const slots = stage.workstreamSlots ?? [];
  const assignedSlot =
    stage.executionMode === 'parallel_fanout' && slots.length > 0 && mode === 'direct'
      ? slots[workstreamIndex % slots.length]
      : undefined;

  const lines: string[] = [
    `[WORKFLOW PLAYBOOK: ${playbook.emoji} ${playbook.name} | STAGE ${stageNumber}/${totalStages}: ${stage.emoji} ${stage.name}]`,
    `Execution Mode: ${formatExecutionModeLabel(stage.executionMode)} | Target Role: ${stage.targetRole.toUpperCase()}`,
  ];

  if (mode === 'broadcast') {
    lines.push('Dispatch Scope: TEAM BROADCAST KICKOFF');
  } else if (assignedAgent) {
    lines.push(
      `Assigned Agent: ${assignedAgent.emoji} ${assignedAgent.name} (${assignedAgent.id})${
        assignedAgent.model ? ` · model=${assignedAgent.model}` : ''
      }`,
    );
  }

  const rosterLine = resolveAgentRosterSummary(roleAssignments, allAgents);
  if (rosterLine) {
    lines.push(`Crew Roster: ${rosterLine}`);
  }

  lines.push(
    '',
    '## Mission Brief',
    mission,
    '',
    `## Stage ${stageNumber} Objective — ${stage.name}`,
    stage.objective,
    '',
    '## Action Directive',
    stage.promptTemplate,
  );

  if (assignedSlot) {
    const siblings = coAssignedAgents
      .filter((peer) => peer.id !== assignedAgent?.id)
      .map((peer) => `${peer.emoji} ${peer.name}`);

    lines.push(
      '',
      `## Assigned Parallel Workstream (${workstreamIndex + 1}/${parallelCount}): ${assignedSlot.label}`,
      `- Focus: ${assignedSlot.focus}`,
      `- Owned File Scope: ${assignedSlot.scopeHint}`,
      '- Conflict Guard: Do NOT edit files outside your owned scope so sibling subagents merge cleanly.',
    );
    if (siblings.length > 0) {
      lines.push(`- Concurrent Peers: ${siblings.join(', ')}`);
    }
  } else if (mode === 'broadcast' && slots.length > 0) {
    lines.push('', '## Parallel Fan-Out Tracks');
    slots.slice(0, effectiveBudget.maxSubagents).forEach((slot, idx) => {
      lines.push(`${idx + 1}. **${slot.label}** — ${slot.focus} (_Scope: ${slot.scopeHint}_)`);
    });
  } else if (stage.fileScopeHint) {
    lines.push('', `## File Scope Boundary`, `- ${stage.fileScopeHint}`);
  }

  if (previousStageNotes && previousStageNotes.trim()) {
    lines.push('', '## Upstream Stage Handoff Notes', previousStageNotes.trim());
  }

  lines.push('', '## Required Deliverables');
  for (const item of stage.deliverables) {
    lines.push(`- ${item}`);
  }

  lines.push('', '## Stage Exit Criteria');
  for (const criterion of stage.exitCriteria) {
    lines.push(`- ${criterion}`);
  }

  lines.push(
    '',
    '## Guardrail Budgets & Operational Constraints',
    `- Stage Token Ceiling: ${perAgentTokenCeiling.toLocaleString('en-US')} tokens (Playbook total cap: ${effectiveBudget.maxTokensBudget.toLocaleString('en-US')} tokens)`,
    `- Stage Timeout: ${effectiveBudget.timeoutMinutes} minutes`,
    `- Max Parallel Subagents: ${effectiveBudget.maxSubagents}`,
    `- Expected Telemetry States: ${stage.expectedBehaviors.join(', ')}`,
    '- Produce verified work and concrete evidence, not status-only commentary.',
  );

  return lines.join('\n');
}

/**
 * Builds an executable dispatch plan for a playbook stage, generating both
 * tailored per-agent prompts (for `sendChat`) and a unified broadcast prompt (for `sendGlobalChat`).
 */
export function buildStageDispatchPlan(options: {
  playbook: WorkflowPlaybook;
  stageId: string;
  taskBrief?: string;
  guardrails?: Partial<PlaybookGuardrailBudget>;
  roleAssignments: PlaybookRoleAssignments;
  agents: AgentConfig[];
  previousStageNotes?: string;
}): StageDispatchPlan {
  const {
    playbook,
    stageId,
    taskBrief,
    guardrails,
    roleAssignments,
    agents,
    previousStageNotes,
  } = options;

  const effectiveBudget = clampGuardrailBudget(playbook, guardrails);
  const stageIndex = Math.max(
    0,
    playbook.stages.findIndex((item) => item.id === stageId),
  );
  const stage = playbook.stages[stageIndex] ?? playbook.stages[0];
  const stageTokenCeiling = calculateStageTokenCeiling(playbook, stage.id, effectiveBudget);

  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const rawIds = roleAssignments[stage.targetRole] ?? [];
  const cap =
    stage.executionMode === 'parallel_fanout'
      ? Math.max(1, Math.min(stage.maxParallelism, effectiveBudget.maxSubagents))
      : 1;

  const targetAgentIds = rawIds.slice(0, cap);
  const resolvedTargets: AgentConfig[] = targetAgentIds.map(
    (id) =>
      agentById.get(id) ?? {
        id,
        name: id,
        emoji: '🤖',
        color: '#4FC3F7',
        avatar: 'robot',
      },
  );

  const activeCount = Math.max(1, resolvedTargets.length);
  const perAgentTokenCeiling =
    stage.executionMode === 'parallel_fanout'
      ? Math.max(1_000, Math.floor(stageTokenCeiling / activeCount))
      : stageTokenCeiling;

  const slots = stage.workstreamSlots ?? [];
  const dispatches: CompiledAgentDispatch[] = resolvedTargets.map((agent, idx) => {
    const workstreamSlot =
      stage.executionMode === 'parallel_fanout' && slots.length > 0
        ? slots[idx % slots.length]
        : undefined;

    const prompt = compileStagePrompt({
      playbook,
      stage,
      stageIndex,
      taskBrief,
      guardrails: effectiveBudget,
      assignedAgent: agent,
      coAssignedAgents: resolvedTargets,
      roleAssignments,
      allAgents: agents,
      workstreamIndex: idx,
      previousStageNotes,
      mode: 'direct',
    });

    return {
      agentId: agent.id,
      agentName: agent.name,
      agentEmoji: agent.emoji,
      role: stage.targetRole,
      workstreamSlot,
      tokenCeiling: perAgentTokenCeiling,
      prompt,
    };
  });

  const broadcastPrompt = compileStagePrompt({
    playbook,
    stage,
    stageIndex,
    taskBrief,
    guardrails: effectiveBudget,
    coAssignedAgents: resolvedTargets,
    roleAssignments,
    allAgents: agents,
    previousStageNotes,
    mode: 'broadcast',
  });

  return {
    playbookId: playbook.id,
    stageId: stage.id,
    stageIndex,
    executionMode: stage.executionMode,
    targetRole: stage.targetRole,
    stageTokenCeiling,
    perAgentTokenCeiling,
    timeoutMinutes: effectiveBudget.timeoutMinutes,
    dispatches,
    broadcastPrompt,
  };
}

/**
 * Compiles a concise recurring directive compatible with `AutoworkPolicy.directive`.
 */
export function compileAutoworkDirective(
  playbook: WorkflowPlaybook,
  stageId?: string,
  taskBrief?: string,
  guardrails?: Partial<PlaybookGuardrailBudget>,
): string {
  const stage =
    (stageId ? playbook.stages.find((item) => item.id === stageId) : undefined) ??
    playbook.stages[0];
  const budget = clampGuardrailBudget(playbook, guardrails);
  const ceiling = calculateStageTokenCeiling(playbook, stage.id, budget);
  const mission = (taskBrief ?? '').trim() || playbook.defaultTaskBrief;

  return [
    `[${playbook.name} · ${stage.name}] ${mission}`,
    `Objective: ${stage.objective}`,
    `Action: ${stage.promptTemplate}`,
    `Guardrails: Stay <= ${ceiling.toLocaleString('en-US')} tokens, <= ${budget.maxSubagents} subagents, timeout ${budget.timeoutMinutes}m.`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Playbook Run State Machine & Live Telemetry Tracker
// ---------------------------------------------------------------------------

/**
 * Initializes a fresh `PlaybookRunState` for tracking multi-stage execution.
 */
export function createPlaybookRunState(options: {
  playbook: WorkflowPlaybook;
  taskBrief?: string;
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  guardrails?: Partial<PlaybookGuardrailBudget>;
  roleAssignments?: PlaybookRoleAssignments;
  now?: number;
}): PlaybookRunState {
  const {
    playbook,
    taskBrief,
    agents = [],
    agentStates,
    guardrails,
    roleAssignments,
    now = Date.now(),
  } = options;

  const effectiveBudget = clampGuardrailBudget(playbook, guardrails);
  const resolvedRoles =
    roleAssignments ??
    recommendRoleAssignments(playbook, agents, agentStates, effectiveBudget);

  const stageRuns: PlaybookStageRun[] = playbook.stages.map((stage) => {
    const cap =
      stage.executionMode === 'parallel_fanout'
        ? Math.max(1, Math.min(stage.maxParallelism, effectiveBudget.maxSubagents))
        : 1;
    const assignedAgentIds = (resolvedRoles[stage.targetRole] ?? []).slice(0, cap);

    return {
      stageId: stage.id,
      stageName: stage.name,
      executionMode: stage.executionMode,
      targetRole: stage.targetRole,
      status: 'pending',
      assignedAgentIds,
      tokenCeiling: calculateStageTokenCeiling(playbook, stage.id, effectiveBudget),
      tokensUsed: 0,
      dispatchedPrompts: [],
    };
  });

  return {
    runId: `run-${playbook.id}-${now}`,
    playbookId: playbook.id,
    playbookName: playbook.name,
    taskBrief: (taskBrief ?? '').trim() || playbook.defaultTaskBrief,
    status: 'idle',
    currentStageIndex: 0,
    guardrails: effectiveBudget,
    roleAssignments: resolvedRoles,
    stageRuns,
    startedAt: null,
    updatedAt: now,
    totalTokensUsed: 0,
  };
}

/**
 * Transitions the target stage into execution (`running` or `awaiting_review` for review gates)
 * and records all compiled prompt dispatches.
 */
export function launchPlaybookStage(
  run: PlaybookRunState,
  playbook: WorkflowPlaybook,
  agents: AgentConfig[],
  options?: {
    stageIndex?: number;
    dispatchMode?: 'direct' | 'broadcast';
    now?: number;
  },
): { run: PlaybookRunState; plan: StageDispatchPlan } {
  const now = options?.now ?? Date.now();
  const dispatchMode = options?.dispatchMode ?? 'direct';
  const stageIndex = clampNumber(
    options?.stageIndex ?? run.currentStageIndex,
    0,
    Math.max(0, playbook.stages.length - 1),
  );
  const stage = playbook.stages[stageIndex];
  const prevStageNotes = stageIndex > 0 ? run.stageRuns[stageIndex - 1]?.notes : undefined;

  const plan = buildStageDispatchPlan({
    playbook,
    stageId: stage.id,
    taskBrief: run.taskBrief,
    guardrails: run.guardrails,
    roleAssignments: run.roleAssignments,
    agents,
    previousStageNotes: prevStageNotes,
  });

  const nextStageStatus: StageRunStatus =
    stage.executionMode === 'review_gate' ? 'awaiting_review' : 'running';

  const newRecords: DispatchedStagePromptRecord[] =
    dispatchMode === 'broadcast' || plan.dispatches.length === 0
      ? [
          {
            agentId: 'broadcast',
            agentName: 'All Agents (Global Broadcast)',
            role: stage.targetRole,
            mode: 'broadcast',
            prompt: plan.broadcastPrompt,
            timestamp: now,
          },
        ]
      : plan.dispatches.map((item) => ({
          agentId: item.agentId,
          agentName: item.agentName,
          role: item.role,
          workstreamLabel: item.workstreamSlot?.label,
          mode: 'direct',
          prompt: item.prompt,
          timestamp: now,
        }));

  const nextStageRuns = run.stageRuns.map((entry, idx) => {
    if (idx !== stageIndex) return entry;
    return {
      ...entry,
      status: nextStageStatus,
      assignedAgentIds: plan.dispatches.map((d) => d.agentId),
      tokenCeiling: plan.stageTokenCeiling,
      startedAt: entry.startedAt ?? now,
      dispatchedPrompts: [...entry.dispatchedPrompts, ...newRecords],
    };
  });

  const nextRun: PlaybookRunState = {
    ...run,
    status: stage.executionMode === 'review_gate' ? 'awaiting_review' : 'running',
    currentStageIndex: stageIndex,
    stageRuns: nextStageRuns,
    startedAt: run.startedAt ?? now,
    updatedAt: now,
  };

  return { run: nextRun, plan };
}

/**
 * Marks a stage completed (or approves a `review_gate` stage) and advances `currentStageIndex`.
 */
export function completePlaybookStage(
  run: PlaybookRunState,
  playbook: WorkflowPlaybook,
  options?: {
    stageIndex?: number;
    tokensUsed?: number;
    notes?: string;
    now?: number;
  },
): PlaybookRunState {
  const now = options?.now ?? Date.now();
  const stageIndex = clampNumber(
    options?.stageIndex ?? run.currentStageIndex,
    0,
    Math.max(0, playbook.stages.length - 1),
  );

  const nextStageRuns = run.stageRuns.map((entry, idx) => {
    if (idx !== stageIndex) return entry;
    const tokensUsed =
      typeof options?.tokensUsed === 'number' && options.tokensUsed >= 0
        ? Math.round(options.tokensUsed)
        : entry.tokensUsed;
    return {
      ...entry,
      status: 'completed' as const,
      tokensUsed,
      startedAt: entry.startedAt ?? now,
      completedAt: now,
      notes: options?.notes !== undefined ? options.notes : entry.notes,
    };
  });

  const totalTokensUsed = nextStageRuns.reduce((sum, item) => sum + item.tokensUsed, 0);
  const allCompleted = nextStageRuns.every(
    (item) => item.status === 'completed' || item.status === 'skipped',
  );
  const nextPendingIdx = nextStageRuns.findIndex(
    (item, idx) => idx > stageIndex && item.status !== 'completed' && item.status !== 'skipped',
  );
  const fallbackPendingIdx = nextStageRuns.findIndex(
    (item) => item.status !== 'completed' && item.status !== 'skipped',
  );

  const nextIndex = allCompleted
    ? playbook.stages.length - 1
    : nextPendingIdx !== -1
      ? nextPendingIdx
      : fallbackPendingIdx !== -1
        ? fallbackPendingIdx
        : stageIndex;

  return {
    ...run,
    status: allCompleted ? 'completed' : 'running',
    currentStageIndex: nextIndex,
    stageRuns: nextStageRuns,
    updatedAt: now,
    completedAt: allCompleted ? now : run.completedAt,
    totalTokensUsed,
  };
}

/**
 * Marks a stage as failed and surfaces the failure status on the run.
 */
export function failPlaybookStage(
  run: PlaybookRunState,
  options?: {
    stageIndex?: number;
    reason?: string;
    now?: number;
  },
): PlaybookRunState {
  const now = options?.now ?? Date.now();
  const stageIndex = clampNumber(
    options?.stageIndex ?? run.currentStageIndex,
    0,
    Math.max(0, run.stageRuns.length - 1),
  );

  const nextStageRuns = run.stageRuns.map((entry, idx) => {
    if (idx !== stageIndex) return entry;
    return {
      ...entry,
      status: 'failed' as const,
      completedAt: now,
      notes: options?.reason ?? entry.notes,
    };
  });

  return {
    ...run,
    status: 'failed',
    stageRuns: nextStageRuns,
    updatedAt: now,
  };
}

/**
 * Correlates live `AgentDashboardState` telemetry with the active playbook run
 * to track what assigned agents are doing right now and monitor token burn vs guardrails.
 */
export function evaluateLiveRunProgress(
  run: PlaybookRunState,
  playbook: WorkflowPlaybook,
  agents: AgentConfig[],
  agentStates?: Record<string, AgentDashboardState>,
): PlaybookLiveTelemetry {
  const stage = playbook.stages[run.currentStageIndex] ?? null;
  const stageRun = run.stageRuns[run.currentStageIndex];
  const assignedIds =
    stageRun && stageRun.assignedAgentIds.length > 0
      ? stageRun.assignedAgentIds
      : stage
        ? run.roleAssignments[stage.targetRole] ?? []
        : [];

  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  const expectedSet = new Set<AgentBehavior>(stage?.expectedBehaviors ?? []);

  const agentSnapshots: AgentLiveTelemetrySnapshot[] = assignedIds.map((agentId) => {
    const agent = agentById.get(agentId);
    const state = agentStates?.[agentId];
    const behavior: AgentBehavior = state?.behavior ?? 'idle';
    const contextUtilizationPct =
      state &&
      typeof state.contextTokens === 'number' &&
      typeof state.maxContextTokens === 'number' &&
      state.maxContextTokens > 0
        ? Math.min(100, Math.round((state.contextTokens / state.maxContextTokens) * 100))
        : null;

    return {
      agentId,
      agentName: agent?.name ?? agentId,
      agentEmoji: agent?.emoji ?? '🤖',
      behavior,
      isMatchingExpectedBehavior: expectedSet.has(behavior),
      isAnomaly: ANOMALY_BEHAVIORS.has(behavior),
      totalTokens: state?.totalTokens ?? 0,
      contextUtilizationPct,
      toolName: state?.toolName ?? null,
      statusSummary: state?.statusSummary,
    };
  });

  const observedStageTokens = agentSnapshots.reduce((sum, snap) => sum + snap.totalTokens, 0);
  const allRoleAgentIds = new Set<string>([
    ...run.roleAssignments.lead,
    ...run.roleAssignments.worker,
    ...run.roleAssignments.reviewer,
  ]);
  const liveFleetTokens = Array.from(allRoleAgentIds).reduce(
    (sum, id) => sum + (agentStates?.[id]?.totalTokens ?? 0),
    0,
  );

  const totalObservedTokens = Math.max(run.totalTokensUsed, liveFleetTokens);
  const budgetUtilizationPct =
    run.guardrails.maxTokensBudget > 0
      ? Math.round((totalObservedTokens / run.guardrails.maxTokensBudget) * 100)
      : 0;

  return {
    activeStageId: stage?.id ?? null,
    assignedCount: agentSnapshots.length,
    workingCount: agentSnapshots.filter((s) => ACTIVE_WORK_BEHAVIORS.has(s.behavior)).length,
    matchingBehaviorCount: agentSnapshots.filter((s) => s.isMatchingExpectedBehavior).length,
    anomalyCount: agentSnapshots.filter((s) => s.isAnomaly).length,
    observedStageTokens,
    totalObservedTokens,
    budgetUtilizationPct,
    isNearBudgetCeiling: budgetUtilizationPct >= 80 && budgetUtilizationPct <= 100,
    isOverBudgetCeiling: budgetUtilizationPct > 100,
    agentSnapshots,
  };
}
