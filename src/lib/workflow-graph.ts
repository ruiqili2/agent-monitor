// ============================================================================
// Workflow Graph & Multi-Agent Subagent Topology Engine
// Reconstructs coordinator -> subagent hierarchies, infers workflow patterns
// and stages, computes deterministic 2D DAG layouts, and tracks handoffs.
// ============================================================================

import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
} from './types';
import { isActiveBehavior, summarizeExecution } from './state-mapper';

// ---------------------------------------------------------------------------
// Core Workflow Types
// ---------------------------------------------------------------------------

export type WorkflowPattern =
  | 'single'
  | 'parallel_fanout'
  | 'sequential_pipeline'
  | 'hierarchical_swarm'
  | 'review_loop';

export type WorkflowStage =
  | 'plan'
  | 'delegate'
  | 'execute'
  | 'verify'
  | 'synthesize'
  | 'blocked';

export type OrderedWorkflowStage = Exclude<WorkflowStage, 'blocked'>;

export type WorkflowEdgeStatus =
  | 'active_delegation'
  | 'streaming_result'
  | 'waiting_barrier'
  | 'completed'
  | 'error';

export type HandoffKind =
  | 'spawn'
  | 'delegation'
  | 'barrier_wait'
  | 'barrier_complete'
  | 'report_back'
  | 'error_escalation';

export type WorkflowNodeRole =
  | 'coordinator'
  | 'subagent'
  | 'verifier'
  | 'peer'
  | 'orphan_subagent';

export interface HandoffEvent {
  id: string;
  kind: HandoffKind;
  fromAgentId: string;
  fromAgentName: string;
  fromAgentEmoji: string;
  toAgentId: string;
  toAgentName: string;
  toAgentEmoji: string;
  summary: string;
  promptPreview?: string;
  toolName?: string | null;
  tokensDelta?: number;
  timestamp: number;
  stage?: WorkflowStage;
  edgeStatus?: WorkflowEdgeStatus;
}

export interface SubtreeRollup {
  descendantCount: number;
  activeDescendants: number;
  completedTasks: number;
  failedTasks: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  progressPct: number;
}

export interface WorkflowNode {
  id: string;
  agent: AgentConfig;
  state: AgentDashboardState | undefined;
  behavior: AgentBehavior;
  role: WorkflowNodeRole;
  depth: number;
  parentId: string | null;
  rootId: string;
  childIds: string[];
  hiddenChildCount: number;
  isCollapsed: boolean;
  isOrphan: boolean;
  isBottleneck: boolean;
  isBlocked: boolean;
  bottleneckReason?: string;
  stage: WorkflowStage;
  column: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  contextTokens: number;
  maxContextTokens: number;
  contextSaturationPct: number;
  toolName: string | null;
  toolPhase: string | null;
  statusSummary: string;
  subtree: SubtreeRollup;
}

export interface WorkflowEdge {
  id: string;
  sourceId: string;
  targetId: string;
  status: WorkflowEdgeStatus;
  label: string;
  isAnimated: boolean;
  handoffCount: number;
  lastHandoffAt?: number;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  pathD: string;
}

export interface WorkflowStageInfo {
  stage: OrderedWorkflowStage;
  label: string;
  emoji: string;
  status: 'completed' | 'active' | 'upcoming' | 'blocked';
  agentIds: string[];
}

