// ============================================================================
// useAgents - Unified Multi-Runtime Live, Scenario Simulation & Trace Hook
//
// - Polls `/api/gateway` (OpenClaw + Claude Code + Copilot CLI + Codex +
//   Webhook + OTLP) and subscribes to `/api/gateway/events` SSE stream.
// - Falls back to deterministic multi-agent `ScenarioSimulator` workflows when
//   in `demoMode` OR when `!connected && liveAgents.length === 0` (`autoSimulating`).
// - Records live and simulated execution spans & loop anomalies via `TraceRecorder`.
// - Preserves 100% backward compatibility with all existing `UseAgentsReturn` fields.
// ============================================================================

'use client';

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type {
  AgentConfig,
  AgentBehavior,
  AgentDashboardState,
  ActivityEvent,
  OwnerConfig,
  ChatMessage,
  ChatScope,
  SystemStats,
} from '@/lib/types';
import { behaviorToOfficeState } from '@/lib/gateway-client';
import type { GatewaySessionInfo, GatewayApiResponse } from '@/lib/gateway-client';
import {
  classifyExecutionIntent,
  classifyGatewaySessionIntent,
} from '@/lib/execution-taxonomy';
import {
  advanceScenarioTick,
  createScenarioState,
  DEFAULT_SCENARIO_PRESET,
  getScenarioIntervalMs,
  resetScenario as resetScenarioState,
  SCENARIO_PRESETS,
  setScenarioPaused,
  setScenarioSpeed as updateScenarioSpeedState,
  stepScenario as stepScenarioState,
  switchScenarioPreset,
  type PlaybackSpeed,
  type ScenarioPresetId,
  type ScenarioPresetMeta,
  type ScenarioState,
} from '@/lib/scenario-simulator';
import {
  BEHAVIOR_INFO,
  getToolSnapshot,
  isActiveBehavior,
  summarizeExecution,
} from '@/lib/state-mapper';
import {
  DEFAULT_MAX_TRACE_SPANS,
  TraceRecorder,
  type LoopAnomaly,
  type TraceSpan,
} from '@/lib/trace-store';
import { resolveModelPricing } from '@/lib/usage-economics';
import {
  buildWorkflowTopology,
  type HandoffEvent,
  type WorkflowPattern,
} from '@/lib/workflow-graph';

export interface ScenarioStepInfo {
  tick: number;
  stepIndex: number;
  totalSteps: number;
  loopCount: number;
  title: string;
  description: string;
  stepTitle: string;
  stepDescription: string;
  presetName: string;
  presetEmoji: string;
  expectedPattern: WorkflowPattern;
}

export interface UseAgentsOptions {
  forceDemoMode?: boolean;
  /** Explicitly enable or disable auto-simulation fallback when offline (default: true). */
  autoSimulate?: boolean;
  /** Explicit opt-out alias for auto-simulation fallback (default: false). */
  disableAutoSimulate?: boolean;
  initialScenarioId?: ScenarioPresetId;
  initialSpeed?: PlaybackSpeed;
  initialPaused?: boolean;
  initialStep?: number;
}

export interface UseAgentsReturn {
  // Core backward-compatible fields
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  activityFeed: ActivityEvent[];
  systemStats: SystemStats;
  demoMode: boolean;
  connected: boolean;
  chatMessages: Record<string, ChatMessage[]>;
  globalChatMessages: ChatMessage[];
  sessionKeys: Record<string, string>;
  sendChat: (agentId: string, message: string) => void;
  sendGlobalChat: (message: string, sender?: Pick<OwnerConfig, 'name' | 'emoji'>) => Promise<void>;
  setBehavior: (agentId: string, behavior: AgentBehavior) => void;
  restartSession: (agentId: string) => Promise<void>;
  loadChatHistory: (agentId: string) => Promise<void>;

  // Wave-2 Scenario Simulator & Handoff controls
  activeScenarioId: ScenarioPresetId;
  scenarioPaused: boolean;
  scenarioSpeed: PlaybackSpeed;
  scenarioStepInfo: ScenarioStepInfo;
  handoffs: HandoffEvent[];
  switchScenario: (presetId: ScenarioPresetId) => void;
  toggleScenarioPause: (paused?: boolean) => void;
  setScenarioSpeed: (speed: PlaybackSpeed) => void;
  stepScenario: () => void;
  resetScenario: () => void;
  autoSimulating: boolean;
  scenarioPresets: readonly ScenarioPresetMeta[];

  // Wave-2 Execution Trace & Anomaly Telemetry
  traceSpans: TraceSpan[];
  loopAnomalies: LoopAnomaly[];
  clearTraces: () => void;
}

interface SimulationBundle {
  scenario: ScenarioState;
  recorder: TraceRecorder;
  spans: TraceSpan[];
  anomalies: LoopAnomaly[];
}

interface TraceSnapshot {
  spans: TraceSpan[];
  anomalies: LoopAnomaly[];
}

const MAX_ACTIVITY_EVENTS = 80;
const MAX_THREAD_MESSAGES = 80;
const MAX_GLOBAL_MESSAGES = 160;

const DEMO_CHAT_RESPONSES = [
  "I'm working on the assigned workstream now.",
  'Subagent telemetry verified — merging intermediate results.',
  'Running contract and regression checks before reporting back.',
  'Completed current phase and synced artifacts to parent session.',
  'Investigating edge cases in the execution trace.',
  'All assertions green. Standing by for next coordinator gate.',
];

const AGENT_AVATARS: AgentConfig['avatar'][] = ['glasses', 'hoodie', 'suit', 'casual', 'robot', 'cat'];
const AGENT_COLORS = ['#4FC3F7', '#66BB6A', '#FFCA28', '#AB47BC', '#EF5350', '#FF9800'];
const AGENT_EMOJIS = ['⚡', '🔥', '🌟', '🎯', '🚀', '🧠'];

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function createDisconnectedStats(): SystemStats {
  return {
    totalAgents: 0,
    mainAgents: 0,
    subAgents: 0,
    activeAgents: 0,
    totalTokens: 0,
    totalTasks: 0,
    completedTasks: 0,
    failedTasks: 0,
    totalBroadcasts: 0,
    activeThreads: 0,
    uptime: 0,
    connected: false,
  };
}

function normalizeSendPolicy(policy: GatewaySessionInfo['sendPolicy']): 'allow' | 'deny' | 'unknown' {
  if (policy === 'allow' || policy === 'deny') return policy;
  return 'unknown';
}

function appendBounded<T>(items: T[], next: T, max: number): T[] {
  return [...items, next].slice(-max);
}

function appendUniqueMessage(list: ChatMessage[], message: ChatMessage, max: number): ChatMessage[] {
  if (list.some((entry) => entry.id === message.id)) {
    return list;
  }
  return appendBounded(list, message, max);
}

function pushActivity(
  setActivityFeed: Dispatch<SetStateAction<ActivityEvent[]>>,
  event: ActivityEvent,
): void {
  setActivityFeed((prev) => {
    if (prev.some((existing) => existing.id === event.id)) {
      return prev;
    }
    const head = prev[0];
    if (
      head &&
      head.agentId === event.agentId &&
      head.type === event.type &&
      head.message === event.message &&
      Math.abs(event.timestamp - head.timestamp) < 1000
    ) {
      return prev;
    }
    return [event, ...prev].slice(0, MAX_ACTIVITY_EVENTS);
  });
}

function createChatMessage(input: {
  id: string;
  agentId: string;
  agentName: string;
  agentEmoji: string;
  role: ChatMessage['role'];
  content: string;
  scope: ChatScope;
  channel: ChatMessage['channel'];
  targetIds?: string[];
  isThinking?: boolean;
  timestamp?: number;
}): ChatMessage {
  return {
    ...input,
    timestamp: input.timestamp ?? Date.now(),
  };
}

function extractTextFromRawMessage(
  content?: string | Array<{ type: string; text?: string }>,
): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .filter((block) => block.type === 'text' && block.text)
      .map((block) => block.text)
      .join('\n');
  }
  return '';
}

