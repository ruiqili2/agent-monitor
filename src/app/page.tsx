"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Navbar from "@/components/dashboard/Navbar";
import SystemStats from "@/components/dashboard/SystemStats";
import AgentGrid from "@/components/dashboard/AgentGrid";
import ActivityFeed from "@/components/dashboard/ActivityFeed";
import AutoworkPanel from "@/components/dashboard/AutoworkPanel";
import ChatWindow from "@/components/chat/ChatWindow";
import GlobalChatPanel from "@/components/chat/GlobalChatPanel";
import SettingsPanel from "@/components/settings/SettingsPanel";
import MiniOffice from "@/components/office/MiniOffice";
import TokenTracker from "@/components/TokenTracker";
import PerformanceMetrics from "@/components/PerformanceMetrics";
import AgentMeeting from "@/components/meeting/AgentMeeting";
import AchievementList from "@/components/achievements/AchievementList";
import Leaderboard from "@/components/achievements/Leaderboard";
import MetricsDashboard from "@/components/metrics/MetricsDashboard";
import RateLimitHealthStrip from "@/components/alerts/RateLimitHealthStrip";
import GuardrailsAlertCenter from "@/components/alerts/GuardrailsAlertCenter";
import FlightRecorderBar from "@/components/replay/FlightRecorderBar";
import RunSummaryExporter from "@/components/replay/RunSummaryExporter";
import WorkflowStageBar from "@/components/workflow/WorkflowStageBar";
import SubagentTopologyView from "@/components/workflow/SubagentTopologyView";
import HandoffTimeline from "@/components/workflow/HandoffTimeline";
import ExecutionWaterfall from "@/components/trace/ExecutionWaterfall";
import UsageEconomicsDashboard from "@/components/usage/UsageEconomicsDashboard";
import ContextWindowRadar from "@/components/usage/ContextWindowRadar";
import SubtreeCostLedger from "@/components/usage/SubtreeCostLedger";
import ModelEfficiencyArena from "@/components/arena/ModelEfficiencyArena";
import WorkflowPlaybookStudio from "@/components/playbooks/WorkflowPlaybookStudio";
import RuntimeSourcesPanel from "@/components/runtimes/RuntimeSourcesPanel";
import OtlpBridgePanel from "@/components/telemetry/OtlpBridgePanel";
import CouncilChamber from "@/components/council/CouncilChamber";
import CommandPalette, {
  type PaletteScenarioPreset,
  type PaletteViewOption,
} from "@/components/shortcuts/CommandPalette";
import ShortcutHelp from "@/components/shortcuts/ShortcutHelp";
import AgentSubtreeDrawer from "@/components/inspector/AgentSubtreeDrawer";
import { useAgents } from "@/hooks/useAgents";
import { useTokenTracking } from "@/hooks/useMetrics";
import {
  initialAchievementState,
  checkAchievements,
  getUnlockedAchievements,
} from "@/lib/achievements";
import { calculateLevel, calculateProgress, calculateTokenXP } from "@/lib/xp";
import type {
  AgentConfig,
  AutoworkConfig,
  AutoworkPolicy,
  ChatMessage,
  DashboardConfig,
  OwnerConfig,
} from "@/lib/types";
import { clearConfig, loadConfig, saveConfig } from "@/lib/config";
import {
  evaluateGuardrails,
  loadGuardrailPolicy,
  type GuardrailPolicy,
} from "@/lib/guardrails";
import { useFlightRecorder } from "@/lib/flight-recorder";
import { buildWorkflowTopology } from "@/lib/workflow-graph";
import {
  DEFAULT_SCENARIO_PRESET,
  SCENARIO_PRESETS,
  advanceScenarioTick,
  controlScenarioPlayback,
  createScenarioState,
  getScenarioIntervalMs,
  type PlaybackSpeed,
  type ScenarioPresetId,
  type ScenarioState,
} from "@/lib/scenario-simulator";
import {
  TraceRecorder,
  generateDemoTraceSpans,
  type TraceSpan,
} from "@/lib/trace-store";
import { behaviorToOfficeState, isActiveBehavior } from "@/lib/state-mapper";
import {
  calculateCompletedTasks,
  calculateMeetings,
  calculateMessages,
  calculateAvgResponseTime,
  calculateProductivityScore,
  calculateAgentStats,
} from "@/lib/metrics-helpers";

const DEFAULT_AUTOWORK: AutoworkConfig = {
  maxSendsPerTick: 0,
  defaultDirective:
    "Check your memory and recent context, then continue the highest-impact task for your role. Do real work now and move the task forward.",
  policies: {},
};

export type DashboardTab =
  | "overview"
  | "topology"
  | "trace"
  | "economics"
  | "workflows"
  | "guardrails"
  | "council"
  | "achievements";

const TAB_ITEMS: ReadonlyArray<{
  id: DashboardTab;
  label: string;
}> = [
  { id: "overview", label: "📊 Overview" },
  { id: "topology", label: "🕸️ Subagent Flow & DAG" },
  { id: "trace", label: "🔬 Live Trace & OTLP" },
  { id: "economics", label: "🪙 Token & Cost Economics" },
  { id: "workflows", label: "🎬 Playbooks & Autowork" },
  { id: "guardrails", label: "🛡️ Guardrails & 429" },
  { id: "council", label: "🏛️ AI Council" },
  { id: "achievements", label: "🏆 Achievements & XP" },
];