export interface WorkflowTopologyTotals {
  totalAgents: number;
  visibleAgents: number;
  coordinators: number;
  subagents: number;
  peers: number;
  orphans: number;
  activeAgents: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface WorkflowTopology {
  nodes: WorkflowNode[];
  allNodes: WorkflowNode[];
  nodeMap: Record<string, WorkflowNode>;
  edges: WorkflowEdge[];
  allEdges: WorkflowEdge[];
  rootIds: string[];
  coordinatorIds: string[];
  standalonePeerIds: string[];
  orphanIds: string[];
  maxDepth: number;
  pattern: WorkflowPattern;
  currentStage: WorkflowStage;
  stagePipeline: WorkflowStageInfo[];
  stageProgressPct: number;
  activeConcurrency: number;
  fanOutWidth: number;
  peakFanOutParentId: string | null;
  bottleneckNodeIds: string[];
  blockedNodeIds: string[];
  handoffs: HandoffEvent[];
  canvasWidth: number;
  canvasHeight: number;
  totals: WorkflowTopologyTotals;
}

export interface BuildWorkflowTopologyOptions {
  handoffs?: HandoffEvent[];
  collapsedNodeIds?: Iterable<string>;
  nodeWidth?: number;
  nodeHeight?: number;
  horizontalGap?: number;
  verticalGap?: number;
  paddingX?: number;
  paddingY?: number;
}

// ---------------------------------------------------------------------------
// Metadata Constants for UI Consumers
// ---------------------------------------------------------------------------

export const WORKFLOW_STAGE_ORDER: readonly OrderedWorkflowStage[] = [
  'plan',
  'delegate',
  'execute',
  'verify',
  'synthesize',
] as const;

export const WORKFLOW_STAGE_META: Record<
  WorkflowStage,
  { label: string; emoji: string; description: string; progressBase: number }
> = {
  plan: {
    label: 'Plan',
    emoji: '🧭',
    description: 'Decomposing goals, scoping context, and selecting tools',
    progressBase: 15,
  },
  delegate: {
    label: 'Delegate',
    emoji: '📋',
    description: 'Spawning subagents and dispatching scoped assignments',
    progressBase: 35,
  },
  execute: {
    label: 'Execute',
    emoji: '⚡',
    description: 'Running parallel tool calls, edits, and research tasks',
    progressBase: 60,
  },
  verify: {
    label: 'Verify',
    emoji: '🧪',
    description: 'Executing tests, fact-checks, and security/code reviews',
    progressBase: 82,
  },
  synthesize: {
    label: 'Synthesize',
    emoji: '✨',
    description: 'Merging subagent outputs into final deliverable',
    progressBase: 96,
  },
  blocked: {
    label: 'Blocked',
    emoji: '🚨',
    description: 'Halted by execution error, crash, or context overload',
    progressBase: 50,
  },
};

export const WORKFLOW_PATTERN_META: Record<
  WorkflowPattern,
  { label: string; emoji: string; description: string }
> = {
  single: {
    label: 'Single Agent',
    emoji: '🎯',
    description: 'Standalone execution without active subagent delegation',
  },
  parallel_fanout: {
    label: 'Parallel Fan-Out',
    emoji: '⚡',
    description: 'Coordinator dispatching concurrent specialist subagents',
  },
  sequential_pipeline: {
    label: 'Sequential Pipeline',
    emoji: '⛓️',
    description: 'Ordered stage-by-stage handoff across specialist agents',
  },
  hierarchical_swarm: {
    label: 'Hierarchical Swarm',
    emoji: '🕸️',
    description: 'Multi-tier coordinator and nested sub-coordinator tree',
  },
  review_loop: {
    label: 'Review Loop',
    emoji: '🔁',
    description: 'Iterative verification, critique, and targeted fix cycle',
  },
};

export const EDGE_STATUS_META: Record<
  WorkflowEdgeStatus,
  { label: string; shortLabel: string; cssColor: string; animated: boolean }
> = {
  active_delegation: {
    label: 'Active Delegation',
    shortLabel: 'Delegating',
    cssColor: 'var(--accent-primary)',
    animated: true,
  },
  streaming_result: {
    label: 'Streaming Result',
    shortLabel: 'Reporting',
    cssColor: 'var(--accent-success)',
    animated: true,
  },
  waiting_barrier: {
    label: 'Waiting Barrier',
    shortLabel: 'Barrier Wait',
    cssColor: 'var(--accent-warning)',
    animated: false,
  },
  completed: {
    label: 'Completed',
    shortLabel: 'Done',
    cssColor: 'var(--accent-success)',
    animated: false,
  },
  error: {
    label: 'Error / Blocked',
    shortLabel: 'Error',
    cssColor: 'var(--accent-danger)',
    animated: true,
  },
};

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

const VERIFIER_REGEX =
  /\b(verif(?:y|ier|ication)|test(?:s|er|ing)?|qa|review(?:er|ing)?|audit(?:or)?|security|fact[-_\s]?check(?:er)?|critic|lint(?:er)?|benchmark|repro)\b/i;

const SYNTHESIS_REGEX =
  /\b(synthesi[sz](?:e|er|ing)|summar(?:y|ize|izing)|consolidat(?:e|ing)|final(?:iz(?:e|ing)|\s+report)|merg(?:e|ing))\b/i;

const REVIEW_REVISION_REGEX =
  /\b(revision|re-check|recheck|changes\s+requested|retry|retrying|fix\s+after|audit\s+finding|regression|escalat)\b/i;

const DEFAULT_NODE_WIDTH = 236;
const DEFAULT_NODE_HEIGHT = 118;
const DEFAULT_HORIZONTAL_GAP = 92;
const DEFAULT_VERTICAL_GAP = 26;
const DEFAULT_PADDING_X = 28;
const DEFAULT_PADDING_Y = 28;

function canonicalSessionLookupKey(key: string): string {
  if (key.includes('subagent')) return key;
  const parts = key.split(':');
  if (parts[0] === 'agent' && parts[1]) {
    return parts.slice(0, 2).join(':');
  }
  return key;
}

function inferParentSessionKeyFromKey(key?: string | null): string | null {
  if (!key) return null;
  const parts = key.split(':');
  const idx = parts.lastIndexOf('subagent');
  if (idx <= 1) return null;
  return parts.slice(0, idx).join(':');
}

function extractAgentNamespaceKey(key?: string | null): string | null {
  if (!key) return null;
  const parts = key.split(':');
  if (parts[0] === 'agent' && parts[1]) {
    return `agent:${parts[1]}`;
  }
  return null;
}

function isHardAnomalyBehavior(behavior: AgentBehavior): boolean {
  return behavior === 'panicking' || behavior === 'dead' || behavior === 'overloaded';
}

function isActiveExecutionBehavior(behavior: AgentBehavior): boolean {
  return isActiveBehavior(behavior) || behavior === 'reviving';
}

export function isVerifierAgent(
  agent: AgentConfig,
  state?: AgentDashboardState,
): boolean {
  const haystack = [
    agent.name,
    agent.label ?? '',
    agent.displayName ?? '',
    agent.derivedTitle ?? '',
    state?.currentTask?.title ?? '',
    state?.toolName ?? '',
    state?.statusSummary ?? '',
  ].join(' ');
  return VERIFIER_REGEX.test(haystack);
}

function isSynthesisActivity(
  agent: AgentConfig,
  state?: AgentDashboardState,
): boolean {
  const haystack = [
    agent.name,
    agent.label ?? '',
    agent.derivedTitle ?? '',
    state?.currentTask?.title ?? '',
    state?.statusSummary ?? '',
    agent.lastMessagePreview ?? '',
  ].join(' ');
  return SYNTHESIS_REGEX.test(haystack);
}

function resolveTokens(state?: AgentDashboardState): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  contextTokens: number;
  maxContextTokens: number;
  contextSaturationPct: number;
} {
  if (!state) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      contextTokens: 0,
      maxContextTokens: 128000,
      contextSaturationPct: 0,
    };
  }

  const historyInput = state.tokenUsage?.reduce((sum, item) => sum + item.input, 0) ?? 0;
  const historyOutput = state.tokenUsage?.reduce((sum, item) => sum + item.output, 0) ?? 0;

  const inputTokens =
    typeof state.inputTokens === 'number'
      ? state.inputTokens
      : historyInput > 0
        ? historyInput
        : Math.round((state.totalTokens ?? 0) * 0.65);

  const outputTokens =
    typeof state.outputTokens === 'number'
      ? state.outputTokens
      : historyOutput > 0
        ? historyOutput
        : Math.max(0, (state.totalTokens ?? 0) - inputTokens);

  const totalTokens =
    typeof state.totalTokens === 'number' && state.totalTokens > 0
      ? state.totalTokens
      : inputTokens + outputTokens;

  const maxContextTokens =
    typeof state.maxContextTokens === 'number' && state.maxContextTokens > 0
      ? state.maxContextTokens
      : typeof state.contextTokens === 'number' && state.contextTokens > 128000
        ? 200000
        : 128000;

  const contextTokens =
    typeof state.contextTokens === 'number' && state.contextTokens > 0
      ? state.contextTokens
      : Math.min(totalTokens, maxContextTokens);

  const contextSaturationPct = Math.min(
    100,
    Math.max(0, Math.round((contextTokens / maxContextTokens) * 100)),
  );

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    contextTokens,
    maxContextTokens,
    contextSaturationPct,
  };
}

function hasCompletedWork(state?: AgentDashboardState, totalTokens = 0): boolean {
  if (!state) return false;
  if (totalTokens > 0) return true;
  if (state.totalTasks > 0 && !state.currentTask) return true;
  return state.taskHistory.some((task) => task.status === 'completed');
}

// ---------------------------------------------------------------------------
// Hierarchy & Cycle-Safe Forest Reconstruction
// ---------------------------------------------------------------------------

interface HierarchyResolution {
  parentMap: Map<string, string | null>;
  childrenMap: Map<string, string[]>;
  depthMap: Map<string, number>;
  rootMap: Map<string, string>;
  orphanIds: Set<string>;
}