function hashMessageContent(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function buildSessionLog(sess: GatewaySessionInfo): string[] {
  const log = [
    `Model: ${sess.modelProvider ? `${sess.modelProvider}/` : ''}${sess.model}`,
    `Channel: ${sess.channel || 'default'}${sess.kind ? ` (${sess.kind})` : ''}`,
    sess.usageKnown === false
      ? 'Tokens: not reported by gateway for this session'
      : `Tokens: ${sess.totalTokens.toLocaleString()} total (${(sess.inputTokens ?? 0).toLocaleString()} in / ${(sess.outputTokens ?? 0).toLocaleString()} out)`,
    sess.statusSummary ? `Status: ${sess.statusSummary}` : '',
    sess.currentToolName
      ? `Tool: ${sess.currentToolName}${sess.currentToolPhase ? ` (${sess.currentToolPhase})` : ''}`
      : '',
    sess.lastMessagePreview ? `Last message: ${sess.lastMessagePreview}` : '',
    sess.isSubagent
      ? `Role: Subagent${sess.parentSessionId ? ` of ${sess.parentSessionId}` : ''}`
      : `Role: Primary agent${sess.childSessionIds?.length ? ` with ${sess.childSessionIds.length} subagent${sess.childSessionIds.length === 1 ? '' : 's'}` : ''}`,
    sess.sendPolicy ? `Send policy: ${sess.sendPolicy}` : '',
    sess.reasoningLevel ? `Reasoning: ${sess.reasoningLevel}` : '',
    sess.thinkingLevel ? `Thinking: ${sess.thinkingLevel}` : '',
    sess.aborted ? 'Warning: Last run aborted' : '',
  ];
  return log.filter(Boolean);
}

function sessionToAgentConfig(sess: GatewaySessionInfo, index: number): AgentConfig {
  const isMain = !sess.isSubagent;
  return {
    id: sess.id,
    name: sess.name,
    emoji: sess.emoji ?? (isMain ? '⚡' : AGENT_EMOJIS[index % AGENT_EMOJIS.length]),
    color: isMain ? '#4FC3F7' : AGENT_COLORS[index % AGENT_COLORS.length],
    avatar: isMain ? 'glasses' : AGENT_AVATARS[index % AGENT_AVATARS.length],
    model: sess.model,
    modelProvider: sess.modelProvider ?? undefined,
    channel: sess.channel,
    sessionKey: sess.key,
    sessionKind: sess.kind ?? 'unknown',
    label: sess.label ?? null,
    displayName: sess.displayName ?? null,
    derivedTitle: sess.derivedTitle ?? null,
    lastMessagePreview: sess.lastMessagePreview ?? null,
    isSubagent: sess.isSubagent,
    parentId: sess.parentSessionId ?? null,
    parentSessionKey: sess.parentSessionKey ?? null,
    rootId: sess.rootSessionId ?? null,
    depth: sess.depth ?? 0,
    subagentIds: sess.childSessionIds ?? [],
    sendPolicy: normalizeSendPolicy(sess.sendPolicy),
    thinkingLevel: sess.thinkingLevel ?? null,
    verboseLevel: sess.verboseLevel ?? null,
    reasoningLevel: sess.reasoningLevel ?? null,
    elevatedLevel: sess.elevatedLevel ?? null,
    avatarUrl: sess.avatarUrl ?? null,
    identityTheme: sess.identityTheme ?? null,
  };
}

function sessionToDashboardState(
  sess: GatewaySessionInfo,
  allSessions: readonly GatewaySessionInfo[],
  anomaly?: LoopAnomaly | null,
): AgentDashboardState {
  const pricing = resolveModelPricing(sess.model, sess.modelProvider ?? undefined);
  const isWindowCapacity =
    sess.contextTokens >= 32_000 && sess.contextTokens > sess.totalTokens;
  const maxContextTokens = isWindowCapacity
    ? sess.contextTokens
    : Math.max(pricing.defaultMaxContextTokens, sess.contextTokens);
  const contextTokens = isWindowCapacity
    ? sess.contextTokens
    : sess.contextTokens > 0
      ? sess.contextTokens
      : Math.min(maxContextTokens, sess.totalTokens);
  const usedContextForRatio = isWindowCapacity ? sess.totalTokens : contextTokens;
  const contextFillRatio =
    maxContextTokens > 0 && usedContextForRatio > 0
      ? Math.min(1, usedContextForRatio / maxContextTokens)
      : null;

  const intent = classifyGatewaySessionIntent(sess, allSessions, {
    contextFillRatio,
    hasLoopAnomaly: Boolean(anomaly),
    loopCount: anomaly?.occurrences,
  });

  const behavior = (
    anomaly
      ? intent.legacyBehavior
      : sess.behavior || intent.legacyBehavior || 'idle'
  ) as AgentBehavior;

  const statusSummary = anomaly
    ? intent.headline
    : sess.statusSummary ??
      intent.headline ??
      summarizeExecution({
        behavior,
        agentStatus: sess.agentStatus ?? null,
        chatStatus: sess.chatStatus ?? null,
        agentEventData: sess.agentEventData ?? null,
        isSubagent: sess.isSubagent,
      });

  const currentTask = isActiveBehavior(behavior)
    ? {
        id: `live-${sess.id}`,
        title: statusSummary,
        status: 'active' as const,
        startedAt: sess.lastActivity,
      }
    : null;

  const extraCacheFields = sess as GatewaySessionInfo & {
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };

  const baseState: AgentDashboardState & {
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  } = {
    behavior,
    officeState: behaviorToOfficeState(behavior),
    currentTask,
    taskHistory: [],
    tokenUsage: [],
    inputTokens: sess.inputTokens ?? 0,
    outputTokens: sess.outputTokens ?? 0,
    totalTokens: sess.totalTokens,
    usageKnown: sess.usageKnown !== false,
    contextTokens,
    maxContextTokens,
    totalTasks: currentTask ? 1 : 0,
    lastActivity: sess.lastActivity,
    sessionLog: buildSessionLog({ ...sess, behavior, statusSummary }),
    streamType: sess.agentStatus ?? null,
    toolName: sess.currentToolName ?? null,
    toolPhase: sess.currentToolPhase ?? null,
    statusSummary,
    lastRunId: sess.lastRunId ?? null,
    lastMessagePreview: sess.lastMessagePreview ?? null,
    sendPolicy: normalizeSendPolicy(sess.sendPolicy),
    reasoningLevel: sess.reasoningLevel ?? null,
    thinkingLevel: sess.thinkingLevel ?? null,
    verboseLevel: sess.verboseLevel ?? null,
    elevatedLevel: sess.elevatedLevel ?? null,
    uptime: Math.max(0, Date.now() - (sess.updatedAt || Date.now())),
  };

  if (typeof extraCacheFields.cacheReadTokens === 'number') {
    baseState.cacheReadTokens = extraCacheFields.cacheReadTokens;
  }
  if (typeof extraCacheFields.cacheWriteTokens === 'number') {
    baseState.cacheWriteTokens = extraCacheFields.cacheWriteTokens;
  }

  return baseState;
}

function sortSessions(a: GatewaySessionInfo, b: GatewaySessionInfo): number {
  if (!!a.isSubagent !== !!b.isSubagent) {
    return Number(a.isSubagent) - Number(b.isSubagent);
  }
  if ((a.depth ?? 0) !== (b.depth ?? 0)) {
    return (a.depth ?? 0) - (b.depth ?? 0);
  }
  return a.name.localeCompare(b.name);
}

function ingestScenarioStepIntoRecorder(
  recorder: TraceRecorder,
  scenario: ScenarioState,
): void {
  const ts = scenario.currentTimestamp;
  for (const agent of scenario.agents) {
    const state = scenario.agentStates[agent.id];
    if (!state) continue;

    const childIds = agent.subagentIds ?? [];
    const activeSubagentCount = childIds.filter((childId) => {
      const childBehavior = scenario.agentStates[childId]?.behavior;
      return childBehavior ? isActiveBehavior(childBehavior) || childBehavior === 'reviving' : false;
    }).length;

    const maxCtx = state.maxContextTokens ?? 0;
    const usedCtx = state.contextTokens ?? 0;
    const contextFillRatio =
      maxCtx > 0 && usedCtx > 0 ? Math.min(1, usedCtx / maxCtx) : null;

    let agentStatus: string | null = state.streamType ?? null;
    let chatStatus: string | null = null;

    if (state.behavior === 'panicking') {
      agentStatus = 'error';
    } else if (state.behavior === 'reviving') {
      agentStatus = 'retrying';
    } else if (state.behavior === 'thinking' && !state.toolName) {
      agentStatus = 'thinking';
    } else if (state.behavior === 'meeting' && !state.toolName) {
      agentStatus = 'lifecycle';
    } else if (state.toolName) {
      agentStatus = 'tool';
    }

    if (state.behavior === 'dead') {
      chatStatus = 'aborted';
    } else if (state.behavior === 'reporting' && !state.toolName) {
      chatStatus = 'final';
    }

    recorder.ingestSession(
      {
        agentId: agent.id,
        agentName: agent.displayName ?? agent.name,
        agentEmoji: agent.emoji,
        parentAgentId: agent.parentId ?? null,
        isSubagent: Boolean(agent.isSubagent),
        runId: state.lastRunId ?? null,
        toolName: state.toolName ?? null,
        toolPhase: state.toolPhase ?? null,
        agentStatus,
        chatStatus,
        agentEventData:
          state.currentTask?.title || state.toolPhase
            ? {
                ...(state.currentTask?.title ? { target: state.currentTask.title } : {}),
                ...(state.toolPhase ? { phase: state.toolPhase } : {}),
              }
            : null,
        subagentCount: childIds.length,
        activeSubagentCount,
        contextFillRatio,
        aborted: state.behavior === 'dead',
        statusSummary: state.statusSummary ?? null,
        lastMessagePreview: state.lastMessagePreview ?? agent.lastMessagePreview ?? null,
        totalTokens: state.totalTokens,
        timestamp: ts,
      },
      ts,
    );
  }
}

function createInitialSimulationBundle(options: {
  presetId: ScenarioPresetId;
  paused: boolean;
  speed: PlaybackSpeed;
  initialStep: number;
}): SimulationBundle {
  const recorder = new TraceRecorder(DEFAULT_MAX_TRACE_SPANS);
  let scenario = createScenarioState(options.presetId, {
    paused: options.paused,
    speed: options.speed,
    initialStep: 0,
  });
  ingestScenarioStepIntoRecorder(recorder, scenario);

  for (let s = 0; s < options.initialStep; s++) {
    scenario = advanceScenarioTick(scenario, { force: true, steps: 1 });
    ingestScenarioStepIntoRecorder(recorder, scenario);
  }

  return {
    scenario,
    recorder,
    spans: recorder.getSpans(),
    anomalies: recorder.getAnomalies(),
  };
}

function resolveUseAgentsOptions(
  forceDemoModeOrOptions: boolean | UseAgentsOptions,
  maybeOptions?: UseAgentsOptions,
): Required<Pick<UseAgentsOptions, 'forceDemoMode' | 'autoSimulate' | 'initialScenarioId' | 'initialSpeed' | 'initialPaused' | 'initialStep'>> {
  const opts: UseAgentsOptions =
    typeof forceDemoModeOrOptions === 'object' && forceDemoModeOrOptions !== null
      ? forceDemoModeOrOptions
      : {
          ...maybeOptions,
          forceDemoMode: Boolean(forceDemoModeOrOptions),
        };

  const forceDemoMode = Boolean(opts.forceDemoMode);
  const autoSimulate =
    opts.disableAutoSimulate === true
      ? false
      : opts.autoSimulate !== undefined
        ? Boolean(opts.autoSimulate)
        : true;

  return {
    forceDemoMode,
    autoSimulate,
    initialScenarioId: opts.initialScenarioId ?? DEFAULT_SCENARIO_PRESET,
    initialSpeed: opts.initialSpeed ?? 1,
    initialPaused: Boolean(opts.initialPaused),
    initialStep: Math.max(0, Math.floor(opts.initialStep ?? 2)),
  };
}

export function useAgents(
  forceDemoModeOrOptions: boolean | UseAgentsOptions = false,
  maybeOptions?: UseAgentsOptions,
): UseAgentsReturn {
  const resolvedOpts = resolveUseAgentsOptions(forceDemoModeOrOptions, maybeOptions);
  const { forceDemoMode, autoSimulate } = resolvedOpts;

  const isClient = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot,
  );

  // Live gateway state
  const [connected, setConnected] = useState(false);
  const [liveAgents, setLiveAgents] = useState<AgentConfig[]>([]);
  const [liveAgentStates, setLiveAgentStates] = useState<Record<string, AgentDashboardState>>({});
  const [liveActivityFeed, setLiveActivityFeed] = useState<ActivityEvent[]>([]);
  const [liveSystemStats, setLiveSystemStats] = useState<SystemStats>(createDisconnectedStats);
  const [liveSessionKeys, setLiveSessionKeys] = useState<Record<string, string>>({});
  const [liveTraceSnapshot, setLiveTraceSnapshot] = useState<TraceSnapshot>({
    spans: [],
    anomalies: [],
  });

  // Scenario simulation state + deterministic TraceRecorder bundle
  const [simBundle, setSimBundle] = useState<SimulationBundle>(() =>
    createInitialSimulationBundle({
      presetId: resolvedOpts.initialScenarioId,
      paused: resolvedOpts.initialPaused,
      speed: resolvedOpts.initialSpeed,
      initialStep: resolvedOpts.initialStep,
    }),
  );

  // Chat state
  const [chatMessages, setChatMessages] = useState<Record<string, ChatMessage[]>>({});
  const [globalChatMessages, setGlobalChatMessages] = useState<ChatMessage[]>([]);

  const demoMode = forceDemoMode;
  const effectiveConnected = !demoMode && connected;
  const autoSimulating =
    !demoMode && !effectiveConnected && liveAgents.length === 0 && autoSimulate;
  const isSimulating = demoMode || autoSimulating;

  // Refs for async callbacks, SSE handlers, and deterministic cleanup
  const mountedRef = useRef(true);
  const eventSourceCleanupRef = useRef<(() => void) | null>(null);
  const metadataTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pendingTimeoutsRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const pollSeqByAgentRef = useRef<Record<string, number>>({});
  const sseReconnectBlockedUntilRef = useRef(0);
  const sseFailureCountRef = useRef(0);

  const liveRecorderRef = useRef<TraceRecorder | null>(null);
  const prevBehaviorsRef = useRef<Record<string, string>>({});
  const liveAgentStatesRef = useRef<Record<string, AgentDashboardState>>({});
  const liveAgentsMapRef = useRef<Record<string, AgentConfig>>({});
  const eventIdRef = useRef(0);
  const chatSeqRef = useRef(0);
  const keyToIdRef = useRef<Record<string, string>>({});
  const agentMetaRef = useRef<Record<string, Pick<AgentConfig, 'name' | 'emoji'>>>({});
  const sessionKeyRef = useRef<Record<string, string>>({});
  const isSimulatingRef = useRef(isSimulating);
  const simAgentStatesRef = useRef<Record<string, AgentDashboardState>>({});

  const getLiveRecorder = useCallback((): TraceRecorder => {
    if (!liveRecorderRef.current) {
      liveRecorderRef.current = new TraceRecorder(DEFAULT_MAX_TRACE_SPANS);
    }
    return liveRecorderRef.current;
  }, []);

  const scheduleTimeout = useCallback((fn: () => void, delayMs: number) => {
    const timer = setTimeout(() => {
      pendingTimeoutsRef.current.delete(timer);
      if (mountedRef.current) {
        fn();
      }
    }, delayMs);
    pendingTimeoutsRef.current.add(timer);
    return timer;
  }, []);

  // Derive active surface across live vs simulation modes
  const agents = useMemo<AgentConfig[]>(() => {
    if (isSimulating) {
      return simBundle.scenario.agents;
    }
    return liveAgents;
  }, [isSimulating, simBundle.scenario.agents, liveAgents]);

  const agentStates = useMemo<Record<string, AgentDashboardState>>(() => {
    if (isSimulating) {
      return simBundle.scenario.agentStates;
    }
    return liveAgentStates;
  }, [isSimulating, simBundle.scenario.agentStates, liveAgentStates]);

  const activityFeed = useMemo<ActivityEvent[]>(() => {
    if (!isClient) {
      return [];
    }
    if (isSimulating) {
      return simBundle.scenario.events;
    }
    return liveActivityFeed;
  }, [isClient, isSimulating, simBundle.scenario.events, liveActivityFeed]);

  const sessionKeys = useMemo<Record<string, string>>(() => {
    if (isSimulating) {
      const simKeys: Record<string, string> = {};
      for (const agent of simBundle.scenario.agents) {
        if (agent.sessionKey) {
          simKeys[agent.id] = agent.sessionKey;
        }
      }
      return simKeys;
    }
    return liveSessionKeys;
  }, [isSimulating, simBundle.scenario.agents, liveSessionKeys]);

  const handoffs = useMemo<HandoffEvent[]>(() => {
    if (isSimulating) {
      return simBundle.scenario.handoffs;
    }
    if (liveAgents.length === 0) {
      return [];
    }
    return buildWorkflowTopology(liveAgents, liveAgentStates, liveActivityFeed).handoffs;
  }, [isSimulating, simBundle.scenario.handoffs, liveAgents, liveAgentStates, liveActivityFeed]);

  const userBroadcastCount = useMemo(
    () => globalChatMessages.filter((m) => m.scope === 'broadcast' && m.role === 'user').length,
    [globalChatMessages],
  );

  const systemStats = useMemo<SystemStats>(() => {
    if (isSimulating) {
      const base = simBundle.scenario.systemStats;
      return {
        ...base,
        totalBroadcasts: (base.totalBroadcasts ?? 0) + userBroadcastCount,
        connected: false,
      };
    }
    if (!effectiveConnected || liveAgents.length === 0) {
      return {
        ...createDisconnectedStats(),
        totalBroadcasts: userBroadcastCount,
      };
    }
    return {
      ...liveSystemStats,
      mainAgents: liveAgents.filter((a) => !a.isSubagent).length,
      subAgents: liveAgents.filter((a) => Boolean(a.isSubagent)).length,
      totalBroadcasts: userBroadcastCount,
      activeThreads: liveAgents.filter((a) => (a.subagentIds?.length ?? 0) > 0).length,
      connected: true,
    };
  }, [isSimulating, simBundle.scenario.systemStats, userBroadcastCount, effectiveConnected, liveAgents, liveSystemStats]);

  const scenarioStepInfo = useMemo<ScenarioStepInfo>(() => {
    const sc = simBundle.scenario;
    return {
      tick: sc.tick,
      stepIndex: sc.stepIndex,
      totalSteps: sc.totalSteps,
      loopCount: sc.loopCount,
      title: sc.stepTitle,
      description: sc.stepDescription,
      stepTitle: sc.stepTitle,
      stepDescription: sc.stepDescription,
      presetName: sc.preset.name,
      presetEmoji: sc.preset.emoji,
      expectedPattern: sc.preset.expectedPattern,
    };
  }, [simBundle.scenario]);

  const traceSpans = isSimulating
    ? simBundle.spans
    : effectiveConnected
      ? liveTraceSnapshot.spans
      : [];

  const loopAnomalies = isSimulating
    ? simBundle.anomalies
    : effectiveConnected
      ? liveTraceSnapshot.anomalies
      : [];

  // Synchronize mutable refs in effects for async callbacks & SSE handlers
  useEffect(() => {
    mountedRef.current = true;
    const timeouts = pendingTimeoutsRef.current;
    return () => {
      mountedRef.current = false;
      for (const timer of timeouts) {
        clearTimeout(timer);
      }
      timeouts.clear();
    };
  }, []);

  useEffect(() => {
    isSimulatingRef.current = isSimulating;
  }, [isSimulating]);

  useEffect(() => {
    sessionKeyRef.current = sessionKeys;
  }, [sessionKeys]);

  useEffect(() => {
    liveAgentStatesRef.current = liveAgentStates;
  }, [liveAgentStates]);

  useEffect(() => {
    simAgentStatesRef.current = simBundle.scenario.agentStates;
  }, [simBundle.scenario.agentStates]);

  useEffect(() => {
    const nextMeta: Record<string, Pick<AgentConfig, 'name' | 'emoji'>> = {};
    for (const agent of agents) {
      nextMeta[agent.id] = { name: agent.name, emoji: agent.emoji };
    }
    agentMetaRef.current = nextMeta;
  }, [agents]);

  useEffect(() => {
    const nextLiveMap: Record<string, AgentConfig> = {};
    for (const agent of liveAgents) {
      nextLiveMap[agent.id] = agent;
    }
    liveAgentsMapRef.current = nextLiveMap;
  }, [liveAgents]);

  // Chat state mutators (functional, race-safe)
  const addGlobalMessage = useCallback((message: ChatMessage) => {
    setGlobalChatMessages((prev) => appendUniqueMessage(prev, message, MAX_GLOBAL_MESSAGES));
  }, []);

  const addThreadMessage = useCallback((agentId: string, message: ChatMessage) => {
    setChatMessages((prev) => ({
      ...prev,
      [agentId]: appendUniqueMessage(prev[agentId] ?? [], message, MAX_THREAD_MESSAGES),
    }));
  }, []);

  const addThreadMessages = useCallback((agentId: string, messages: ChatMessage[]) => {
    setChatMessages((prev) => {
      const existing = prev[agentId] ?? [];
      let merged = existing;
      for (const message of messages) {
        const duplicateRecent = merged.some(
          (m) =>
            m.id === message.id ||
            (m.role === message.role &&
              m.content === message.content &&
              Math.abs(m.timestamp - message.timestamp) < 60_000),
        );
        if (!duplicateRecent) {
          merged = appendBounded(merged, message, MAX_THREAD_MESSAGES);
        }
      }
      return {
        ...prev,
        [agentId]: merged,
      };
    });
  }, []);

  // Poll `/api/gateway` for multi-runtime + OpenClaw + OTLP sessions
  const fetchSessions = useCallback(async (): Promise<boolean> => {
    if (forceDemoMode) return false;

    try {
      const resp = await fetch('/api/gateway', { signal: AbortSignal.timeout(10000) });
      if (!resp.ok) throw new Error('API error');
      const data = (await resp.json()) as GatewayApiResponse;

      if (!mountedRef.current) return false;

      if (!data.ok || !data.sessions?.length) {
        setConnected(false);
        setLiveAgents([]);
        setLiveAgentStates({});
        setLiveSessionKeys({});
        keyToIdRef.current = {};
        liveAgentStatesRef.current = {};
        return false;
      }

      const now = data.timestamp || Date.now();
      const sortedSessions = [...data.sessions].sort(sortSessions);

      // Ingest batch into live TraceRecorder before building dashboard states
      // so newly detected stuck-loop anomalies enrich agent cards immediately.
      const recorder = getLiveRecorder();
      recorder.ingestGatewaySessions(sortedSessions, now);
      const spans = recorder.getSpans();
      const anomalies = recorder.getAnomalies();
      const anomalyByAgent = new Map<string, LoopAnomaly>();
      for (const anomaly of anomalies) {
        if (!anomalyByAgent.has(anomaly.agentId)) {
          anomalyByAgent.set(anomaly.agentId, anomaly);
        }
      }
      setLiveTraceSnapshot({ spans, anomalies });

      setConnected(true);

      const newAgents = sortedSessions.map((sess, i) => sessionToAgentConfig(sess, i));
      setLiveAgents(newAgents);

      const newLiveMap: Record<string, AgentConfig> = {};
      for (const agent of newAgents) {
        newLiveMap[agent.id] = agent;
      }
      liveAgentsMapRef.current = newLiveMap;

      const newKeys: Record<string, string> = {};
      const newKeyToId: Record<string, string> = {};
      for (const sess of sortedSessions) {
        newKeys[sess.id] = sess.key;
        newKeyToId[sess.key] = sess.id;
      }
      setLiveSessionKeys(newKeys);
      keyToIdRef.current = newKeyToId;

      const newStates: Record<string, AgentDashboardState> = {};
      for (const sess of sortedSessions) {
        newStates[sess.id] = sessionToDashboardState(
          sess,
          sortedSessions,
          anomalyByAgent.get(sess.id) ?? null,
        );
      }
      liveAgentStatesRef.current = newStates;
      setLiveAgentStates(newStates);

      for (const sess of sortedSessions) {
        const effectiveBehavior = newStates[sess.id]?.behavior ?? ((sess.behavior ?? 'idle') as AgentBehavior);
        const prevBehavior = prevBehaviorsRef.current[sess.id];
        const info = BEHAVIOR_INFO[effectiveBehavior];
        const agent = newAgents.find((entry) => entry.id === sess.id);

        if (agent && info) {
          if (prevBehavior === undefined || prevBehavior !== effectiveBehavior) {
            pushActivity(setLiveActivityFeed, {
              id: `gw-${now}-${++eventIdRef.current}-${sess.id}`,
              agentId: sess.id,
              agentName: agent.name,
              agentEmoji: agent.emoji,
              type: 'state_change',
              message: newStates[sess.id]?.statusSummary
                ? `${info.emoji} ${newStates[sess.id].statusSummary}`
                : `${info.emoji} ${info.label}`,
              timestamp: now,
            });
          }
        }
        prevBehaviorsRef.current[sess.id] = effectiveBehavior;
      }

      setLiveSystemStats({
        totalAgents: sortedSessions.length,
        mainAgents: sortedSessions.filter((s) => !s.isSubagent).length,
        subAgents: sortedSessions.filter((s) => s.isSubagent).length,
        activeAgents: sortedSessions.filter((s) => s.isActive).length,
        totalTokens: sortedSessions.reduce((sum, s) => sum + s.totalTokens, 0),
        totalTasks: sortedSessions.filter((s) => isActiveBehavior((s.behavior ?? 'idle') as AgentBehavior)).length,
        completedTasks: 0,
        failedTasks: sortedSessions.filter((s) => s.aborted).length,
        totalBroadcasts: 0,
        activeThreads: sortedSessions.filter((s) => (s.childSessionIds?.length ?? 0) > 0).length,
        uptime: 0,
        connected: true,
      });

      return true;
    } catch {
      if (mountedRef.current) {
        setConnected(false);
        setLiveAgents([]);
        setLiveAgentStates({});
        setLiveSessionKeys({});
        keyToIdRef.current = {};
        liveAgentStatesRef.current = {};
      }
      return false;
    }
  }, [forceDemoMode, getLiveRecorder]);

  // Live polling & SSE subscription lifecycle with deterministic listener cleanup
  useEffect(() => {
    const closeEventStream = () => {
      if (eventSourceCleanupRef.current) {
        eventSourceCleanupRef.current();
        eventSourceCleanupRef.current = null;
      }
    };

    if (forceDemoMode) {
      closeEventStream();
      if (metadataTimerRef.current) {
        clearInterval(metadataTimerRef.current);
        metadataTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;

    const connectEventStream = () => {
      if (
        cancelled ||
        eventSourceCleanupRef.current ||
        typeof EventSource === 'undefined' ||
        Date.now() < sseReconnectBlockedUntilRef.current
      ) {
        return;
      }

      let es: EventSource;
      try {
        es = new EventSource('/api/gateway/events');
      } catch {
        return;
      }

      const handleOpen = () => {
        sseFailureCountRef.current = 0;
        sseReconnectBlockedUntilRef.current = 0;
      };

      const handleState = (evt: Event) => {
        if (cancelled || !mountedRef.current) return;
        try {
          const msgEvent = evt as MessageEvent<string>;
          const data = JSON.parse(msgEvent.data) as {
            sessionKey: string;
            chatStatus: string | null;
            agentStatus: string | null;
            agentEventData: Record<string, unknown> | null;
            behavior: string;
            agentName: string | null;
            emoji: string | null;
            toolName?: string | null;
            toolPhase?: string | null;
            statusSummary?: string;
            lastRunId: string | null;
          };

          const sessionId = keyToIdRef.current[data.sessionKey];
          if (!sessionId) return;

          const existing = liveAgentStatesRef.current[sessionId];
          if (!existing) return;

          const now = Date.now();
          const agentCfg = liveAgentsMapRef.current[sessionId];
          const meta = agentMetaRef.current[sessionId];
          const isSubagent = Boolean(agentCfg?.isSubagent ?? data.sessionKey.includes('subagent'));

          const tool = data.toolName || data.toolPhase
            ? { toolName: data.toolName ?? null, toolPhase: data.toolPhase ?? null }
            : getToolSnapshot(data.agentEventData);

          const subagentIds = agentCfg?.subagentIds ?? [];
          const activeSubagentCount = subagentIds.filter((subId) => {
            const subBehavior = liveAgentStatesRef.current[subId]?.behavior;
            return subBehavior ? isActiveBehavior(subBehavior) : false;
          }).length;

          // Record live SSE span transition into TraceRecorder
          const recorder = getLiveRecorder();
          recorder.ingestSession(
            {
              agentId: sessionId,
              agentName: meta?.name ?? data.agentName ?? sessionId,
              agentEmoji: meta?.emoji ?? data.emoji ?? '🤖',
              parentAgentId: agentCfg?.parentId ?? null,
              isSubagent,
              runId: data.lastRunId ?? existing.lastRunId ?? null,
              toolName: tool.toolName,
              toolPhase: tool.toolPhase,
              agentStatus: data.agentStatus,
              chatStatus: data.chatStatus,
              agentEventData: data.agentEventData,
              subagentCount: subagentIds.length,
              activeSubagentCount,
              aborted: data.chatStatus === 'aborted',
              statusSummary: data.statusSummary ?? null,
              totalTokens: existing.totalTokens,
              timestamp: now,
            },
            now,
          );

          const spans = recorder.getSpans();
          const anomalies = recorder.getAnomalies();
          const agentAnomaly = anomalies.find((a) => a.agentId === sessionId) ?? null;
          setLiveTraceSnapshot({ spans, anomalies });

          const intent = classifyExecutionIntent({
            toolName: tool.toolName,
            toolPhase: tool.toolPhase,
            agentStatus: data.agentStatus,
            chatStatus: data.chatStatus,
            agentEventData: data.agentEventData,
            isSubagent,
            subagentCount: subagentIds.length,
            activeSubagentCount,
            aborted: data.chatStatus === 'aborted',
            hasLoopAnomaly: Boolean(agentAnomaly),
            loopCount: agentAnomaly?.occurrences,
            statusSummary: data.statusSummary ?? null,
          });

          const behavior = (
            agentAnomaly
              ? intent.legacyBehavior
              : intent.kind === 'idle' && intent.confidence === 'inferred'
                ? data.behavior ?? 'idle'
                : intent.legacyBehavior
          ) as AgentBehavior;

          const statusSummary = agentAnomaly
            ? intent.headline
            : data.statusSummary ??
              intent.headline ??
              summarizeExecution({
                behavior,
                agentStatus: data.agentStatus,
                chatStatus: data.chatStatus,
                agentEventData: data.agentEventData,
                isSubagent,
              });

          const prevBehavior = prevBehaviorsRef.current[sessionId];
          const wasActive = prevBehavior ? isActiveBehavior(prevBehavior as AgentBehavior) : false;
          const isActive = isActiveBehavior(behavior);
          const taskStartTime = !wasActive && isActive ? now : (existing.currentTask?.startedAt ?? now);

          const updatedState: AgentDashboardState = {
            ...existing,
            behavior,
            officeState: behaviorToOfficeState(behavior),
            lastActivity: now,
            streamType: data.agentStatus,
            toolName: tool.toolName,
            toolPhase: tool.toolPhase,
            statusSummary,
            lastRunId: data.lastRunId ?? existing.lastRunId ?? null,
            currentTask: isActive
              ? {
                  id: existing.currentTask?.id ?? `live-${sessionId}`,
                  title: statusSummary,
                  status: 'active',
                  startedAt: taskStartTime,
                }
              : null,
            totalTasks: isActive ? Math.max(existing.totalTasks, 1) : existing.totalTasks,
            sessionLog: [
              ...existing.sessionLog.filter((line) => !line.startsWith('Status: ') && !line.startsWith('Tool: ')),
              `Status: ${statusSummary}`,
              ...(tool.toolName
                ? [`Tool: ${tool.toolName}${tool.toolPhase ? ` (${tool.toolPhase})` : ''}`]
                : []),
            ].slice(-10),
          };

          liveAgentStatesRef.current = {
            ...liveAgentStatesRef.current,
            [sessionId]: updatedState,
          };
          setLiveAgentStates((prev) => ({
            ...prev,
            [sessionId]: updatedState,
          }));

          const displayName = meta?.name ?? data.agentName ?? sessionId;
          const displayEmoji = meta?.emoji ?? data.emoji ?? '🤖';

          if (prevBehavior && prevBehavior !== behavior) {
            const info = BEHAVIOR_INFO[behavior];
            if (info) {
              pushActivity(setLiveActivityFeed, {
                id: `sse-${now}-${++eventIdRef.current}-${sessionId}`,
                agentId: sessionId,
                agentName: displayName,
                agentEmoji: displayEmoji,
                type: 'state_change',
                message: `${info.emoji} ${statusSummary}`,
                timestamp: now,
              });
            }
          }
          prevBehaviorsRef.current[sessionId] = behavior;

          if (tool.toolName && tool.toolName !== existing.toolName) {
            pushActivity(setLiveActivityFeed, {
              id: `tool-${now}-${++eventIdRef.current}-${sessionId}`,
              agentId: sessionId,
              agentName: displayName,
              agentEmoji: displayEmoji,
              type: 'tool_call',
              message: `${tool.toolName}${tool.toolPhase ? ` (${tool.toolPhase})` : ''}`,
              timestamp: now,
            });
          }

          if (data.agentStatus === 'error') {
            pushActivity(setLiveActivityFeed, {
              id: `err-${now}-${++eventIdRef.current}-${sessionId}`,
              agentId: sessionId,
              agentName: displayName,
              agentEmoji: displayEmoji,
              type: 'error',
              message: statusSummary,
              timestamp: now,
            });
          } else if (data.agentStatus === 'assistant' && data.chatStatus === 'final') {
            pushActivity(setLiveActivityFeed, {
              id: `msg-${now}-${++eventIdRef.current}-${sessionId}`,
              agentId: sessionId,
              agentName: displayName,
              agentEmoji: displayEmoji,
              type: 'message',
              message: statusSummary,
              timestamp: now,
            });
          }
        } catch {
          // Ignore malformed SSE payloads
        }
      };

      const handleError = () => {
        if (es.readyState === EventSource.CLOSED) {
          sseFailureCountRef.current += 1;
          const backoffMs = Math.min(30_000, 1_000 * Math.pow(2, sseFailureCountRef.current - 1));
          sseReconnectBlockedUntilRef.current = Date.now() + backoffMs;
          cleanupInstance();
        }
      };

      let cleaned = false;
      const cleanupInstance = () => {
        if (cleaned) return;
        cleaned = true;
        es.removeEventListener('open', handleOpen);
        es.removeEventListener('state', handleState);
        es.removeEventListener('error', handleError);
        es.close();
        if (eventSourceCleanupRef.current === cleanupInstance) {
          eventSourceCleanupRef.current = null;
        }
      };

      es.addEventListener('open', handleOpen);
      es.addEventListener('state', handleState);
      es.addEventListener('error', handleError);
      eventSourceCleanupRef.current = cleanupInstance;
    };

    async function syncGateway() {
      const ok = await fetchSessions();
      if (cancelled) return;
      if (ok) {
        connectEventStream();
      } else {
        closeEventStream();
      }
    }

    void syncGateway();
    metadataTimerRef.current = setInterval(() => {
      void syncGateway();
    }, 5_000);

    return () => {
      cancelled = true;
      closeEventStream();
      if (metadataTimerRef.current) {
        clearInterval(metadataTimerRef.current);
        metadataTimerRef.current = null;
      }
    };
  }, [forceDemoMode, fetchSessions, getLiveRecorder]);

  // Multi-agent ScenarioSimulator tick loop (active during demoMode OR autoSimulating)
  useEffect(() => {
    if (simTimerRef.current) {
      clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }

    if (!isSimulating || simBundle.scenario.paused) {
      return;
    }

    const intervalMs = getScenarioIntervalMs(simBundle.scenario.speed);
    simTimerRef.current = setInterval(() => {
      setSimBundle((prev) => {
        if (prev.scenario.paused) return prev;
        const nextScenario = advanceScenarioTick(prev.scenario);
        const nextRecorder = new TraceRecorder(
          DEFAULT_MAX_TRACE_SPANS,
          prev.recorder.getState(),
        );
        ingestScenarioStepIntoRecorder(nextRecorder, nextScenario);
        return {
          scenario: nextScenario,
          recorder: nextRecorder,
          spans: nextRecorder.getSpans(),
          anomalies: nextRecorder.getAnomalies(),
        };
      });
    }, intervalMs);

    return () => {
      if (simTimerRef.current) {
        clearInterval(simTimerRef.current);
        simTimerRef.current = null;
      }
    };
  }, [isSimulating, simBundle.scenario.paused, simBundle.scenario.speed]);

  // Wave-2 Scenario Playback Controls
  const switchScenario = useCallback((presetId: ScenarioPresetId) => {
    setSimBundle((prev) => {
      const nextScenario = switchScenarioPreset(prev.scenario, presetId);
      const nextRecorder = new TraceRecorder(DEFAULT_MAX_TRACE_SPANS);
      ingestScenarioStepIntoRecorder(nextRecorder, nextScenario);
      return {
        scenario: nextScenario,
        recorder: nextRecorder,
        spans: nextRecorder.getSpans(),
        anomalies: nextRecorder.getAnomalies(),
      };
    });
  }, []);

  const toggleScenarioPause = useCallback((explicitPaused?: boolean) => {
    setSimBundle((prev) => {
      const targetPaused =
        typeof explicitPaused === 'boolean' ? explicitPaused : !prev.scenario.paused;
      const nextScenario = setScenarioPaused(prev.scenario, targetPaused);
      if (nextScenario === prev.scenario) return prev;
      return {
        ...prev,
        scenario: nextScenario,
      };
    });
  }, []);

  const setScenarioSpeed = useCallback((speed: PlaybackSpeed) => {
    setSimBundle((prev) => {
      const nextScenario = updateScenarioSpeedState(prev.scenario, speed);
      if (nextScenario === prev.scenario) return prev;
      return {
        ...prev,
        scenario: nextScenario,
      };
    });
  }, []);

  const stepScenario = useCallback(() => {
    setSimBundle((prev) => {
      const nextScenario = stepScenarioState(prev.scenario);
      const nextRecorder = new TraceRecorder(
        DEFAULT_MAX_TRACE_SPANS,
        prev.recorder.getState(),
      );
      ingestScenarioStepIntoRecorder(nextRecorder, nextScenario);
      return {
        scenario: nextScenario,
        recorder: nextRecorder,
        spans: nextRecorder.getSpans(),
        anomalies: nextRecorder.getAnomalies(),
      };
    });
  }, []);

  const resetScenario = useCallback(() => {
    setSimBundle((prev) => {
      const nextScenario = resetScenarioState(prev.scenario);
      const nextRecorder = new TraceRecorder(DEFAULT_MAX_TRACE_SPANS);
      ingestScenarioStepIntoRecorder(nextRecorder, nextScenario);
      return {
        scenario: nextScenario,
        recorder: nextRecorder,
        spans: nextRecorder.getSpans(),
        anomalies: nextRecorder.getAnomalies(),
      };
    });
  }, []);

  const clearTraces = useCallback(() => {
    const liveRecorder = getLiveRecorder();
    liveRecorder.clear();
    setLiveTraceSnapshot({ spans: [], anomalies: [] });
    setSimBundle((prev) => {
      const freshRecorder = new TraceRecorder(DEFAULT_MAX_TRACE_SPANS);
      return {
        ...prev,
        recorder: freshRecorder,
        spans: [],
        anomalies: [],
      };
    });
  }, [getLiveRecorder]);

  // Manual behavior override (works in both live and simulated modes)
  const setBehavior = useCallback((agentId: string, behavior: AgentBehavior) => {
    const now = Date.now();
    if (isSimulatingRef.current) {
      setSimBundle((prev) => {
        const current = prev.scenario.agentStates[agentId];
        if (!current) return prev;
        return {
          ...prev,
          scenario: {
            ...prev.scenario,
            agentStates: {
              ...prev.scenario.agentStates,
              [agentId]: {
                ...current,
                behavior,
                officeState: behaviorToOfficeState(behavior),
                statusSummary: summarizeExecution({ behavior }),
                lastActivity: now,
              },
            },
          },
        };
      });
      return;
    }

    setLiveAgentStates((prev) => {
      if (!prev[agentId]) return prev;
      const updated: AgentDashboardState = {
        ...prev[agentId],
        behavior,
        officeState: behaviorToOfficeState(behavior),
        statusSummary: summarizeExecution({ behavior }),
        lastActivity: now,
      };
      liveAgentStatesRef.current = {
        ...liveAgentStatesRef.current,
        [agentId]: updated,
      };
      return {
        ...prev,
        [agentId]: updated,
      };
    });
  }, []);

  const restartSession = useCallback(async (agentId: string) => {
    if (isSimulatingRef.current) {
      const agent = agentMetaRef.current[agentId];
      if (agent) {
        const resetEvent: ActivityEvent = {
          id: `sim-restart-${Date.now()}-${++eventIdRef.current}`,
          agentId,
          agentName: agent.name,
          agentEmoji: agent.emoji,
          type: 'system',
          message: 'Session reset in scenario simulator',
          timestamp: Date.now(),
        };
        setSimBundle((prev) => ({
          ...prev,
          scenario: {
            ...prev.scenario,
            events: [resetEvent, ...prev.scenario.events].slice(0, MAX_ACTIVITY_EVENTS),
          },
        }));
      }
      return;
    }

    const key = sessionKeyRef.current[agentId];
    if (!key) return;

    try {
      const resp = await fetch('/api/gateway/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset', sessionKey: key }),
      });
      const data = await resp.json();

      const agent = agentMetaRef.current[agentId];
      if (agent && mountedRef.current) {
        pushActivity(setLiveActivityFeed, {
          id: `restart-${Date.now()}-${++eventIdRef.current}`,
          agentId,
          agentName: agent.name,
          agentEmoji: agent.emoji,
          type: 'system',
          message: data.ok ? 'Session reset' : `Reset failed: ${data.error}`,
          timestamp: Date.now(),
        });
      }

      scheduleTimeout(() => {
        void fetchSessions();
      }, 1000);
    } catch (err) {
      console.error('Restart failed:', err);
    }
  }, [fetchSessions, scheduleTimeout]);

  const pollForReply = useCallback(async (
    agentId: string,
    key: string,
    scope: ChatScope = 'direct',
    baselineAssistantCount = 0,
  ) => {
    const meta = agentMetaRef.current[agentId];
    if (!meta) return;

    const pollSeq = (pollSeqByAgentRef.current[agentId] ?? 0) + 1;
    pollSeqByAgentRef.current[agentId] = pollSeq;

    const maxAttempts = 90;
    const thinkingId = `msg-${Date.now()}-${++chatSeqRef.current}-thinking-${agentId}`;

    addThreadMessage(agentId, createChatMessage({
      id: thinkingId,
      agentId,
      agentName: meta.name,
      agentEmoji: meta.emoji,
      role: 'agent',
      content: 'Thinking...',
      scope,
      channel: 'agent',
      isThinking: true,
    }));

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await new Promise<void>((resolve) => {
        scheduleTimeout(resolve, 1000);
      });
      if (!mountedRef.current || pollSeqByAgentRef.current[agentId] !== pollSeq) {
        return;
      }
      if (attempt % 3 !== 0) continue;

      try {
        const resp = await fetch('/api/gateway/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'history', sessionKey: key, limit: 20 }),
        });
        const data = await resp.json();

        if (!mountedRef.current || pollSeqByAgentRef.current[agentId] !== pollSeq) {
          return;
        }
        if (!data.ok || !Array.isArray(data.result?.messages)) continue;

        const messages = data.result.messages as Array<{
          role: string;
          content?: string | Array<{ type: string; text?: string }>;
        }>;

        const assistantMsgs = messages.filter((m) => m.role === 'assistant');
        if (baselineAssistantCount > 0 && assistantMsgs.length <= baselineAssistantCount) {
          continue;
        }

        const lastMsg = messages[messages.length - 1];
        if (!lastMsg || lastMsg.role !== 'assistant') continue;

        const content = extractTextFromRawMessage(lastMsg.content);
        if (!content) continue;

        const displayContent = content.length > 2000
          ? `${content.slice(0, 2000)}\n\n...(truncated)`
          : content;

        const fingerprint = hashMessageContent(displayContent);
        const replyId = `msg-reply-${agentId}-${assistantMsgs.length}-${fingerprint}`;
        const reply = createChatMessage({
          id: replyId,
          agentId,
          agentName: meta.name,
          agentEmoji: meta.emoji,
          role: 'agent',
          content: displayContent,
          scope,
          channel: 'agent',
        });

        setChatMessages((prev) => {
          const currentThread = prev[agentId] ?? [];
          const withoutThinking = currentThread.filter((m) => m.id !== thinkingId);
          return {
            ...prev,
            [agentId]: appendUniqueMessage(withoutThinking, reply, MAX_THREAD_MESSAGES),
          };
        });
        addGlobalMessage({ ...reply, channel: 'global' });
        return;
      } catch {
        // Ignore transient poll errors and continue polling
      }
    }

    if (!mountedRef.current || pollSeqByAgentRef.current[agentId] !== pollSeq) {
      return;
    }

    setChatMessages((prev) => ({
      ...prev,
      [agentId]: (prev[agentId] ?? []).map((message) =>
        message.id === thinkingId
          ? {
              ...message,
              content: 'No reply yet (agent may still be processing)',
              isThinking: false,
              timestamp: Date.now(),
            }
          : message,
      ),
    }));
  }, [addGlobalMessage, addThreadMessage, scheduleTimeout]);

  const loadChatHistory = useCallback(async (agentId: string) => {
    if (isSimulatingRef.current) return;

    const key = sessionKeyRef.current[agentId];
    const meta = agentMetaRef.current[agentId];
    if (!key || !meta) return;

    try {
      const resp = await fetch('/api/gateway/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'history', sessionKey: key, limit: 50 }),
      });
      const data = await resp.json();

      if (!mountedRef.current || !data.ok || !Array.isArray(data.result?.messages)) return;

      const rawMessages = data.result.messages as Array<{
        role: string;
        content?: string | Array<{ type: string; text?: string }>;
      }>;

      const converted: ChatMessage[] = [];
      const now = Date.now();

      for (const msg of rawMessages) {
        if (msg.role === 'system') continue;

        const role: ChatMessage['role'] = msg.role === 'assistant' ? 'agent' : 'user';
        const content = extractTextFromRawMessage(msg.content);
        if (!content) continue;

        const displayContent = content.length > 2000
          ? `${content.slice(0, 2000)}\n\n...(truncated)`
          : content;

        converted.push({
          id: `history-${agentId}-${converted.length}-${hashMessageContent(displayContent)}`,
          agentId,
          agentName: meta.name,
          agentEmoji: meta.emoji,
          role,
          content: displayContent,
          timestamp: now - (rawMessages.length - converted.length) * 1000,
          scope: 'history',
          channel: 'agent',
        });
      }

      addThreadMessages(agentId, converted);
    } catch {
      // Silently ignore history load errors
    }
  }, [addThreadMessages]);

  const sendChat = useCallback((agentId: string, message: string) => {
    const meta = agentMetaRef.current[agentId];
    if (!meta) return;

    const seq = ++chatSeqRef.current;
    const outgoing = createChatMessage({
      id: `msg-${Date.now()}-${seq}-user-${agentId}`,
      agentId,
      agentName: meta.name,
      agentEmoji: meta.emoji,
      role: 'user',
      content: message,
      scope: 'direct',
      channel: 'agent',
    });

    addThreadMessage(agentId, outgoing);
    addGlobalMessage({ ...outgoing, channel: 'global' });

    if (isSimulatingRef.current) {
      const simState = simAgentStatesRef.current[agentId];
      const contextualReply =
        simState?.lastMessagePreview ||
        simState?.statusSummary ||
        DEMO_CHAT_RESPONSES[seq % DEMO_CHAT_RESPONSES.length];

      scheduleTimeout(() => {
        const reply = createChatMessage({
          id: `msg-${Date.now()}-${++chatSeqRef.current}-agent-${agentId}`,
          agentId,
          agentName: meta.name,
          agentEmoji: meta.emoji,
          role: 'agent',
          content: contextualReply,
          scope: 'direct',
          channel: 'agent',
        });
        addThreadMessage(agentId, reply);
        addGlobalMessage({ ...reply, channel: 'global' });
      }, 600);
      return;
    }

    const key = sessionKeyRef.current[agentId];
    if (!key) return;

    fetch('/api/gateway/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send', sessionKey: key, message }),
    })
      .then((resp) => resp.json())
      .then((data) => {
        if (!mountedRef.current) return;
        if (data.ok) {
          return pollForReply(agentId, key, 'direct');
        }

        const errorReply = createChatMessage({
          id: `msg-${Date.now()}-${++chatSeqRef.current}-error-${agentId}`,
          agentId,
          agentName: meta.name,
          agentEmoji: meta.emoji,
          role: 'system',
          content: `Send failed: ${data.error}`,
          scope: 'direct',
          channel: 'agent',
        });
        addThreadMessage(agentId, errorReply);
        addGlobalMessage({ ...errorReply, channel: 'global' });
      })
      .catch(() => {
        if (!mountedRef.current) return;
        const errorReply = createChatMessage({
          id: `msg-${Date.now()}-${++chatSeqRef.current}-error-${agentId}`,
          agentId,
          agentName: meta.name,
          agentEmoji: meta.emoji,
          role: 'system',
          content: 'Failed to send message',
          scope: 'direct',
          channel: 'agent',
        });
        addThreadMessage(agentId, errorReply);
        addGlobalMessage({ ...errorReply, channel: 'global' });
      });
  }, [addGlobalMessage, addThreadMessage, pollForReply, scheduleTimeout]);

  const sendGlobalChat = useCallback(async (
    message: string,
    sender?: Pick<OwnerConfig, 'name' | 'emoji'>,
  ) => {
    const targets = agents.filter((agent) => !agent.isSubagent);
    if (targets.length === 0) return;
    const speakerName = sender?.name?.trim() || 'Boss';
    const speakerEmoji = sender?.emoji?.trim() || 'B';

    const broadcastSeq = ++chatSeqRef.current;
    const broadcastId = `broadcast-${Date.now()}-${broadcastSeq}`;
    addGlobalMessage(createChatMessage({
      id: broadcastId,
      agentId: 'global',
      agentName: speakerName,
      agentEmoji: speakerEmoji,
      role: 'user',
      content: message,
      scope: 'broadcast',
      channel: 'global',
      targetIds: targets.map((agent) => agent.id),
    }));

    for (const target of targets) {
      addThreadMessage(target.id, createChatMessage({
        id: `${broadcastId}-${target.id}`,
        agentId: target.id,
        agentName: target.name,
        agentEmoji: target.emoji,
        role: 'user',
        content: `[Broadcast] ${message}`,
        scope: 'broadcast',
        channel: 'agent',
        targetIds: targets.map((agent) => agent.id),
      }));
    }

    if (isSimulatingRef.current) {
      targets.forEach((target, idx) => {
        const simState = simAgentStatesRef.current[target.id];
        const contextualReply =
          simState?.lastMessagePreview ||
          simState?.statusSummary ||
          DEMO_CHAT_RESPONSES[(broadcastSeq + idx) % DEMO_CHAT_RESPONSES.length];

        scheduleTimeout(() => {
          const reply = createChatMessage({
            id: `demo-broadcast-${Date.now()}-${++chatSeqRef.current}-${target.id}`,
            agentId: target.id,
            agentName: target.name,
            agentEmoji: target.emoji,
            role: 'agent',
            content: contextualReply,
            scope: 'broadcast',
            channel: 'agent',
          });
          addThreadMessage(target.id, reply);
          addGlobalMessage({ ...reply, channel: 'global' });
        }, 500 + idx * 250);
      });
      return;
    }

    const targetEntries = targets
      .map((target) => ({ target, key: sessionKeyRef.current[target.id] }))
      .filter((entry): entry is { target: AgentConfig; key: string } => typeof entry.key === 'string' && entry.key.length > 0);
    const targetKeys = targetEntries.map((entry) => entry.key);

    if (targetKeys.length === 0) return;

    try {
      const resp = await fetch('/api/gateway/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'broadcast', sessionKeys: targetKeys, message }),
      });
      const data = await resp.json();

      if (!mountedRef.current) return;

      addGlobalMessage(createChatMessage({
        id: `broadcast-status-${Date.now()}-${++chatSeqRef.current}`,
        agentId: 'system',
        agentName: 'System',
        agentEmoji: '🖥️',
        role: 'system',
        content: data.failed?.length
          ? `Broadcast delivered to ${data.delivered?.length ?? 0}/${targetKeys.length} sessions`
          : `Broadcast delivered to ${targetKeys.length} sessions`,
        scope: 'broadcast',
        channel: 'global',
      }));

      const deliveredKeys = new Set<string>((data.delivered ?? []).map((item: { sessionKey: string }) => item.sessionKey));
      await Promise.all(
        targetEntries
          .filter((entry) => deliveredKeys.has(entry.key))
          .map((entry) => pollForReply(entry.target.id, entry.key, 'broadcast')),
      );
    } catch {
      if (!mountedRef.current) return;
      addGlobalMessage(createChatMessage({
        id: `broadcast-error-${Date.now()}-${++chatSeqRef.current}`,
        agentId: 'system',
        agentName: 'System',
        agentEmoji: '🖥️',
        role: 'system',
        content: 'Broadcast failed',
        scope: 'broadcast',
        channel: 'global',
      }));
    }
  }, [addGlobalMessage, addThreadMessage, agents, pollForReply, scheduleTimeout]);

  return {
    agents,
    agentStates,
    activityFeed,
    systemStats,
    demoMode,
    connected: effectiveConnected,
    chatMessages,
    globalChatMessages,
    sessionKeys,
    sendChat,
    sendGlobalChat,
    setBehavior,
    restartSession,
    loadChatHistory,
    activeScenarioId: simBundle.scenario.presetId,
    scenarioPaused: simBundle.scenario.paused,
    scenarioSpeed: simBundle.scenario.speed,
    scenarioStepInfo,
    handoffs,
    switchScenario,
    toggleScenarioPause,
    setScenarioSpeed,
    stepScenario,
    resetScenario,
    autoSimulating,
    scenarioPresets: SCENARIO_PRESETS,
    traceSpans,
    loopAnomalies,
    clearTraces,
  };
}