const COMMAND_CENTER_VIEWS: PaletteViewOption[] = [
  {
    id: "overview",
    label: "Overview",
    icon: "📊",
    description: "Live pixel office, swarm stage bar, sessions grid & context radar",
    keywords: ["dashboard", "home", "main", "grid", "office", "overview"],
    shortcut: "Ctrl+1",
  },
  {
    id: "topology",
    label: "Subagent Flow & DAG",
    icon: "🕸️",
    description: "Parent-child delegation DAG, stage bar & live handoff timeline",
    keywords: ["dag", "graph", "tree", "hierarchy", "subagent", "lineage", "flow", "topology"],
  },
  {
    id: "trace",
    label: "Live Trace & OTLP",
    icon: "🔬",
    description: "Execution span waterfall, loop detector & OpenTelemetry OTLP bridge",
    keywords: ["spans", "timeline", "waterfall", "tools", "otlp", "opentelemetry", "debug", "trace"],
  },
  {
    id: "economics",
    label: "Token & Cost Economics",
    icon: "🪙",
    description: "FinOps burn rate, hierarchical subtree cost ledger & model efficiency arena",
    keywords: ["tokens", "cost", "spend", "budget", "finops", "arena", "ledger", "economics"],
  },
  {
    id: "workflows",
    label: "Playbooks & Autowork",
    icon: "🎬",
    description: "Multi-stage orchestration playbooks & autonomous tick policies",
    keywords: ["playbooks", "autowork", "automation", "pipelines", "templates", "workflows"],
  },
  {
    id: "guardrails",
    label: "Guardrails & 429",
    icon: "🛡️",
    description: "HTTP 429 cooldown tracker, context cliffs, zombie subagents & 1-click fixes",
    keywords: ["guardrails", "alerts", "429", "rate-limit", "safety", "anomalies", "health"],
  },
  {
    id: "council",
    label: "AI Council",
    icon: "🏛️",
    description: "Multi-agent deliberation stage, consensus meter & weighted voting matrix",
    keywords: ["debate", "consensus", "meeting", "voting", "deliberation", "council"],
  },
  {
    id: "achievements",
    label: "Achievements & XP",
    icon: "🏆",
    description: "Unlocked badges, XP progression, agent leaderboards & performance metrics",
    keywords: ["achievements", "xp", "leaderboard", "metrics", "badges", "level"],
  },
];

const COMMAND_CENTER_SCENARIOS: PaletteScenarioPreset[] = SCENARIO_PRESETS.map((preset) => ({
  id: preset.id,
  label: `Scenario: ${preset.name}`,
  icon: preset.emoji,
  description: preset.description,
  keywords: [preset.id, preset.shortName, ...preset.tags, "simulator", "preset", "swarm"],
}));

const PRESET_INITIAL_STEP: Record<ScenarioPresetId, number> = {
  "pr-swarm": 5, // Showcases full 6-agent Coordinator + Subagent Swarm immediately
  "deep-research": 2, // Lead Researcher + 4 concurrent domain Scouts
  "incident-warroom": 3, // Incident Commander + 3 War-Room Subagents with live escalation
  "hybrid-fleet": 2, // Depth-2 7-agent Cloud + Local Ollama Swarm
};

function resolveScenarioPresetId(rawId: string): ScenarioPresetId | null {
  if (
    rawId === "pr-swarm" ||
    rawId === "deep-research" ||
    rawId === "incident-warroom" ||
    rawId === "hybrid-fleet"
  ) {
    return rawId;
  }
  if (rawId === "parallel-swarm") return "pr-swarm";
  if (rawId === "deep-research-dag") return "deep-research";
  if (rawId === "incident-war-room") return "incident-warroom";
  if (rawId === "code-review-council" || rawId === "context-pressure") return "hybrid-fleet";
  return null;
}