function reconstructHierarchy(agents: AgentConfig[]): HierarchyResolution {
  const byId = new Map<string, AgentConfig>();
  const orderMap = new Map<string, number>();
  const bySessionKey = new Map<string, AgentConfig>();

  agents.forEach((agent, index) => {
    byId.set(agent.id, agent);
    orderMap.set(agent.id, index);
    if (agent.sessionKey) {
      bySessionKey.set(agent.sessionKey, agent);
      const canonical = canonicalSessionLookupKey(agent.sessionKey);
      if (!bySessionKey.has(canonical)) {
        bySessionKey.set(canonical, agent);
      }
    }
  });

  // Reverse index from parent.subagentIds -> parent.id
  const reverseSubagentParent = new Map<string, string>();
  for (const agent of agents) {
    for (const subId of agent.subagentIds ?? []) {
      if (subId !== agent.id && byId.has(subId) && !reverseSubagentParent.has(subId)) {
        reverseSubagentParent.set(subId, agent.id);
      }
    }
  }

  const parentMap = new Map<string, string | null>();
  const orphanIds = new Set<string>();

  for (const agent of agents) {
    const hasExplicitParentHint =
      (Boolean(agent.parentId) && agent.parentId !== agent.id) ||
      Boolean(agent.parentSessionKey) ||
      Boolean(agent.sessionKey?.includes(':subagent:'));

    const intendedSubagent =
      Boolean(agent.isSubagent) ||
      (agent.depth ?? 0) >= 1 ||
      hasExplicitParentHint ||
      reverseSubagentParent.has(agent.id);

    let resolvedParentId: string | null = null;

    if (agent.parentId && agent.parentId !== agent.id && byId.has(agent.parentId)) {
      resolvedParentId = agent.parentId;
    } else if (reverseSubagentParent.has(agent.id)) {
      resolvedParentId = reverseSubagentParent.get(agent.id) ?? null;
    } else if (agent.parentSessionKey) {
      const candidate =
        bySessionKey.get(agent.parentSessionKey) ??
        bySessionKey.get(canonicalSessionLookupKey(agent.parentSessionKey));
      if (candidate && candidate.id !== agent.id) {
        resolvedParentId = candidate.id;
      }
    } else {
      const inferredKey = inferParentSessionKeyFromKey(agent.sessionKey);
      if (inferredKey) {
        const candidate =
          bySessionKey.get(inferredKey) ??
          bySessionKey.get(canonicalSessionLookupKey(inferredKey));
        if (candidate && candidate.id !== agent.id) {
          resolvedParentId = candidate.id;
        }
      }
    }

    // Orphan detection & ancestor recovery
    if (intendedSubagent && !resolvedParentId) {
      orphanIds.add(agent.id);

      if (agent.rootId && agent.rootId !== agent.id && byId.has(agent.rootId)) {
        resolvedParentId = agent.rootId;
      } else {
        const nsKey =
          extractAgentNamespaceKey(agent.parentSessionKey) ??
          extractAgentNamespaceKey(agent.sessionKey);
        const nsCandidate = nsKey ? bySessionKey.get(nsKey) : undefined;
        if (nsCandidate && nsCandidate.id !== agent.id) {
          resolvedParentId = nsCandidate.id;
        }
      }
    }

    parentMap.set(agent.id, resolvedParentId);
  }

  // Deterministic cycle detection & breaking
  for (const agent of agents) {
    const visited = new Set<string>();
    const chain: string[] = [];
    let cursor: string | null = agent.id;

    while (cursor) {
      if (visited.has(cursor)) {
        const cycleStartIdx = chain.indexOf(cursor);
        const cycleMembers = chain.slice(cycleStartIdx);

        // Pick best root candidate among cycle members:
        // lowest declared depth, non-subagent first, then earliest input index.
        let chosenRoot = cycleMembers[0];
        for (const memberId of cycleMembers.slice(1)) {
          const currentBest = byId.get(chosenRoot)!;
          const candidate = byId.get(memberId)!;
          const bestScore =
            ((currentBest.depth ?? 0) * 100) +
            (currentBest.isSubagent ? 50 : 0) +
            (orderMap.get(chosenRoot) ?? 0);
          const candidateScore =
            ((candidate.depth ?? 0) * 100) +
            (candidate.isSubagent ? 50 : 0) +
            (orderMap.get(memberId) ?? 0);
          if (candidateScore < bestScore) {
            chosenRoot = memberId;
          }
        }

        parentMap.set(chosenRoot, null);
        break;
      }

      visited.add(cursor);
      chain.push(cursor);
      cursor = parentMap.get(cursor) ?? null;
    }
  }

  // Build ordered children map
  const childrenMap = new Map<string, string[]>();
  for (const agent of agents) {
    childrenMap.set(agent.id, []);
  }
  for (const agent of agents) {
    const pId = parentMap.get(agent.id);
    if (pId && childrenMap.has(pId)) {
      childrenMap.get(pId)!.push(agent.id);
    }
  }

  // Top-down depth and rootId calculation
  const depthMap = new Map<string, number>();
  const rootMap = new Map<string, string>();

  const assignDepth = (nodeId: string, rootId: string, depth: number, guard: Set<string>) => {
    if (guard.has(nodeId)) return;
    guard.add(nodeId);
    depthMap.set(nodeId, depth);
    rootMap.set(nodeId, rootId);
    for (const childId of childrenMap.get(nodeId) ?? []) {
      assignDepth(childId, rootId, depth + 1, guard);
    }
  };

  for (const agent of agents) {
    if (!parentMap.get(agent.id)) {
      assignDepth(agent.id, agent.id, 0, new Set());
    }
  }

  // Safety pass in case any disconnected island remained
  for (const agent of agents) {
    if (!depthMap.has(agent.id)) {
      parentMap.set(agent.id, null);
      assignDepth(agent.id, agent.id, 0, new Set());
    }
  }

  return { parentMap, childrenMap, depthMap, rootMap, orphanIds };
}

// ---------------------------------------------------------------------------
// Stage, Pattern & Edge Inference
// ---------------------------------------------------------------------------

function inferNodeStage(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  behavior: AgentBehavior,
  childIds: string[],
  childBehaviors: AgentBehavior[],
  childTokensSum: number,
  ownTotalTokens: number,
): WorkflowStage {
  if (isHardAnomalyBehavior(behavior)) {
    return 'blocked';
  }

  if (behavior === 'receiving_task') {
    return 'delegate';
  }

  if (childIds.length > 0) {
    const anyChildBlocked = childBehaviors.some((b) => isHardAnomalyBehavior(b));
    const anyChildActive = childBehaviors.some((b) => isActiveExecutionBehavior(b));
    const anyChildReceiving = childBehaviors.some((b) => b === 'receiving_task');

    if (anyChildBlocked && !anyChildActive) {
      return 'blocked';
    }
    if (isSynthesisActivity(agent, state) && (behavior === 'reporting' || behavior === 'working' || behavior === 'deploying')) {
      return 'synthesize';
    }
    if (behavior === 'meeting' || (anyChildReceiving && childTokensSum === 0)) {
      return 'delegate';
    }
    if (behavior === 'thinking' && !anyChildActive && childTokensSum === 0) {
      return 'plan';
    }
    if (!anyChildActive && childTokensSum > 0 && (behavior === 'reporting' || behavior === 'deploying' || behavior === 'idle')) {
      return 'synthesize';
    }
    if (anyChildActive) {
      return 'execute';
    }
    return ownTotalTokens > 0 ? 'execute' : 'plan';
  }

  if (isVerifierAgent(agent, state)) {
    if (isActiveExecutionBehavior(behavior)) {
      return 'verify';
    }
    if (hasCompletedWork(state, ownTotalTokens)) {
      return 'synthesize';
    }
    return 'plan';
  }

  if (behavior === 'debugging') {
    return 'verify';
  }

  if (isSynthesisActivity(agent, state) && isActiveExecutionBehavior(behavior)) {
    return 'synthesize';
  }

  if (behavior === 'reporting') {
    return 'synthesize';
  }

  if (behavior === 'thinking' && ownTotalTokens < 1500) {
    return 'plan';
  }

  if (isActiveExecutionBehavior(behavior)) {
    return 'execute';
  }

  return hasCompletedWork(state, ownTotalTokens) ? 'synthesize' : 'plan';
}

function computeEdgeStatus(
  sourceNode: WorkflowNode,
  targetNode: WorkflowNode,
  siblingNodes: WorkflowNode[],
): { status: WorkflowEdgeStatus; label: string; isAnimated: boolean } {
  const targetBehavior = targetNode.behavior;

  if (isHardAnomalyBehavior(targetBehavior) || targetNode.isBlocked) {
    return {
      status: 'error',
      label: targetNode.toolName ? `Failed: ${targetNode.toolName}` : 'Error / Blocked',
      isAnimated: true,
    };
  }

  if (targetBehavior === 'reporting') {
    return {
      status: 'streaming_result',
      label: 'Reporting Result',
      isAnimated: true,
    };
  }

  if (targetBehavior === 'receiving_task') {
    return {
      status: 'active_delegation',
      label: 'Dispatching Task',
      isAnimated: true,
    };
  }

  if (isActiveExecutionBehavior(targetBehavior)) {
    const detail = targetNode.toolName
      ? `${targetNode.toolName}`
      : EDGE_STATUS_META.active_delegation.shortLabel;
    return {
      status: 'active_delegation',
      label: detail,
      isAnimated: true,
    };
  }

  const targetFinished = hasCompletedWork(targetNode.state, targetNode.totalTokens);
  const siblingsStillRunning = siblingNodes.some(
    (sib) =>
      sib.id !== targetNode.id &&
      (isActiveExecutionBehavior(sib.behavior) || isHardAnomalyBehavior(sib.behavior)),
  );

  if (targetFinished && siblingsStillRunning) {
    return {
      status: 'waiting_barrier',
      label: 'Waiting at Barrier',
      isAnimated: false,
    };
  }

  if (targetFinished) {
    return {
      status: 'completed',
      label: 'Completed',
      isAnimated: false,
    };
  }

  if (isActiveExecutionBehavior(sourceNode.behavior) || siblingsStillRunning) {
    return {
      status: 'waiting_barrier',
      label: 'Queued',
      isAnimated: false,
    };
  }

  return {
    status: 'waiting_barrier',
    label: 'Standby',
    isAnimated: false,
  };
}

function inferOverallStage(
  allNodes: WorkflowNode[],
  coordinatorIds: string[],
): WorkflowStage {
  if (allNodes.length === 0) return 'plan';

  const blockedNodes = allNodes.filter((n) => isHardAnomalyBehavior(n.behavior));
  const healthyActiveNodes = allNodes.filter(
    (n) => isActiveExecutionBehavior(n.behavior) && !isHardAnomalyBehavior(n.behavior),
  );

  if (blockedNodes.length > 0) {
    const coordinatorBlocked = blockedNodes.some((n) => coordinatorIds.includes(n.id));
    if (coordinatorBlocked || healthyActiveNodes.length === 0) {
      return 'blocked';
    }
    // Even if siblings are active, if a critical subagent crashed/panicked, surface blocked
    if (blockedNodes.some((n) => n.behavior === 'panicking' || n.behavior === 'dead')) {
      return 'blocked';
    }
  }

  const subagents = allNodes.filter((n) => n.depth >= 1);
  const coordinators = allNodes.filter((n) => coordinatorIds.includes(n.id));

  // Check active verifier subagents
  const activeVerifiers = allNodes.filter(
    (n) =>
      isActiveExecutionBehavior(n.behavior) &&
      (n.role === 'verifier' || n.behavior === 'debugging' || n.stage === 'verify'),
  );
  const activeNonVerifiers = subagents.filter(
    (n) =>
      isActiveExecutionBehavior(n.behavior) &&
      n.role !== 'verifier' &&
      n.behavior !== 'debugging' &&
      n.behavior !== 'receiving_task',
  );

  if (activeVerifiers.length > 0 && activeNonVerifiers.length === 0) {
    return 'verify';
  }

  // Synthesis check: coordinator synthesizing after subagents worked, or dedicated synthesizer active
  const activeSynthesizer = allNodes.find(
    (n) => isActiveExecutionBehavior(n.behavior) && isSynthesisActivity(n.agent, n.state),
  );
  if (activeSynthesizer && activeNonVerifiers.length <= 1) {
    if (activeSynthesizer.depth === 0 || isSynthesisActivity(activeSynthesizer.agent, activeSynthesizer.state)) {
      return 'synthesize';
    }
  }

  if (subagents.length > 0) {
    const anySubagentActive = subagents.some(
      (n) => isActiveExecutionBehavior(n.behavior) && n.behavior !== 'reporting',
    );
    const anySubagentWorked = subagents.some((n) => hasCompletedWork(n.state, n.totalTokens));
    const anyReceiving = subagents.some((n) => n.behavior === 'receiving_task');
    const anyCoordinatorDelegating = coordinators.some((n) => n.behavior === 'meeting');

    if ((anyReceiving || anyCoordinatorDelegating) && activeNonVerifiers.length === 0 && !anySubagentWorked) {
      return 'delegate';
    }

    if (anyReceiving && activeNonVerifiers.length === 0) {
      return 'delegate';
    }

    if (!anySubagentActive && anySubagentWorked) {
      return 'synthesize';
    }

    if (anySubagentActive) {
      return 'execute';
    }

    return coordinators.some((c) => c.behavior === 'meeting') ? 'delegate' : 'plan';
  }

  // Standalone / single-agent fallback
  const soloStages = allNodes.map((n) => n.stage);
  if (soloStages.includes('verify')) return 'verify';
  if (soloStages.includes('execute')) return 'execute';
  if (soloStages.includes('delegate')) return 'delegate';
  if (soloStages.includes('synthesize') && allNodes.some((n) => n.totalTokens > 0)) {
    return 'synthesize';
  }
  return 'plan';
}

function inferWorkflowPattern(
  allNodes: WorkflowNode[],
  allEdges: WorkflowEdge[],
  coordinatorIds: string[],
  maxDepth: number,
  fanOutWidth: number,
  events: ActivityEvent[],
  handoffs: HandoffEvent[],
): WorkflowPattern {
  if (allNodes.length <= 1 || allEdges.length === 0) {
    return 'single';
  }

  const hasVerifierNode = allNodes.some((n) => n.role === 'verifier');
  const hasRevisionSignal =
    handoffs.some((h) => h.kind === 'error_escalation') ||
    events.some((e) => e.type === 'task_fail' || e.type === 'error' || REVIEW_REVISION_REGEX.test(e.message)) ||
    allNodes.some(
      (n) =>
        n.behavior === 'debugging' ||
        n.behavior === 'reviving' ||
        REVIEW_REVISION_REGEX.test(n.statusSummary),
    );

  // Multi-tier branching tree or multi-coordinator fleet -> hierarchical_swarm
  if ((maxDepth >= 2 && fanOutWidth >= 2) || (coordinatorIds.length >= 2 && allEdges.length >= 3)) {
    return 'hierarchical_swarm';
  }

  // Review loop: verifier/reviewer present alongside revision/debugging/error feedback
  if (hasVerifierNode && hasRevisionSignal) {
    return 'review_loop';
  }

  // Linear chain (e.g. A -> B or A -> B -> C with max branching 1) -> sequential_pipeline
  if (fanOutWidth <= 1) {
    return 'sequential_pipeline';
  }

  // Staged pipeline under a single coordinator: >= 2 children where at most 1 child executes
  // at a time while earlier siblings already completed and later siblings haven't started.
  const subagents = allNodes.filter((n) => n.depth >= 1);
  const activeSubagents = subagents.filter((n) => isActiveExecutionBehavior(n.behavior));
  const completedSubagents = subagents.filter(
    (n) => !isActiveExecutionBehavior(n.behavior) && hasCompletedWork(n.state, n.totalTokens),
  );
  const unstartedSubagents = subagents.filter(
    (n) => !isActiveExecutionBehavior(n.behavior) && !hasCompletedWork(n.state, n.totalTokens),
  );

  if (
    maxDepth === 1 &&
    activeSubagents.length === 1 &&
    completedSubagents.length >= 1 &&
    unstartedSubagents.length >= 1
  ) {
    return 'sequential_pipeline';
  }

  return 'parallel_fanout';
}