export default function DashboardPage() {
  const [isClientMounted, setIsClientMounted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showExporter, setShowExporter] = useState(false);
  const [inspectAgentId, setInspectAgentId] = useState<string | null>(null);
  const [chatAgent, setChatAgent] = useState<string | null>(null);
  const [config, setConfig] = useState<DashboardConfig>(() => loadConfig());
  const [autoworkConfig, setAutoworkConfig] = useState<AutoworkConfig>(DEFAULT_AUTOWORK);
  const [autoworkLoading, setAutoworkLoading] = useState(true);
  const [autoworkSaving, setAutoworkSaving] = useState(false);
  const [autoworkRunning, setAutoworkRunning] = useState(false);
  const [activeTab, setActiveTab] = useState<DashboardTab>("overview");

  // Built-in Multi-Agent Swarm Simulator state (auto-fallback when no live gateway is connected)
  const [simulatorOverride, setSimulatorOverride] = useState<boolean | null>(null);
  const [scenarioState, setScenarioState] = useState<ScenarioState>(() =>
    createScenarioState(DEFAULT_SCENARIO_PRESET, {
      initialStep: PRESET_INITIAL_STEP[DEFAULT_SCENARIO_PRESET],
      now: Date.now(),
    }),
  );
  const [simChatMessages, setSimChatMessages] = useState<Record<string, ChatMessage[]>>({});
  const [simGlobalMessages, setSimGlobalMessages] = useState<ChatMessage[]>([]);

  // Shared Guardrails policy & alert triage state across top strip and Guardrails tab
  const [guardrailPolicy, setGuardrailPolicy] = useState<GuardrailPolicy>(() =>
    loadGuardrailPolicy(),
  );
  const [acknowledgedAlertIds, setAcknowledgedAlertIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [dismissedAlertIds, setDismissedAlertIds] = useState<Set<string>>(
    () => new Set(),
  );

  // TraceRecorder for Live Trace & OTLP waterfall
  const traceRecorderRef = useRef<TraceRecorder | null>(null);
  if (!traceRecorderRef.current) {
    traceRecorderRef.current = new TraceRecorder();
  }
  const [recordedSpans, setRecordedSpans] = useState<TraceSpan[]>([]);
  const [traceAnchorMs] = useState<number>(() => Date.now());
  const globalChatSectionRef = useRef<HTMLDivElement | null>(null);

  const {
    agents,
    agentStates,
    activityFeed,
    systemStats,
    demoMode,
    connected,
    chatMessages,
    globalChatMessages,
    sendChat,
    sendGlobalChat,
    restartSession,
    autoSimulating,
  } = useAgents(config.demoMode);

  // Seamlessly prioritize real connected sessions when `connected && agents.length > 0`,
  // while falling back out-of-the-box to the 6-agent Swarm Simulator when offline.
  const hasLiveGatewaySessions = connected && agents.length > 0;
  const autoSimulatorEligible =
    !connected && !config.demoMode && (agents.length === 0 || Boolean(autoSimulating));
  const isSimulatorActive =
    simulatorOverride !== null
      ? simulatorOverride
      : !hasLiveGatewaySessions && autoSimulatorEligible;

  // Live tick interval for the Interactive Swarm Simulator
  useEffect(() => {
    if (!isSimulatorActive || scenarioState.paused) return;
    const intervalMs = getScenarioIntervalMs(scenarioState.speed);
    const timer = setInterval(() => {
      setScenarioState((prev) => advanceScenarioTick(prev, { now: Date.now() }));
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isSimulatorActive, scenarioState.paused, scenarioState.speed]);

  // Global `?` and `F1` shortcut listener for ShortcutHelp overlay
  useEffect(() => {
    setIsClientMounted(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F1") {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
        return;
      }
      const target = e.target as Element | null;
      const inEditable = Boolean(
        target?.closest?.("input, textarea, select, [contenteditable]"),
      );
      if (inEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Merge user agent appearance overrides onto active agents (live or simulated)
  const rawActiveAgents = isSimulatorActive ? scenarioState.agents : agents;
  const activeAgents = useMemo(() => {
    const overrideMap = new Map(config.agents.map((agent) => [agent.id, agent]));
    return rawActiveAgents.map((agent) => {
      const override = overrideMap.get(agent.id);
      return override ? { ...agent, ...override } : agent;
    });
  }, [rawActiveAgents, config.agents]);

  const activeAgentStates = isSimulatorActive ? scenarioState.agentStates : agentStates;
  const activeEvents = isSimulatorActive ? scenarioState.events : activityFeed;
  const activeHandoffs = isSimulatorActive ? scenarioState.handoffs : undefined;
  const activeSystemStats = isSimulatorActive ? scenarioState.systemStats : systemStats;

  const mergedGlobalChatMessages = useMemo(
    () => (isSimulatorActive ? [...globalChatMessages, ...simGlobalMessages] : globalChatMessages),
    [globalChatMessages, isSimulatorActive, simGlobalMessages],
  );

  // DVR Flight Recorder & Time-Travel state reconstruction
  const {
    frames: recorderFrames,
    isLive,
    selectedFrameIndex,
    effectiveAgents,
    effectiveAgentStates,
    effectiveSystemStats,
    scrubTo,
    stepBackward,
    stepForward,
    returnToLive,
  } = useFlightRecorder({
    agents: activeAgents,
    agentStates: activeAgentStates,
    activityFeed: activeEvents,
    globalChatMessages: mergedGlobalChatMessages,
    systemStats: activeSystemStats,
  });

  // Ingest live/simulated agent state updates into TraceRecorder
  useEffect(() => {
    const recorder = traceRecorderRef.current;
    if (!recorder || activeAgents.length === 0) return;
    const now = Date.now();

    for (const agent of activeAgents) {
      const state = activeAgentStates[agent.id];
      const childIds = agent.subagentIds ?? [];
      const activeSubagentCount = childIds.filter((cid) => {
        const childBehavior = activeAgentStates[cid]?.behavior;
        return childBehavior ? isActiveBehavior(childBehavior) : false;
      }).length;
      const contextFillRatio =
        state?.maxContextTokens && state.maxContextTokens > 0 && typeof state.contextTokens === "number"
          ? Math.min(1, state.contextTokens / state.maxContextTokens)
          : null;

      recorder.ingestSession(
        {
          agentId: agent.id,
          agentName: agent.name,
          agentEmoji: agent.emoji,
          parentAgentId: agent.parentId ?? null,
          isSubagent: Boolean(agent.isSubagent),
          runId: state?.lastRunId ?? null,
          toolName: state?.toolName ?? null,
          toolPhase: state?.toolPhase ?? null,
          agentStatus: state?.streamType ?? null,
          subagentCount: childIds.length,
          activeSubagentCount,
          contextFillRatio,
          aborted: state?.behavior === "dead",
          statusSummary: state?.statusSummary ?? null,
          lastMessagePreview: state?.lastMessagePreview ?? agent.lastMessagePreview ?? null,
          totalTokens: state?.totalTokens ?? 0,
          timestamp: now,
        },
        now,
      );
    }

    setRecordedSpans(recorder.getSpans());
  }, [activeAgents, activeAgentStates]);

  const demoFallbackSpans = useMemo(
    () =>
      generateDemoTraceSpans(effectiveAgents, {
        baseTime: traceAnchorMs - 10_000,
        includeLoopAnomaly: isSimulatorActive || demoMode,
      }),
    [effectiveAgents, traceAnchorMs, isSimulatorActive, demoMode],
  );

  const waterfallSpans = useMemo(() => {
    if (recordedSpans.length >= 6) {
      return recordedSpans;
    }
    const existingIds = new Set(recordedSpans.map((span) => span.spanId));
    return [
      ...demoFallbackSpans.filter((span) => !existingIds.has(span.spanId)),
      ...recordedSpans,
    ];
  }, [demoFallbackSpans, recordedSpans]);

  // Unified Workflow DAG & Handoff Topology (respects DVR time-travel state!)
  const effectiveTopology = useMemo(
    () =>
      buildWorkflowTopology(effectiveAgents, effectiveAgentStates, activeEvents, {
        handoffs: isLive ? activeHandoffs : undefined,
      }),
    [effectiveAgents, effectiveAgentStates, activeEvents, isLive, activeHandoffs],
  );

  // Guardrails & 429 evaluation
  const guardrailEvaluation = useMemo(
    () =>
      evaluateGuardrails(effectiveAgents, effectiveAgentStates, activeEvents, {
        policy: guardrailPolicy,
      }),
    [effectiveAgents, effectiveAgentStates, activeEvents, guardrailPolicy],
  );

  const activeAlertCount = useMemo(
    () =>
      guardrailEvaluation.alerts.filter((alert) => !dismissedAlertIds.has(alert.id)).length,
    [guardrailEvaluation.alerts, dismissedAlertIds],
  );

  // Simulator playback handlers
  const handleToggleSimulator = useCallback(() => {
    setSimulatorOverride((prev) => !(prev ?? autoSimulatorEligible));
    returnToLive();
  }, [autoSimulatorEligible, returnToLive]);

  const handleSelectScenarioPreset = useCallback(
    (presetId: ScenarioPresetId) => {
      if (!isSimulatorActive) {
        setSimulatorOverride(true);
      }
      returnToLive();
      setScenarioState((prev) =>
        createScenarioState(presetId, {
          paused: prev.paused,
          speed: prev.speed,
          initialStep: PRESET_INITIAL_STEP[presetId] ?? 2,
          now: Date.now(),
        }),
      );
    },
    [isSimulatorActive, returnToLive],
  );

  const handleToggleScenarioPause = useCallback(() => {
    setScenarioState((prev) => controlScenarioPlayback(prev, { type: "toggle_pause" }));
  }, []);

  const handleStepScenario = useCallback(() => {
    returnToLive();
    setScenarioState((prev) =>
      controlScenarioPlayback(prev, { type: "step", now: Date.now() }),
    );
  }, [returnToLive]);

  const handleResetScenario = useCallback(() => {
    returnToLive();
    setScenarioState((prev) =>
      controlScenarioPlayback(prev, { type: "reset", now: Date.now() }),
    );
  }, [returnToLive]);

  const handleScenarioSpeedChange = useCallback((speed: PlaybackSpeed) => {
    setScenarioState((prev) =>
      controlScenarioPlayback(prev, { type: "set_speed", speed }),
    );
  }, []);

  // Unified chat, broadcast & session reset handlers (work across Live Gateway and Swarm Simulator)
  const handleSendChat = useCallback(
    (agentId: string, message: string) => {
      if (!isSimulatorActive) {
        sendChat(agentId, message);
        return;
      }

      const target = effectiveAgents.find((a) => a.id === agentId);
      const agentName = target?.name ?? agentId;
      const agentEmoji = target?.emoji ?? "🤖";
      const now = Date.now();

      const outgoing: ChatMessage = {
        id: `sim-chat-user-${now}-${agentId}`,
        agentId,
        agentName,
        agentEmoji,
        role: "user",
        content: message,
        timestamp: now,
        scope: "direct",
        channel: "agent",
      };
      const reply: ChatMessage = {
        id: `sim-chat-agent-${now + 1}-${agentId}`,
        agentId,
        agentName,
        agentEmoji,
        role: "agent",
        content: `Acknowledged directive: "${message.slice(0, 120)}". Adjusting execution plan now.`,
        timestamp: now + 1,
        scope: "direct",
        channel: "agent",
      };

      setSimChatMessages((prev) => ({
        ...prev,
        [agentId]: [...(prev[agentId] ?? []), outgoing, reply].slice(-80),
      }));
      setSimGlobalMessages((prev) =>
        [
          ...prev,
          { ...outgoing, channel: "global" as const },
          { ...reply, channel: "global" as const },
        ].slice(-160),
      );
    },
    [effectiveAgents, isSimulatorActive, sendChat],
  );

  const handleSendGlobalChat = useCallback(
    async (message: string, sender?: Pick<OwnerConfig, "name" | "emoji">) => {
      if (!isSimulatorActive) {
        await sendGlobalChat(message, sender);
        return;
      }

      const primaries = effectiveAgents.filter((a) => !a.isSubagent);
      const now = Date.now();
      const broadcastMsg: ChatMessage = {
        id: `sim-bcast-${now}`,
        agentId: "global",
        agentName: sender?.name?.trim() || config.owner.name || "Boss",
        agentEmoji: sender?.emoji?.trim() || config.owner.emoji || "👩‍✈️",
        role: "user",
        content: message,
        timestamp: now,
        scope: "broadcast",
        channel: "global",
        targetIds: primaries.map((a) => a.id),
      };
      setSimGlobalMessages((prev) => [...prev, broadcastMsg].slice(-160));
    },
    [config.owner.emoji, config.owner.name, effectiveAgents, isSimulatorActive, sendGlobalChat],
  );

  const handleRestartSession = useCallback(
    async (agentId: string) => {
      if (!isSimulatorActive) {
        await restartSession(agentId);
        return;
      }

      setScenarioState((prev) => {
        const existing = prev.agentStates[agentId];
        if (!existing) return prev;
        const target = prev.agents.find((a) => a.id === agentId);
        const now = Date.now();
        return {
          ...prev,
          agentStates: {
            ...prev.agentStates,
            [agentId]: {
              ...existing,
              behavior: "working",
              officeState: behaviorToOfficeState("working"),
              statusSummary: "Session reset — resumed clean execution",
              lastActivity: now,
            },
          },
          events: [
            {
              id: `sim-reset-${now}-${agentId}`,
              agentId,
              agentName: target?.name ?? agentId,
              agentEmoji: target?.emoji ?? "🤖",
              type: "system" as const,
              message: "Session reset cleanly by operator",
              timestamp: now,
            },
            ...prev.events,
          ].slice(0, 80),
        };
      });
    },
    [isSimulatorActive, restartSession],
  );

  const handleRestartStuckAgents = useCallback(() => {
    for (const agent of effectiveAgents) {
      const behavior = effectiveAgentStates[agent.id]?.behavior;
      if (behavior === "dead" || behavior === "panicking" || behavior === "overloaded") {
        void handleRestartSession(agent.id);
      }
    }
  }, [effectiveAgentStates, effectiveAgents, handleRestartSession]);

  const handleUpdateAgent = useCallback((id: string, patch: Partial<AgentConfig>) => {
    setConfig((prev) => {
      const exists = prev.agents.some((agent) => agent.id === id);
      const base = effectiveAgents.find((agent) => agent.id === id);
      return {
        ...prev,
        agents: exists
          ? prev.agents.map((agent) => (agent.id === id ? { ...agent, ...patch } : agent))
          : [
              ...prev.agents,
              {
                id,
                name: patch.name ?? base?.name ?? id,
                emoji: patch.emoji ?? base?.emoji ?? "🤖",
                color: patch.color ?? base?.color ?? "#4FC3F7",
                avatar: patch.avatar ?? base?.avatar ?? "glasses",
              },
            ],
      };
    });
  }, [effectiveAgents]);

  const openAgent = chatAgent
    ? effectiveAgents.find((agent) => agent.id === chatAgent) ?? null
    : null;
  const openAgentMessages = useMemo(() => {
    if (!openAgent) return [];
    if (isSimulatorActive) {
      return [...(chatMessages[openAgent.id] ?? []), ...(simChatMessages[openAgent.id] ?? [])];
    }
    return chatMessages[openAgent.id] ?? [];
  }, [chatMessages, isSimulatorActive, openAgent, simChatMessages]);

  const ownerConfig = config.owner;
  const theme = config.theme;
  const tokenTotals = useTokenTracking(effectiveAgentStates);
  const primaryModel =
    effectiveAgents.find((agent) => effectiveAgentStates[agent.id])?.model || "unknown";

  // Calculate metrics & XP/Achievements from effective swarm state
  const derivedTaskCompleted = useMemo(() => {
    const fromEvents = calculateCompletedTasks(activeEvents);
    const fromHistory = Object.values(effectiveAgentStates).reduce(
      (sum, st) => sum + st.taskHistory.filter((t) => t.status === "completed").length,
      0,
    );
    return Math.max(fromEvents, fromHistory);
  }, [activeEvents, effectiveAgentStates]);

  const derivedMeetings = useMemo(
    () => calculateMeetings(activeEvents, effectiveAgentStates, mergedGlobalChatMessages),
    [activeEvents, effectiveAgentStates, mergedGlobalChatMessages],
  );

  const derivedMessages = useMemo(
    () => calculateMessages(chatMessages, mergedGlobalChatMessages, activeEvents),
    [chatMessages, mergedGlobalChatMessages, activeEvents],
  );

  const derivedAvgResponseTime = useMemo(
    () => calculateAvgResponseTime(activeEvents, effectiveAgentStates),
    [activeEvents, effectiveAgentStates],
  );

  const agentStatsMap = useMemo(() => {
    const stats = new Map<string, ReturnType<typeof calculateAgentStats>>();
    for (const agent of effectiveAgents) {
      const state = effectiveAgentStates[agent.id];
      if (!state) continue;
      stats.set(
        agent.id,
        calculateAgentStats(
          agent.id,
          agent.name || agent.id,
          agent.emoji || "🤖",
          state,
          activeEvents,
        ),
      );
    }
    return stats;
  }, [effectiveAgents, effectiveAgentStates, activeEvents]);

  const achievementState = useMemo(
    () =>
      checkAchievements(initialAchievementState, {
        tokens_sent: tokenTotals.totalTokens || 0,
        tasks_completed: derivedTaskCompleted,
        meetings_attended: derivedMeetings,
        messages_sent: derivedMessages,
        days_active: 1,
      }),
    [tokenTotals.totalTokens, derivedTaskCompleted, derivedMeetings, derivedMessages],
  );

  const unlockedAchievements = useMemo(
    () => getUnlockedAchievements(achievementState.achievements),
    [achievementState.achievements],
  );
  const derivedXP = useMemo(
    () => achievementState.totalXP + calculateTokenXP(tokenTotals.totalTokens || 0),
    [achievementState.totalXP, tokenTotals.totalTokens],
  );
  const derivedLevel = useMemo(() => calculateLevel(derivedXP), [derivedXP]);
  const currentLevelBase = useMemo(() => {
    let spent = 0;
    for (let level = 1; level < derivedLevel; level += 1) {
      spent += Math.floor(100 * Math.pow(1.5, level - 1));
    }
    return spent;
  }, [derivedLevel]);
  const derivedProgress = useMemo(
    () => calculateProgress(derivedXP - currentLevelBase, derivedLevel),
    [derivedXP, currentLevelBase, derivedLevel],
  );

  const productivityScore = useMemo(
    () => calculateProductivityScore(effectiveAgentStates, derivedTaskCompleted, derivedMessages),
    [effectiveAgentStates, derivedTaskCompleted, derivedMessages],
  );

  useEffect(() => {
    saveConfig(config);
  }, [config]);

  const loadAutowork = useCallback(async () => {
    try {
      setAutoworkLoading(true);
      const response = await fetch("/api/gateway/autowork");
      const data = await response.json();
      if (data.ok && data.config) {
        setAutoworkConfig(data.config);
      }
    } catch {
      // Ignore autowork load failures; panel will show current local state until retry.
    } finally {
      setAutoworkLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAutowork();
  }, [loadAutowork, connected]);

  const saveAutoworkConfig = useCallback(async (patch: Partial<AutoworkConfig>) => {
    try {
      setAutoworkSaving(true);
      const response = await fetch("/api/gateway/autowork", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await response.json();
      if (data.ok && data.config) {
        setAutoworkConfig(data.config);
      } else {
        setAutoworkConfig((prev) => ({ ...prev, ...patch }));
      }
    } catch {
      setAutoworkConfig((prev) => ({ ...prev, ...patch }));
    } finally {
      setAutoworkSaving(false);
    }
  }, []);

  const saveAutoworkPolicy = useCallback(
    async (sessionKey: string, patch: Partial<AutoworkPolicy>) => {
      try {
        setAutoworkSaving(true);
        const response = await fetch("/api/gateway/autowork", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionKey, ...patch }),
        });
        const data = await response.json();
        if (data.ok && data.config) {
          setAutoworkConfig(data.config);
        }
      } catch {
        // Keep local state if endpoint is offline
      } finally {
        setAutoworkSaving(false);
      }
    },
    [],
  );

  const runAutoworkNow = useCallback(
    async (sessionKey?: string) => {
      try {
        setAutoworkRunning(true);
        await fetch("/api/gateway/autowork", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(sessionKey ? { sessionKey } : {}),
        });
        await loadAutowork();
      } finally {
        setAutoworkRunning(false);
      }
    },
    [loadAutowork],
  );

  // Command Palette integration callbacks
  const handleSelectPaletteView = useCallback((viewId: string) => {
    if (viewId === "office") {
      setActiveTab("overview");
      return;
    }
    if (TAB_ITEMS.some((t) => t.id === viewId)) {
      setActiveTab(viewId as DashboardTab);
    }
  }, []);

  const handleSelectPaletteScenario = useCallback(
    (scenarioId: string) => {
      const resolved = resolveScenarioPresetId(scenarioId);
      if (resolved) {
        handleSelectScenarioPreset(resolved);
      }
    },
    [handleSelectScenarioPreset],
  );

  const handleBroadcastDirectiveFromPalette = useCallback(() => {
    globalChatSectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    const textarea = globalChatSectionRef.current?.querySelector("textarea");
    textarea?.focus();
  }, []);

  const handlePaletteAction = useCallback((action: string) => {
    if (action === "open-help") {
      setShowShortcuts(true);
    } else if (action === "open-settings") {
      setShowSettings(true);
    } else if (action === "nav-dashboard") {
      setActiveTab("overview");
    } else if (action === "nav-council") {
      setActiveTab("council");
    } else if (action === "nav-achievements") {
      setActiveTab("achievements");
    } else if (action === "nav-metrics") {
      setActiveTab("economics");
    }
  }, []);

  const handleAcknowledgeAlert = useCallback((alertId: string) => {
    setAcknowledgedAlertIds((prev) => {
      const next = new Set(prev);
      if (next.has(alertId)) {
        next.delete(alertId);
      } else {
        next.add(alertId);
      }
      return next;
    });
  }, []);

  const handleDismissAlert = useCallback((alertId: string) => {
    setDismissedAlertIds((prev) => {
      const next = new Set(prev);
      next.add(alertId);
      return next;
    });
  }, []);

  const renderWorkflowStageHeader = () => (
    <WorkflowStageBar
      topology={effectiveTopology}
      agents={effectiveAgents}
      agentStates={effectiveAgentStates}
      events={activeEvents}
      simulationMode={isSimulatorActive}
      activePresetId={scenarioState.presetId}
      paused={scenarioState.paused}
      speed={scenarioState.speed}
      currentStep={scenarioState.stepIndex}
      totalSteps={scenarioState.totalSteps}
      stepTitle={scenarioState.stepTitle}
      stepDescription={scenarioState.stepDescription}
      onSelectPreset={handleSelectScenarioPreset}
      onTogglePause={handleToggleScenarioPause}
      onStep={handleStepScenario}
      onReset={handleResetScenario}
      onSpeedChange={handleScenarioSpeedChange}
    />
  );

  const renderTab = () => {
    switch (activeTab) {
      case "topology":
        return (
          <div className="space-y-6" data-testid="tab-panel-topology">
            {renderWorkflowStageHeader()}
            <SubagentTopologyView
              topology={effectiveTopology}
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              events={activeEvents}
              handoffs={effectiveTopology.handoffs}
              selectedAgentId={null}
              onSelectAgent={(id) => {
                if (id) setInspectAgentId(id);
              }}
              onChatClick={(id) => setChatAgent(id)}
              onRestartAgent={(id) => void handleRestartSession(id)}
            />
            <HandoffTimeline
              handoffs={effectiveTopology.handoffs}
              selectedAgentId={inspectAgentId}
              onSelectAgent={(id) => setInspectAgentId(id)}
            />
          </div>
        );

      case "trace":
        return (
          <div className="space-y-6" data-testid="tab-panel-trace">
            <ExecutionWaterfall spans={waterfallSpans} />
            <OtlpBridgePanel
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              events={activeEvents}
              stats={effectiveSystemStats ?? activeSystemStats}
              pollIntervalMs={15000}
            />
          </div>
        );

      case "economics":
        return (
          <div className="space-y-6" data-testid="tab-panel-economics">
            <UsageEconomicsDashboard
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              activityFeed={activeEvents}
              onCompactAgent={(id) =>
                handleSendChat(
                  id,
                  "/compact Summarize completed findings and prune verbose tool outputs.",
                )
              }
            />
            <SubtreeCostLedger
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              onSelectAgent={(id) => setInspectAgentId(id)}
            />
            <ModelEfficiencyArena
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              activityFeed={activeEvents}
              demoMode={demoMode && !isSimulatorActive}
            />
          </div>
        );

      case "workflows":
        return (
          <div className="space-y-6" data-testid="tab-panel-workflows">
            <WorkflowPlaybookStudio
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              onDispatchPrompt={(agentId, prompt) => handleSendChat(agentId, prompt)}
              onBroadcast={(prompt) => handleSendGlobalChat(prompt, ownerConfig)}
              onApplyAutoworkDirective={async (sessionKey, directive) => {
                await saveAutoworkPolicy(sessionKey, { enabled: true, directive });
                await saveAutoworkConfig({ defaultDirective: directive });
              }}
            />
            <AutoworkPanel
              agents={effectiveAgents}
              config={autoworkConfig}
              loading={autoworkLoading}
              saving={autoworkSaving}
              running={autoworkRunning}
              onSaveConfig={saveAutoworkConfig}
              onSavePolicy={saveAutoworkPolicy}
              onRunNow={runAutoworkNow}
            />
          </div>
        );

      case "guardrails":
        return (
          <div className="space-y-6" data-testid="tab-panel-guardrails">
            <GuardrailsAlertCenter
              evaluation={guardrailEvaluation}
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              events={activeEvents}
              policy={guardrailPolicy}
              onPolicyChange={setGuardrailPolicy}
              acknowledgedIds={acknowledgedAlertIds}
              dismissedIds={dismissedAlertIds}
              onAcknowledgeAlert={handleAcknowledgeAlert}
              onDismissAlert={handleDismissAlert}
              onClearDismissed={() => setDismissedAlertIds(new Set())}
              onRestartAgent={handleRestartSession}
              onFocusAgent={(id) => setInspectAgentId(id)}
              onChatSteer={(id, directive) => handleSendChat(id, directive)}
              onPauseAutowork={() => saveAutoworkConfig({ maxSendsPerTick: 0 })}
            />
          </div>
        );

      case "council":
        return (
          <div className="space-y-6" data-testid="tab-panel-council">
            <CouncilChamber mode="embedded" agents={effectiveAgents} />
          </div>
        );

      case "achievements":
        return (
          <div className="space-y-6" data-testid="tab-panel-achievements">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">Unlocked</div>
                <div className="text-2xl font-bold text-[var(--text-primary)]">
                  {achievementState.unlockedCount}/{achievementState.achievements.length}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">Achievement XP</div>
                <div className="text-2xl font-bold text-[var(--accent-primary)]">
                  {achievementState.totalXP.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4">
                <div className="text-xs text-[var(--text-secondary)]">Level Progress</div>
                <div className="text-2xl font-bold text-[var(--text-primary)]">
                  {derivedLevel} · {derivedProgress.toFixed(0)}%
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <PerformanceMetrics
                tasksCompleted={derivedTaskCompleted}
                avgResponseTime={derivedAvgResponseTime}
                successRate={derivedTaskCompleted > 0 ? 100 : 0}
                xp={derivedXP}
                level={derivedLevel}
                achievements={unlockedAchievements.map((achievement) => achievement.name)}
              />
              <TokenTracker
                totalTokens={tokenTotals.totalTokens || 0}
                inputTokens={tokenTotals.inputTokens || 0}
                outputTokens={tokenTotals.outputTokens || 0}
                model={primaryModel}
              />
              <AgentMeeting agents={effectiveAgents} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Leaderboard
                entries={[...effectiveAgents]
                  .map((a) => ({
                    rank: 0,
                    agentId: a.id,
                    agentName: a.name || a.id,
                    agentEmoji: a.emoji || "🤖",
                    value: effectiveAgentStates[a.id]?.totalTokens || 0,
                  }))
                  .sort((a, b) => b.value - a.value)
                  .map((entry, index) => ({ ...entry, rank: index + 1 }))}
                title="Top Agents by Tokens"
                icon="📊"
              />
              <Leaderboard
                entries={[...effectiveAgents]
                  .map((a) => ({
                    rank: 0,
                    agentId: a.id,
                    agentName: a.name || a.id,
                    agentEmoji: a.emoji || "🤖",
                    value:
                      agentStatsMap.get(a.id)?.completedTasks ||
                      effectiveAgentStates[a.id]?.taskHistory.filter(
                        (t) => t.status === "completed",
                      ).length ||
                      0,
                  }))
                  .sort((a, b) => b.value - a.value)
                  .map((entry, index) => ({ ...entry, rank: index + 1 }))}
                title="Top Agents by Completed Actions"
                icon="✅"
              />
            </div>

            <MetricsDashboard
              data={{
                tokensSent: tokenTotals.totalTokens || 0,
                tasksCompleted: derivedTaskCompleted,
                meetingsAttended: derivedMeetings,
                messagesSent: derivedMessages,
                avgResponseTime: derivedAvgResponseTime,
                productivityScore,
              }}
              period="weekly"
            />

            <AchievementList achievements={achievementState.achievements} filter="all" />
          </div>
        );

      case "overview":
      default:
        return (
          <div className="space-y-6" data-testid="tab-panel-overview">
            {/* WORKFLOW STAGE & SCENARIO BAR */}
            {renderWorkflowStageHeader()}

            {/* PIXEL OFFICE - PROMINENT INTERACTIVE TOP STAGE */}
            <MiniOffice
              agents={effectiveAgents}
              agentStates={effectiveAgentStates}
              ownerConfig={ownerConfig}
              theme={theme}
              connected={connected}
              demoMode={demoMode || isSimulatorActive}
              selectedAgentId={inspectAgentId}
              onSelectAgent={(id) => setInspectAgentId(id)}
              onOpenChat={(id) => setChatAgent(id)}
            />

            {/* SYSTEM STATS */}
            <SystemStats stats={effectiveSystemStats ?? activeSystemStats} />

            {/* SESSIONS GRID, CONTEXT RADAR, RUNTIME SOURCES & ACTIVITY FEED */}
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
              <div className="xl:col-span-2 space-y-6">
                <AgentGrid
                  agents={effectiveAgents}
                  agentStates={effectiveAgentStates}
                  onChatClick={(id) => setChatAgent(id)}
                  onRestart={(id) => void handleRestartSession(id)}
                  onUpdateAgent={handleUpdateAgent}
                  onInspectAgent={(id) => setInspectAgentId(id)}
                />
                <ContextWindowRadar
                  agents={effectiveAgents}
                  agentStates={effectiveAgentStates}
                  onCompactAgent={(id) =>
                    handleSendChat(
                      id,
                      "/compact Summarize completed findings and prune verbose tool outputs.",
                    )
                  }
                  onSelectAgent={(id) => setInspectAgentId(id)}
                />
              </div>

              <div className="space-y-6">
                <RuntimeSourcesPanel pollIntervalMs={15000} />
                <ActivityFeed events={isClientMounted ? activeEvents : []} />
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-primary)]" data-theme={theme}>
      <Navbar
        connected={connected}
        demoMode={demoMode || isSimulatorActive}
        autoSimulating={isSimulatorActive}
        swarmHealthScore={guardrailEvaluation.swarmHealthScore}
        activeSubagentsCount={effectiveAgents.filter((agent) => agent.isSubagent).length}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
        onSettingsClick={() => setShowSettings(true)}
      />

      <main className="mx-auto max-w-7xl px-4 pb-8 pt-20 space-y-4">
        {/* COMMAND CENTER TOP CONTROL STRIP */}
        <div
          data-testid="command-center-topbar"
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-3.5 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-pixel text-xs text-[var(--text-primary)]">
              🛰️ Multi-Agent Command Center
            </span>
            <button
              type="button"
              data-testid="simulator-toggle-pill"
              aria-pressed={isSimulatorActive}
              onClick={handleToggleSimulator}
              className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-mono transition-colors cursor-pointer"
              style={
                isSimulatorActive
                  ? {
                      backgroundColor:
                        "color-mix(in srgb, var(--accent-primary) 18%, transparent)",
                      borderColor: "var(--accent-primary)",
                      color: "var(--accent-primary)",
                    }
                  : {
                      backgroundColor: "var(--bg-secondary)",
                      borderColor: "var(--border)",
                      color: "var(--text-secondary)",
                    }
              }
            >
              <span>🐝</span>
              <span>
                Interactive Swarm Simulator: {isSimulatorActive ? "ON" : "OFF"}
              </span>
            </button>
            {hasLiveGatewaySessions && !isSimulatorActive && (
              <span className="rounded-full border border-[var(--accent-success)] px-2.5 py-0.5 text-[11px] font-mono text-[var(--accent-success)]">
                ● Live Gateway ({agents.length} sessions)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="open-command-palette-btn"
              onClick={() => setShowCommandPalette(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-mono text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] cursor-pointer"
            >
              <span>🔍 Command Palette</span>
              <kbd className="rounded border border-[var(--border)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                Ctrl+K
              </kbd>
            </button>

            <button
              type="button"
              data-testid="open-shortcuts-btn"
              aria-label="Open keyboard shortcuts help"
              onClick={() => setShowShortcuts(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span>⌨️</span>
              <span>?</span>
            </button>
          </div>
        </div>

        {/* ALWAYS-ON TOP TELEMETRY & TIME-TRAVEL RIBBON */}
        <div className="space-y-3" data-testid="telemetry-time-travel-ribbon">
          <RateLimitHealthStrip
            evaluation={guardrailEvaluation}
            agents={effectiveAgents}
            agentStates={effectiveAgentStates}
            events={activeEvents}
            policy={guardrailPolicy}
            dismissedAlertIds={dismissedAlertIds}
            onOpenAlerts={() => setActiveTab("guardrails")}
          />

          <FlightRecorderBar
            frames={recorderFrames}
            selectedFrameIndex={selectedFrameIndex}
            onScrub={scrubTo}
            onReturnToLive={returnToLive}
            onStepBackward={stepBackward}
            onStepForward={stepForward}
            onOpenExport={() => setShowExporter(true)}
          />
        </div>

        {/* COMMAND CENTER TAB NAVIGATION */}
        <div
          role="tablist"
          aria-label="Command Center Navigation"
          className="flex gap-2 overflow-x-auto pb-1"
        >
          {TAB_ITEMS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-testid={`tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg font-mono text-xs sm:text-sm whitespace-nowrap transition-all cursor-pointer flex items-center gap-1.5 ${
                  isActive
                    ? "bg-[var(--accent-primary)] text-slate-950 font-semibold"
                    : "bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-white/10 hover:text-[var(--text-primary)]"
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === "guardrails" && activeAlertCount > 0 && (
                  <span
                    className="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                    style={{
                      backgroundColor: isActive
                        ? "rgba(0,0,0,0.22)"
                        : "color-mix(in srgb, var(--accent-warning) 22%, transparent)",
                      color: isActive ? "inherit" : "var(--accent-warning)",
                    }}
                  >
                    {activeAlertCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ACTIVE TAB CONTENT */}
        {renderTab()}

        {/* TEAM GLOBAL BROADCAST CHAT */}
        <div ref={globalChatSectionRef} className="pt-2">
          <GlobalChatPanel
            messages={mergedGlobalChatMessages}
            connected={connected}
            demoMode={demoMode || isSimulatorActive}
            totalAgents={effectiveAgents.length}
            onSend={(msg) => handleSendGlobalChat(msg, ownerConfig)}
          />
        </div>
      </main>

      {/* GLOBAL OVERLAYS */}
      {openAgent && (
        <ChatWindow
          agentId={openAgent.id}
          agentName={openAgent.name}
          agentEmoji={openAgent.emoji}
          agentColor={openAgent.color}
          messages={openAgentMessages}
          onSend={handleSendChat}
          onClose={() => setChatAgent(null)}
        />
      )}

      {showSettings && (
        <SettingsPanel
          config={config}
          connected={connected}
          sessionCount={effectiveAgents.length}
          onUpdate={setConfig}
          onReset={() => {
            clearConfig();
            setConfig(loadConfig());
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      <CommandPalette
        isOpen={showCommandPalette}
        onOpen={() => setShowCommandPalette(true)}
        onClose={() => setShowCommandPalette(false)}
        agents={effectiveAgents}
        agentStates={effectiveAgentStates}
        views={COMMAND_CENTER_VIEWS}
        scenarios={COMMAND_CENTER_SCENARIOS}
        currentTheme={theme}
        demoMode={isSimulatorActive || demoMode}
        onSelectAgent={(agentId) => setInspectAgentId(agentId)}
        onSelectView={handleSelectPaletteView}
        onSelectScenario={handleSelectPaletteScenario}
        onBroadcastDirective={handleBroadcastDirectiveFromPalette}
        onRestartStuckAgents={handleRestartStuckAgents}
        onSwitchTheme={(nextTheme) =>
          setConfig((prev) => ({ ...prev, theme: nextTheme }))
        }
        onToggleDemoMode={handleToggleSimulator}
        onExportReport={() => setShowExporter(true)}
        onAction={handlePaletteAction}
      />

      <ShortcutHelp
        isOpen={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        onOpenCommandPalette={() => setShowCommandPalette(true)}
      />

      <AgentSubtreeDrawer
        agentId={inspectAgentId}
        isOpen={Boolean(inspectAgentId)}
        allAgents={effectiveAgents}
        agentStates={effectiveAgentStates}
        onClose={() => setInspectAgentId(null)}
        onSelectAgent={(id) => setInspectAgentId(id)}
        onOpenChat={(id) => {
          setInspectAgentId(null);
          setChatAgent(id);
        }}
        onSendNudge={(id, directive) => handleSendChat(id, directive)}
        onRestartSession={handleRestartSession}
      />

      <RunSummaryExporter
        isOpen={showExporter}
        mode="modal"
        frames={recorderFrames}
        agents={effectiveAgents}
        agentStates={effectiveAgentStates}
        title={
          isSimulatorActive
            ? `${scenarioState.preset.name} — Run Postmortem`
            : "Multi-Agent Workflow Run Report"
        }
        onClose={() => setShowExporter(false)}
      />
    </div>
  );
}