function buildStagePipeline(
  currentStage: WorkflowStage,
  allNodes: WorkflowNode[],
): { pipeline: WorkflowStageInfo[]; progressPct: number } {
  const stageBuckets: Record<OrderedWorkflowStage, string[]> = {
    plan: [],
    delegate: [],
    execute: [],
    verify: [],
    synthesize: [],
  };

  for (const node of allNodes) {
    const mappedStage: OrderedWorkflowStage =
      node.stage === 'blocked' ? 'execute' : node.stage;
    stageBuckets[mappedStage].push(node.id);
  }

  // Determine which ordered index corresponds to the current stage
  let activeIdx = WORKFLOW_STAGE_ORDER.indexOf(
    currentStage === 'blocked' ? 'execute' : currentStage,
  );
  if (activeIdx < 0) activeIdx = 0;

  if (currentStage === 'blocked') {
    // Place the block marker on verify if a verifier blocked, otherwise execute
    const blockedVerifiers = allNodes.some(
      (n) => isHardAnomalyBehavior(n.behavior) && n.role === 'verifier',
    );
    activeIdx = blockedVerifiers ? 3 : 2;
  }

  const pipeline: WorkflowStageInfo[] = WORKFLOW_STAGE_ORDER.map((stage, idx) => {
    const meta = WORKFLOW_STAGE_META[stage];
    let status: WorkflowStageInfo['status'];
    if (idx < activeIdx) {
      status = 'completed';
    } else if (idx === activeIdx) {
      status = currentStage === 'blocked' ? 'blocked' : 'active';
    } else {
      status = 'upcoming';
    }

    return {
      stage,
      label: meta.label,
      emoji: meta.emoji,
      status,
      agentIds: stageBuckets[stage],
    };
  });

  const progressPct = WORKFLOW_STAGE_META[currentStage].progressBase;
  return { pipeline, progressPct };
}

// ---------------------------------------------------------------------------
// Handoff Extraction & Synthesis
// ---------------------------------------------------------------------------

function buildHandoffs(
  allNodes: WorkflowNode[],
  nodeMap: Record<string, WorkflowNode>,
  allEdges: WorkflowEdge[],
  events: ActivityEvent[],
  explicitHandoffs?: HandoffEvent[],
): HandoffEvent[] {
  const mergedById = new Map<string, HandoffEvent>();

  if (explicitHandoffs) {
    for (const h of explicitHandoffs) {
      mergedById.set(h.id, h);
    }
  }

  // Convert relevant ActivityEvents on parent/child pairs into structured HandoffEvents
  for (const ev of events) {
    const actor = nodeMap[ev.agentId];
    if (!actor) continue;

    const parent = actor.parentId ? nodeMap[actor.parentId] : undefined;
    if (!parent && actor.childIds.length === 0) continue;

    const id = `handoff-ev-${ev.id}`;
    if (mergedById.has(id)) continue;

    if (parent) {
      if (ev.type === 'task_start') {
        mergedById.set(id, {
          id,
          kind: 'delegation',
          fromAgentId: parent.id,
          fromAgentName: parent.agent.name,
          fromAgentEmoji: parent.agent.emoji,
          toAgentId: actor.id,
          toAgentName: actor.agent.name,
          toAgentEmoji: actor.agent.emoji,
          summary: ev.message,
          toolName: actor.toolName,
          timestamp: ev.timestamp,
          stage: 'delegate',
          edgeStatus: 'active_delegation',
        });
      } else if (ev.type === 'task_complete') {
        mergedById.set(id, {
          id,
          kind: 'report_back',
          fromAgentId: actor.id,
          fromAgentName: actor.agent.name,
          fromAgentEmoji: actor.agent.emoji,
          toAgentId: parent.id,
          toAgentName: parent.agent.name,
          toAgentEmoji: parent.agent.emoji,
          summary: ev.message,
          tokensDelta: actor.totalTokens > 0 ? actor.totalTokens : undefined,
          timestamp: ev.timestamp,
          stage: 'synthesize',
          edgeStatus: 'completed',
        });
      } else if (ev.type === 'task_fail' || ev.type === 'error') {
        mergedById.set(id, {
          id,
          kind: 'error_escalation',
          fromAgentId: actor.id,
          fromAgentName: actor.agent.name,
          fromAgentEmoji: actor.agent.emoji,
          toAgentId: parent.id,
          toAgentName: parent.agent.name,
          toAgentEmoji: parent.agent.emoji,
          summary: ev.message,
          toolName: actor.toolName,
          timestamp: ev.timestamp,
          stage: 'blocked',
          edgeStatus: 'error',
        });
      }
    }
  }

  // Ensure every parent-child edge has at least one live structural handoff entry
  // when explicit handoffs don't already cover that pair.
  for (const edge of allEdges) {
    const source = nodeMap[edge.sourceId];
    const target = nodeMap[edge.targetId];
    if (!source || !target) continue;

    const alreadyCovered = Array.from(mergedById.values()).some(
      (h) =>
        (h.fromAgentId === source.id && h.toAgentId === target.id) ||
        (h.fromAgentId === target.id && h.toAgentId === source.id),
    );
    if (alreadyCovered) continue;

    const ts = target.state?.lastActivity || source.state?.lastActivity || 1;
    const synthId = `handoff-live-${source.id}-${target.id}`;

    if (edge.status === 'error') {
      mergedById.set(synthId, {
        id: synthId,
        kind: 'error_escalation',
        fromAgentId: target.id,
        fromAgentName: target.agent.name,
        fromAgentEmoji: target.agent.emoji,
        toAgentId: source.id,
        toAgentName: source.agent.name,
        toAgentEmoji: source.agent.emoji,
        summary: target.statusSummary || 'Subagent reported an execution error',
        toolName: target.toolName,
        timestamp: ts,
        stage: 'blocked',
        edgeStatus: 'error',
      });
    } else if (edge.status === 'streaming_result' || edge.status === 'completed') {
      mergedById.set(synthId, {
        id: synthId,
        kind: 'report_back',
        fromAgentId: target.id,
        fromAgentName: target.agent.name,
        fromAgentEmoji: target.agent.emoji,
        toAgentId: source.id,
        toAgentName: source.agent.name,
        toAgentEmoji: source.agent.emoji,
        summary:
          target.agent.lastMessagePreview ||
          target.statusSummary ||
          `Completed assigned subtask (${target.totalTokens.toLocaleString()} tokens)`,
        tokensDelta: target.totalTokens > 0 ? target.totalTokens : undefined,
        timestamp: ts,
        stage: target.stage,
        edgeStatus: edge.status,
      });
    } else if (edge.status === 'waiting_barrier') {
      mergedById.set(synthId, {
        id: synthId,
        kind: 'barrier_wait',
        fromAgentId: target.id,
        fromAgentName: target.agent.name,
        fromAgentEmoji: target.agent.emoji,
        toAgentId: source.id,
        toAgentName: source.agent.name,
        toAgentEmoji: source.agent.emoji,
        summary:
          target.totalTokens > 0
            ? `${target.agent.name} finished branch; waiting at parent barrier`
            : `${target.agent.name} queued behind upstream stage`,
        timestamp: ts,
        stage: target.stage,
        edgeStatus: 'waiting_barrier',
      });
    } else {
      mergedById.set(synthId, {
        id: synthId,
        kind: target.behavior === 'receiving_task' ? 'spawn' : 'delegation',
        fromAgentId: source.id,
        fromAgentName: source.agent.name,
        fromAgentEmoji: source.agent.emoji,
        toAgentId: target.id,
        toAgentName: target.agent.name,
        toAgentEmoji: target.agent.emoji,
        summary:
          target.state?.currentTask?.title ||
          target.statusSummary ||
          `Delegated subtask to ${target.agent.name}`,
        promptPreview: target.agent.derivedTitle ?? target.agent.lastMessagePreview ?? undefined,
        toolName: target.toolName,
        timestamp: ts,
        stage: target.stage,
        edgeStatus: 'active_delegation',
      });
    }
  }

  // Check if all children of any coordinator completed -> emit barrier_complete if not present
  for (const node of allNodes) {
    if (node.childIds.length < 2) continue;
    const children = node.childIds.map((id) => nodeMap[id]).filter(Boolean);
    const allChildrenDone = children.every(
      (c) => !isActiveExecutionBehavior(c.behavior) && !isHardAnomalyBehavior(c.behavior) && c.totalTokens > 0,
    );
    const barrierId = `handoff-barrier-done-${node.id}`;
    if (allChildrenDone && !mergedById.has(barrierId) && !explicitHandoffs?.some((h) => h.kind === 'barrier_complete' && h.toAgentId === node.id)) {
      const latestChildTs = Math.max(...children.map((c) => c.state?.lastActivity || 1));
      mergedById.set(barrierId, {
        id: barrierId,
        kind: 'barrier_complete',
        fromAgentId: children[children.length - 1].id,
        fromAgentName: `${children.length} Subagents`,
        fromAgentEmoji: '🏁',
        toAgentId: node.id,
        toAgentName: node.agent.name,
        toAgentEmoji: node.agent.emoji,
        summary: `All ${children.length} parallel branches joined at ${node.agent.name}`,
        tokensDelta: children.reduce((sum, c) => sum + c.totalTokens, 0),
        timestamp: latestChildTs + 1,
        stage: 'synthesize',
        edgeStatus: 'completed',
      });
    }
  }

  return Array.from(mergedById.values()).sort((a, b) => b.timestamp - a.timestamp);
}

// ---------------------------------------------------------------------------
// Deterministic 2D Layered Tree / DAG Layout
// ---------------------------------------------------------------------------

function computeBezierPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
): string {
  const dx = Math.max(40, Math.abs(targetX - sourceX) * 0.5);
  const c1x = sourceX + dx;
  const c2x = targetX - dx;
  return `M ${sourceX} ${sourceY} C ${c1x} ${sourceY}, ${c2x} ${targetY}, ${targetX} ${targetY}`;
}

function layoutVisibleGraph(
  orderedRootIds: string[],
  nodeMap: Record<string, WorkflowNode>,
  collapsedSet: Set<string>,
  dims: {
    nodeWidth: number;
    nodeHeight: number;
    horizontalGap: number;
    verticalGap: number;
    paddingX: number;
    paddingY: number;
  },
): {
  visibleNodes: WorkflowNode[];
  canvasWidth: number;
  canvasHeight: number;
} {
  const visibleSet = new Set<string>();
  let nextLeafRow = 0;

  const countDescendants = (nodeId: string): number => {
    const node = nodeMap[nodeId];
    if (!node) return 0;
    let total = node.childIds.length;
    for (const childId of node.childIds) {
      total += countDescendants(childId);
    }
    return total;
  };

  const placeSubtree = (nodeId: string): number => {
    const node = nodeMap[nodeId];
    visibleSet.add(nodeId);
    node.column = node.depth;
    node.width = dims.nodeWidth;
    node.height = dims.nodeHeight;

    const isCollapsed = collapsedSet.has(nodeId) && node.childIds.length > 0;
    node.isCollapsed = isCollapsed;
    node.hiddenChildCount = isCollapsed ? countDescendants(nodeId) : 0;

    if (node.childIds.length === 0 || isCollapsed) {
      const assignedRow = nextLeafRow;
      node.row = assignedRow;
      nextLeafRow += 1;
      return assignedRow;
    }

    const childRows: number[] = [];
    for (const childId of node.childIds) {
      childRows.push(placeSubtree(childId));
    }

    const centerRow = (childRows[0] + childRows[childRows.length - 1]) / 2;
    node.row = centerRow;
    return centerRow;
  };

  orderedRootIds.forEach((rootId, idx) => {
    if (idx > 0) {
      const prevRoot = nodeMap[orderedRootIds[idx - 1]];
      const currRoot = nodeMap[rootId];
      // Add visual breathing room between distinct multi-agent swarms
      if ((prevRoot?.childIds.length ?? 0) > 0 || (currRoot?.childIds.length ?? 0) > 0) {
        nextLeafRow += 0.35;
      }
    }
    placeSubtree(rootId);
  });

  const visibleNodes: WorkflowNode[] = [];
  let maxRight = dims.paddingX + dims.nodeWidth;
  let maxBottom = dims.paddingY + dims.nodeHeight;

  for (const id of visibleSet) {
    const node = nodeMap[id];
    node.x = Math.round(dims.paddingX + node.column * (dims.nodeWidth + dims.horizontalGap));
    node.y = Math.round(dims.paddingY + node.row * (dims.nodeHeight + dims.verticalGap));
    maxRight = Math.max(maxRight, node.x + node.width);
    maxBottom = Math.max(maxBottom, node.y + node.height);
    visibleNodes.push(node);
  }

  return {
    visibleNodes,
    canvasWidth: Math.max(480, maxRight + dims.paddingX),
    canvasHeight: Math.max(240, maxBottom + dims.paddingY),
  };
}

// ---------------------------------------------------------------------------
// Main Entry Point: buildWorkflowTopology
// ---------------------------------------------------------------------------

export function buildWorkflowTopology(
  agents: AgentConfig[],
  agentStates: Record<string, AgentDashboardState> = {},
  events: ActivityEvent[] = [],
  options: BuildWorkflowTopologyOptions = {},
): WorkflowTopology {
  const dims = {
    nodeWidth: options.nodeWidth ?? DEFAULT_NODE_WIDTH,
    nodeHeight: options.nodeHeight ?? DEFAULT_NODE_HEIGHT,
    horizontalGap: options.horizontalGap ?? DEFAULT_HORIZONTAL_GAP,
    verticalGap: options.verticalGap ?? DEFAULT_VERTICAL_GAP,
    paddingX: options.paddingX ?? DEFAULT_PADDING_X,
    paddingY: options.paddingY ?? DEFAULT_PADDING_Y,
  };

  const collapsedSet = new Set<string>(options.collapsedNodeIds ?? []);

  if (agents.length === 0) {
    const { pipeline, progressPct } = buildStagePipeline('plan', []);
    return {
      nodes: [],
      allNodes: [],
      nodeMap: {},
      edges: [],
      allEdges: [],
      rootIds: [],
      coordinatorIds: [],
      standalonePeerIds: [],
      orphanIds: [],
      maxDepth: 0,
      pattern: 'single',
      currentStage: 'plan',
      stagePipeline: pipeline,
      stageProgressPct: progressPct,
      activeConcurrency: 0,
      fanOutWidth: 0,
      peakFanOutParentId: null,
      bottleneckNodeIds: [],
      blockedNodeIds: [],
      handoffs: options.handoffs ? [...options.handoffs] : [],
      canvasWidth: 480,
      canvasHeight: 240,
      totals: {
        totalAgents: 0,
        visibleAgents: 0,
        coordinators: 0,
        subagents: 0,
        peers: 0,
        orphans: 0,
        activeAgents: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      },
    };
  }

  const { parentMap, childrenMap, depthMap, rootMap, orphanIds } =
    reconstructHierarchy(agents);

  const nodeMap: Record<string, WorkflowNode> = {};
  const allNodes: WorkflowNode[] = [];

  // First pass: construct base WorkflowNode records
  for (const agent of agents) {
    const state = agentStates[agent.id];
    const behavior: AgentBehavior = state?.behavior ?? 'idle';
    const depth = depthMap.get(agent.id) ?? 0;
    const parentId = parentMap.get(agent.id) ?? null;
    const rootId = rootMap.get(agent.id) ?? agent.id;
    const childIds = childrenMap.get(agent.id) ?? [];
    const isOrphan = orphanIds.has(agent.id);

    let role: WorkflowNodeRole;
    if (isOrphan && parentId === null) {
      role = 'orphan_subagent';
    } else if (depth === 0 && childIds.length > 0) {
      role = 'coordinator';
    } else if (depth === 0) {
      role = 'peer';
    } else if (isVerifierAgent(agent, state)) {
      role = 'verifier';
    } else {
      role = 'subagent';
    }

    const tokens = resolveTokens(state);
    const toolName = state?.toolName ?? null;
    const toolPhase = state?.toolPhase ?? null;
    const statusSummary =
      state?.statusSummary ??
      summarizeExecution({
        behavior,
        isSubagent: depth >= 1 || Boolean(agent.isSubagent),
        agentEventData: toolName ? { name: toolName, phase: toolPhase } : null,
      });

    const node: WorkflowNode = {
      id: agent.id,
      agent,
      state,
      behavior,
      role,
      depth,
      parentId,
      rootId,
      childIds,
      hiddenChildCount: 0,
      isCollapsed: false,
      isOrphan,
      isBottleneck: false,
      isBlocked: isHardAnomalyBehavior(behavior),
      stage: 'plan',
      column: depth,
      row: 0,
      x: 0,
      y: 0,
      width: dims.nodeWidth,
      height: dims.nodeHeight,
      inputTokens: tokens.inputTokens,
      outputTokens: tokens.outputTokens,
      totalTokens: tokens.totalTokens,
      contextTokens: tokens.contextTokens,
      maxContextTokens: tokens.maxContextTokens,
      contextSaturationPct: tokens.contextSaturationPct,
      toolName,
      toolPhase,
      statusSummary,
      subtree: {
        descendantCount: 0,
        activeDescendants: 0,
        completedTasks: 0,
        failedTasks: 0,
        inputTokens: tokens.inputTokens,
        outputTokens: tokens.outputTokens,
        totalTokens: tokens.totalTokens,
        progressPct: 0,
      },
    };

    nodeMap[agent.id] = node;
    allNodes.push(node);
  }

  // Second pass (bottom-up): compute subtree rollups, stages, blocked & bottleneck status
  const computeSubtreeRollup = (nodeId: string): SubtreeRollup => {
    const node = nodeMap[nodeId];
    const ownCompleted =
      node.state?.taskHistory.filter((t) => t.status === 'completed').length ??
      (hasCompletedWork(node.state, node.totalTokens) && !isActiveExecutionBehavior(node.behavior) ? 1 : 0);
    const ownFailed =
      (node.state?.taskHistory.filter((t) => t.status === 'failed').length ?? 0) +
      (isHardAnomalyBehavior(node.behavior) ? 1 : 0);

    let descendantCount = 0;
    let activeDescendants = 0;
    let completedTasks = ownCompleted;
    let failedTasks = ownFailed;
    let inputTokens = node.inputTokens;
    let outputTokens = node.outputTokens;
    let totalTokens = node.totalTokens;
    let childTokensSum = 0;
    let childCompletionScore = 0;

    for (const childId of node.childIds) {
      const child = nodeMap[childId];
      const childRollup = computeSubtreeRollup(childId);
      descendantCount += 1 + childRollup.descendantCount;
      activeDescendants +=
        (isActiveExecutionBehavior(child.behavior) ? 1 : 0) + childRollup.activeDescendants;
      completedTasks += childRollup.completedTasks;
      failedTasks += childRollup.failedTasks;
      inputTokens += childRollup.inputTokens;
      outputTokens += childRollup.outputTokens;
      totalTokens += childRollup.totalTokens;
      childTokensSum += childRollup.totalTokens;
      childCompletionScore += childRollup.progressPct;
    }

    const childBehaviors = node.childIds.map((id) => nodeMap[id].behavior);
    node.stage = inferNodeStage(
      node.agent,
      node.state,
      node.behavior,
      node.childIds,
      childBehaviors,
      childTokensSum,
      node.totalTokens,
    );

    if (node.childIds.length > 0) {
      const anyChildBlocked = node.childIds.some((id) => nodeMap[id].isBlocked);
      const anyChildHealthyActive = node.childIds.some(
        (id) =>
          isActiveExecutionBehavior(nodeMap[id].behavior) && !nodeMap[id].isBlocked,
      );
      if (anyChildBlocked && !anyChildHealthyActive) {
        node.isBlocked = true;
      }
    }

    let progressPct: number;
    if (node.childIds.length > 0) {
      progressPct = Math.round(childCompletionScore / node.childIds.length);
    } else if (isHardAnomalyBehavior(node.behavior)) {
      progressPct = 35;
    } else if (node.behavior === 'reporting') {
      progressPct = 95;
    } else if (isActiveExecutionBehavior(node.behavior)) {
      progressPct = node.totalTokens > 0 ? 60 : 25;
    } else if (hasCompletedWork(node.state, node.totalTokens)) {
      progressPct = 100;
    } else {
      progressPct = 0;
    }

    const rollup: SubtreeRollup = {
      descendantCount,
      activeDescendants,
      completedTasks,
      failedTasks,
      inputTokens,
      outputTokens,
      totalTokens,
      progressPct,
    };

    node.subtree = rollup;
    return rollup;
  };

  const coordinatorIds: string[] = [];
  const standalonePeerIds: string[] = [];
  const topLevelOrphanIds: string[] = [];

  for (const node of allNodes) {
    if (node.parentId === null) {
      computeSubtreeRollup(node.id);
      if (node.isOrphan) {
        topLevelOrphanIds.push(node.id);
      } else if (node.childIds.length > 0) {
        coordinatorIds.push(node.id);
      } else {
        standalonePeerIds.push(node.id);
      }
    }
  }

  const orderedRootIds = [
    ...coordinatorIds,
    ...topLevelOrphanIds,
    ...standalonePeerIds,
  ];

  // Bottleneck detection pass
  for (const node of allNodes) {
    if (node.behavior === 'overloaded') {
      node.isBottleneck = true;
      node.bottleneckReason = 'Agent overloaded near rate/context ceiling';
    } else if (node.contextSaturationPct >= 80) {
      node.isBottleneck = true;
      node.bottleneckReason = `Context window ${node.contextSaturationPct}% saturated`;
    } else if (node.isBlocked) {
      node.isBottleneck = true;
      node.bottleneckReason = isHardAnomalyBehavior(node.behavior)
        ? 'Execution error blocking workflow'
        : 'Blocked waiting on failed child subagent';
    }

    // Straggler detection among parallel siblings (>= 3 siblings, >= 2 finished/reporting, 1 executing straggler)
    if (node.childIds.length >= 3) {
      const children = node.childIds.map((id) => nodeMap[id]);
      const executingChildren = children.filter(
        (c) =>
          isActiveExecutionBehavior(c.behavior) &&
          c.behavior !== 'reporting' &&
          c.behavior !== 'receiving_task',
      );
      const finishedOrReportingChildren = children.filter(
        (c) =>
          (c.behavior === 'reporting' ||
            (!isActiveExecutionBehavior(c.behavior) && !isHardAnomalyBehavior(c.behavior))) &&
          hasCompletedWork(c.state, c.totalTokens),
      );
      if (executingChildren.length === 1 && finishedOrReportingChildren.length >= 2) {
        const straggler = executingChildren[0];
        if (!straggler.isBottleneck) {
          straggler.isBottleneck = true;
          straggler.bottleneckReason = `Barrier straggler (${finishedOrReportingChildren.length}/${children.length} siblings done)`;
        }
      }
    }
  }

  // Layout visible nodes deterministically
  const { visibleNodes, canvasWidth, canvasHeight } = layoutVisibleGraph(
    orderedRootIds,
    nodeMap,
    collapsedSet,
    dims,
  );
  const visibleNodeSet = new Set(visibleNodes.map((n) => n.id));

  // Build allEdges and visible edges
  const allEdges: WorkflowEdge[] = [];
  const visibleEdges: WorkflowEdge[] = [];

  for (const parentNode of allNodes) {
    if (parentNode.childIds.length === 0) continue;
    const siblingNodes = parentNode.childIds.map((id) => nodeMap[id]);

    for (const childId of parentNode.childIds) {
      const childNode = nodeMap[childId];
      const { status, label, isAnimated } = computeEdgeStatus(
        parentNode,
        childNode,
        siblingNodes,
      );

      const sourceX = parentNode.x + parentNode.width;
      const sourceY = Math.round(parentNode.y + parentNode.height / 2);
      const targetX = childNode.x;
      const targetY = Math.round(childNode.y + childNode.height / 2);

      const edge: WorkflowEdge = {
        id: `edge-${parentNode.id}-${childNode.id}`,
        sourceId: parentNode.id,
        targetId: childNode.id,
        status,
        label,
        isAnimated,
        handoffCount: 1,
        lastHandoffAt: childNode.state?.lastActivity || parentNode.state?.lastActivity,
        sourceX,
        sourceY,
        targetX,
        targetY,
        pathD: computeBezierPath(sourceX, sourceY, targetX, targetY),
      };

      allEdges.push(edge);
      if (visibleNodeSet.has(parentNode.id) && visibleNodeSet.has(childNode.id)) {
        visibleEdges.push(edge);
      }
    }
  }

  // Build structured handoff stream & enrich edge handoff counts
  const handoffs = buildHandoffs(
    allNodes,
    nodeMap,
    allEdges,
    events,
    options.handoffs,
  );

  for (const edge of allEdges) {
    const matching = handoffs.filter(
      (h) =>
        (h.fromAgentId === edge.sourceId && h.toAgentId === edge.targetId) ||
        (h.fromAgentId === edge.targetId && h.toAgentId === edge.sourceId),
    );
    edge.handoffCount = Math.max(1, matching.length);
    if (matching[0]) {
      edge.lastHandoffAt = matching[0].timestamp;
    }
  }

  // Aggregate topology KPIs
  let maxDepth = 0;
  let fanOutWidth = 0;
  let peakFanOutParentId: string | null = null;

  for (const node of allNodes) {
    if (node.depth > maxDepth) {
      maxDepth = node.depth;
    }
    if (node.childIds.length > fanOutWidth) {
      fanOutWidth = node.childIds.length;
      peakFanOutParentId = node.id;
    }
  }

  const activeConcurrency = allNodes.filter((n) =>
    isActiveExecutionBehavior(n.behavior),
  ).length;
  const bottleneckNodeIds = allNodes.filter((n) => n.isBottleneck).map((n) => n.id);
  const blockedNodeIds = allNodes.filter((n) => n.isBlocked).map((n) => n.id);

  const currentStage = inferOverallStage(allNodes, coordinatorIds);
  const pattern = inferWorkflowPattern(
    allNodes,
    allEdges,
    coordinatorIds,
    maxDepth,
    fanOutWidth,
    events,
    handoffs,
  );
  const { pipeline: stagePipeline, progressPct: stageProgressPct } = buildStagePipeline(
    currentStage,
    allNodes,
  );

  const totals: WorkflowTopologyTotals = {
    totalAgents: allNodes.length,
    visibleAgents: visibleNodes.length,
    coordinators: coordinatorIds.length,
    subagents: allNodes.filter((n) => n.depth >= 1 || n.isOrphan).length,
    peers: standalonePeerIds.length,
    orphans: orphanIds.size,
    activeAgents: activeConcurrency,
    inputTokens: allNodes.reduce((sum, n) => sum + n.inputTokens, 0),
    outputTokens: allNodes.reduce((sum, n) => sum + n.outputTokens, 0),
    totalTokens: allNodes.reduce((sum, n) => sum + n.totalTokens, 0),
  };

  return {
    nodes: visibleNodes,
    allNodes,
    nodeMap,
    edges: visibleEdges,
    allEdges,
    rootIds: orderedRootIds,
    coordinatorIds,
    standalonePeerIds,
    orphanIds: Array.from(orphanIds),
    maxDepth,
    pattern,
    currentStage,
    stagePipeline,
    stageProgressPct,
    activeConcurrency,
    fanOutWidth,
    peakFanOutParentId,
    bottleneckNodeIds,
    blockedNodeIds,
    handoffs,
    canvasWidth,
    canvasHeight,
    totals,
  };
}
