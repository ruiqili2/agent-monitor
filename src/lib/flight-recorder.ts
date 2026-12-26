// ============================================================================
// Flight Recorder & DVR Time-Travel Engine
// Bounded ring-buffer snapshots, idle-frame deduplication, milestone bookmarks,
// historical state reconstruction, and Markdown/JSON workflow run reports.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActivityEvent,
  AgentAvatar,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
  ChatMessage,
  SystemStats,
  TokenUsage,
} from './types';
import {
  BEHAVIOR_INFO,
  behaviorToOfficeState,
  formatTokens,
  isActiveBehavior,
  summarizeExecution,
} from './state-mapper';

// ---------------------------------------------------------------------------
// Constants & Types
// ---------------------------------------------------------------------------

export const DEFAULT_MAX_FRAMES = 180;
export const DEFAULT_CAPTURE_INTERVAL_MS = 2000;

export type MilestoneKind =
  | 'subagent_spawn'
  | 'task_complete'
  | 'error_spike'
  | 'broadcast';

export interface MilestoneBookmark {
  id: string;
  kind: MilestoneKind;
  timestamp: number;
  label: string;
  agentId?: string;
  agentName?: string;
  detail?: string;
}

export interface CompactAgentSnapshot {
  id: string;
  name: string;
  emoji: string;
  color: string;
  avatar: AgentAvatar;
  model?: string;
  modelProvider?: string;
  channel?: string;
  sessionKey?: string;
  isSubagent?: boolean;
  parentId?: string | null;
  rootId?: string | null;
  depth?: number;
  subagentIds?: string[];
  behavior: AgentBehavior;
  toolName?: string | null;
  toolPhase?: string | null;
  statusSummary?: string;
  currentTaskTitle?: string | null;
  currentTaskStartedAt?: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokenDelta: number;
  totalTasks: number;
  completedTasksCount: number;
  failedTasksCount: number;
  lastActivity: number;
  uptime: number;
}

export interface SwarmKeyframe {
  frameId: number;
  timestamp: number;
  agents: CompactAgentSnapshot[];
  activeAgentsCount: number;
  activeSubagentCount: number;
  totalTokens: number;
  tokenDelta: number;
  milestones: MilestoneBookmark[];
  trigger: 'periodic' | 'event' | 'manual';
}

export interface CaptureSnapshotInput {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  activityEvents?: ActivityEvent[];
  chatMessages?: ChatMessage[];
  systemStats?: Partial<SystemStats>;
  explicitMilestones?: Array<
    Omit<MilestoneBookmark, 'id' | 'timestamp'> & { id?: string; timestamp?: number }
  >;
  timestamp?: number;
  trigger?: 'periodic' | 'event' | 'manual';
}

export interface FlightRecorderOptions {
  maxFrames?: number;
  dedupeIdleFrames?: boolean;
}

export interface FlightRecorderStats {
  frameCount: number;
  maxFrames: number;
  evictedFramesCount: number;
  deduplicatedIdleCount: number;
  milestoneCount: number;
}

export interface ReconstructOptions {
  liveAgents?: AgentConfig[];
  liveAgentStates?: Record<string, AgentDashboardState>;
  referenceTimestamp?: number;
}

export interface ReconstructedSwarmState {
  frameIndex: number;
  frame: SwarmKeyframe;
  totalFrames: number;
  offsetMs: number;
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  systemStats: SystemStats;
}

// ---------------------------------------------------------------------------
// Workflow Run Report Types
// ---------------------------------------------------------------------------

export interface AgentHierarchyNode {
  id: string;
  name: string;
  emoji: string;
  isSubagent: boolean;
  parentId: string | null;
  depth: number;
  model?: string;
  totalTokens: number;
  tokenDelta: number;
  completedTasks: number;
  failedTasks: number;
  peakBehavior: AgentBehavior;
  children: AgentHierarchyNode[];
}

export interface AgentReportSummary {
  agentId: string;
  name: string;
  emoji: string;
  role: 'coordinator' | 'subagent' | 'agent';
  parentId: string | null;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokenDelta: number;
  sharePercent: number;
  completedTasks: number;
  failedTasks: number;
  dominantBehavior: AgentBehavior;
  errorFrames: number;
}

export interface BottleneckSummary {
  totalErrorEvents: number;
  overloadFrames: number;
  agentsWithErrors: Array<{
    agentId: string;
    name: string;
    emoji: string;
    errorFrames: number;
    failedTasks: number;
    incidents: string[];
  }>;
  topTokenConsumer: {
    agentId: string;
    name: string;
    totalTokens: number;
    tokenDelta: number;
    sharePercent: number;
  } | null;
  findings: string[];
}

export interface WorkflowRunReportData {
  title: string;
  generatedAt: string;
  generatedAtMs: number;
  timeRange: {
    startTime: number;
    endTime: number;
    durationMs: number;
    durationFormatted: string;
    frameCount: number;
  };
  concurrency: {
    totalAgentsObserved: number;
    rootCoordinatorsCount: number;
    spawnedSubagentsCount: number;
    peakActiveAgents: number;
    peakActiveSubagents: number;
    avgActiveAgents: number;
    peakTimestamp: number | null;
  };
  tasks: {
    completed: number;
    failed: number;
    total: number;
    successRate: number;
  };
  tokens: {
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    deltaDuringRun: number;
    perAgent: AgentReportSummary[];
  };
  hierarchy: AgentHierarchyNode[];
  milestones: MilestoneBookmark[];
  bottlenecks: BottleneckSummary;
}

export interface WorkflowRunReport extends WorkflowRunReportData {
  markdown: string;
  json: string;
}

export interface WorkflowRunReportInput {
  frames: SwarmKeyframe[];
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  title?: string;
  generatedAt?: number;
}

// ---------------------------------------------------------------------------
// Formatting Helpers
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

/**
 * Formats a negative/zero millisecond offset as `-MM:SS` or `-HH:MM:SS` for DVR badges.
 */
export function formatReplayOffset(offsetMs: number): string {
  const totalSeconds = Math.max(0, Math.round(Math.abs(offsetMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `-${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `-${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Formats an elapsed millisecond duration into `+MM:SS` or `+HH:MM:SS` for milestone timelines.
 */
export function formatElapsedOffset(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.round(Math.max(0, elapsedMs) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `+${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `+${pad2(minutes)}:${pad2(seconds)}`;
}

/**
 * Formats a duration in ms into a concise human-readable string (e.g. `2m 15s`, `1h 04m 10s`).
 */
export function formatRunDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  if (totalSeconds === 0) return '0s';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${pad2(minutes)}m ${pad2(seconds)}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${pad2(seconds)}s`;
  }
  return `${seconds}s`;
}

// ---------------------------------------------------------------------------
// Internal Helpers
// ---------------------------------------------------------------------------

const ERROR_BEHAVIORS: ReadonlySet<AgentBehavior> = new Set<AgentBehavior>([
  'panicking',
  'dead',
  'overloaded',
]);

function isSubagentConfig(agent: Pick<AgentConfig, 'isSubagent' | 'parentId' | 'depth'>): boolean {
  return Boolean(agent.isSubagent || agent.parentId || (agent.depth ?? 0) > 0);
}

function isIdleSnapshotAgent(snap: CompactAgentSnapshot): boolean {
  const info = BEHAVIOR_INFO[snap.behavior];
  if (!info || info.category !== 'life') {
    return false;
  }
  if (snap.toolName || snap.currentTaskTitle) {
    return false;
  }
  return true;
}

function areAgentSnapshotsUnchanged(
  prevAgents: CompactAgentSnapshot[],
  nextAgents: CompactAgentSnapshot[],
): boolean {
  if (prevAgents.length !== nextAgents.length) return false;
  for (let i = 0; i < prevAgents.length; i++) {
    const a = prevAgents[i];
    const b = nextAgents[i];
    if (
      a.id !== b.id ||
      a.behavior !== b.behavior ||
      (a.toolName ?? null) !== (b.toolName ?? null) ||
      (a.currentTaskTitle ?? null) !== (b.currentTaskTitle ?? null) ||
      a.totalTokens !== b.totalTokens ||
      a.completedTasksCount !== b.completedTasksCount ||
      a.failedTasksCount !== b.failedTasksCount ||
      (a.parentId ?? null) !== (b.parentId ?? null) ||
      Boolean(a.isSubagent) !== Boolean(b.isSubagent) ||
      (a.subagentIds?.length ?? 0) !== (b.subagentIds?.length ?? 0)
    ) {
      return false;
    }
  }
  return true;
}

function countTasksByStatus(
  tasks: AgentTask[] | undefined,
  status: AgentTask['status'],
): number {
  if (!tasks || tasks.length === 0) return 0;
  let count = 0;
  for (const t of tasks) {
    if (t.status === status) count++;
  }
  return count;
}

// ---------------------------------------------------------------------------
// FlightRecorder Class
// ---------------------------------------------------------------------------

export class FlightRecorder {
  private readonly maxFrames: number;
  private readonly dedupeIdleFrames: boolean;
  private frames: SwarmKeyframe[] = [];
  private nextFrameId = 1;
  private nextMilestoneSeq = 1;
  private evictedFramesCount = 0;
  private deduplicatedIdleCount = 0;

  private seenAgentIds = new Set<string>();
  private seenSubagentIds = new Set<string>();
  private seenEventIds = new Set<string>();
  private seenMessageIds = new Set<string>();
  private lastKnownTokens = new Map<string, number>();
  private eventCompletedCounts = new Map<string, number>();
  private eventFailedCounts = new Map<string, number>();
  private lastBroadcastCount: number | null = null;
  private hasRecordedBaseline = false;

  constructor(options: FlightRecorderOptions = {}) {
    this.maxFrames = Math.max(1, Math.floor(options.maxFrames ?? DEFAULT_MAX_FRAMES));
    this.dedupeIdleFrames = options.dedupeIdleFrames ?? true;
  }

  /**
   * Captures a new keyframe snapshot into the bounded ring buffer.
   * Returns the recorded `SwarmKeyframe`, or `null` if skipped as an unchanged idle frame.
   */
  record(input: CaptureSnapshotInput): SwarmKeyframe | null {
    const timestamp = input.timestamp ?? Date.now();
    const trigger = input.trigger ?? 'periodic';
    const prevFrame = this.frames.length > 0 ? this.frames[this.frames.length - 1] : null;
    const prevAgentMap = new Map<string, CompactAgentSnapshot>();
    if (prevFrame) {
      for (const a of prevFrame.agents) {
        prevAgentMap.set(a.id, a);
      }
    }

    const milestones: MilestoneBookmark[] = [];
    const frameMilestoneKeys = new Set<string>();

    const addMilestone = (
      kind: MilestoneKind,
      label: string,
      agentId?: string,
      agentName?: string,
      detail?: string,
      customTimestamp?: number,
      customId?: string,
    ) => {
      const dedupeKey = `${kind}:${agentId ?? 'global'}:${label}`;
      if (frameMilestoneKeys.has(dedupeKey)) return;
      frameMilestoneKeys.add(dedupeKey);
      milestones.push({
        id: customId ?? `ms-${this.nextMilestoneSeq++}`,
        kind,
        timestamp: customTimestamp ?? timestamp,
        label,
        agentId,
        agentName,
        detail,
      });
    };

    // 1. Process new ActivityEvents first so event-driven task counts & milestones are captured
    if (input.activityEvents && input.activityEvents.length > 0) {
      // Iterate oldest-to-newest so milestones preserve causal order
      const chronologicalEvents = [...input.activityEvents].sort(
        (a, b) => a.timestamp - b.timestamp,
      );
      for (const ev of chronologicalEvents) {
        if (this.seenEventIds.has(ev.id)) continue;
        this.seenEventIds.add(ev.id);

        if (ev.type === 'task_complete') {
          this.eventCompletedCounts.set(
            ev.agentId,
            (this.eventCompletedCounts.get(ev.agentId) ?? 0) + 1,
          );
          addMilestone(
            'task_complete',
            `${ev.agentName}: ${ev.message}`,
            ev.agentId,
            ev.agentName,
            ev.message,
            ev.timestamp,
          );
        } else if (ev.type === 'task_fail' || ev.type === 'error') {
          if (ev.type === 'task_fail') {
            this.eventFailedCounts.set(
              ev.agentId,
              (this.eventFailedCounts.get(ev.agentId) ?? 0) + 1,
            );
          }
          addMilestone(
            'error_spike',
            `${ev.agentName}: ${ev.message}`,
            ev.agentId,
            ev.agentName,
            ev.message,
            ev.timestamp,
          );
        } else if (
          ev.type === 'message' &&
          ev.message.toLowerCase().includes('broadcast')
        ) {
          addMilestone(
            'broadcast',
            ev.message,
            ev.agentId,
            ev.agentName,
            undefined,
            ev.timestamp,
          );
        }
      }
    }

    // 2. Process broadcast ChatMessages & SystemStats broadcast counters
    if (input.chatMessages && input.chatMessages.length > 0) {
      const chronologicalMessages = [...input.chatMessages].sort(
        (a, b) => a.timestamp - b.timestamp,
      );
      for (const msg of chronologicalMessages) {
        if (this.seenMessageIds.has(msg.id)) continue;
        this.seenMessageIds.add(msg.id);
        if (msg.scope === 'broadcast' || msg.channel === 'global') {
          if (msg.scope === 'broadcast' || msg.role === 'user') {
            const preview =
              msg.content.length > 60 ? `${msg.content.slice(0, 57)}...` : msg.content;
            addMilestone(
              'broadcast',
              `Broadcast from ${msg.agentName}: "${preview}"`,
              msg.agentId,
              msg.agentName,
              msg.content,
              msg.timestamp,
            );
          }
        }
      }
    }

    if (typeof input.systemStats?.totalBroadcasts === 'number') {
      const currentBroadcasts = input.systemStats.totalBroadcasts;
      if (
        this.lastBroadcastCount !== null &&
        currentBroadcasts > this.lastBroadcastCount &&
        !milestones.some((m) => m.kind === 'broadcast')
      ) {
        const diff = currentBroadcasts - this.lastBroadcastCount;
        addMilestone(
          'broadcast',
          diff === 1 ? 'Team broadcast dispatched' : `${diff} team broadcasts dispatched`,
        );
      }
      this.lastBroadcastCount = currentBroadcasts;
    }

    // 3. Build compact agent snapshots & detect state-diff milestones
    const agentLookup = new Map(input.agents.map((a) => [a.id, a]));
    const compactAgents: CompactAgentSnapshot[] = [];
    let activeAgentsCount = 0;
    let activeSubagentCount = 0;
    let frameTotalTokens = 0;
    let frameTokenDelta = 0;
    let currentErrorAgentCount = 0;

    for (const agent of input.agents) {
      const state: AgentDashboardState | undefined = input.agentStates[agent.id];
      const behavior: AgentBehavior = state?.behavior ?? 'idle';
      const isSub = isSubagentConfig(agent);
      const isActive = isActiveBehavior(behavior);

      if (isActive) {
        activeAgentsCount++;
        if (isSub) activeSubagentCount++;
      }
      if (ERROR_BEHAVIORS.has(behavior)) {
        currentErrorAgentCount++;
      }

      const totalTokens = state?.totalTokens ?? 0;
      const inputTokens =
        state?.inputTokens ??
        (state?.tokenUsage?.length
          ? state.tokenUsage.reduce((acc, t) => acc + t.input, 0)
          : Math.round(totalTokens * 0.6));
      const outputTokens =
        state?.outputTokens ??
        (state?.tokenUsage?.length
          ? state.tokenUsage.reduce((acc, t) => acc + t.output, 0)
          : Math.max(0, totalTokens - inputTokens));

      let tokenDelta = 0;
      if (this.lastKnownTokens.has(agent.id)) {
        const prevTokens = this.lastKnownTokens.get(agent.id)!;
        tokenDelta = Math.max(0, totalTokens - prevTokens);
      } else if (this.hasRecordedBaseline) {
        // Newly spawned agent mid-run: all its tokens were consumed during this run
        tokenDelta = Math.max(0, totalTokens);
      }

      const historyCompleted = countTasksByStatus(state?.taskHistory, 'completed');
      const historyFailed = countTasksByStatus(state?.taskHistory, 'failed');
      const completedTasksCount = Math.max(
        historyCompleted,
        this.eventCompletedCounts.get(agent.id) ?? 0,
      );
      const failedTasksCount = Math.max(
        historyFailed,
        this.eventFailedCounts.get(agent.id) ?? 0,
      );

      const prevSnap = prevAgentMap.get(agent.id);

      // Detect subagent_spawn
      if (isSub && !this.seenSubagentIds.has(agent.id)) {
        this.seenSubagentIds.add(agent.id);
        if (this.hasRecordedBaseline || trigger === 'event') {
          const parentName = agent.parentId
            ? agentLookup.get(agent.parentId)?.name ?? agent.parentId
            : null;
          addMilestone(
            'subagent_spawn',
            parentName
              ? `${parentName} spawned subagent ${agent.name}`
              : `Spawned subagent ${agent.name}`,
            agent.id,
            agent.name,
            parentName ? `Parent: ${parentName}` : undefined,
          );
        }
      }

      // Detect task_complete via task counter increase or active -> reporting transition
      const alreadyHasAgentTaskMilestone = milestones.some(
        (m) => m.kind === 'task_complete' && m.agentId === agent.id,
      );
      if (prevSnap && !alreadyHasAgentTaskMilestone) {
        if (completedTasksCount > prevSnap.completedTasksCount) {
          const completedList = (state?.taskHistory ?? []).filter(
            (t) => t.status === 'completed',
          );
          const latestCompleted =
            completedList.length > 0
              ? [...completedList].sort(
                  (a, b) => (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt),
                )[0]
              : undefined;
          const label = latestCompleted
            ? `${agent.name} completed "${latestCompleted.title}"`
            : `${agent.name} completed task (#${completedTasksCount})`;
          addMilestone('task_complete', label, agent.id, agent.name, latestCompleted?.title);
        } else if (
          prevSnap.behavior !== 'reporting' &&
          behavior === 'reporting' &&
          prevSnap.currentTaskTitle
        ) {
          addMilestone(
            'task_complete',
            `${agent.name} finished "${prevSnap.currentTaskTitle}"`,
            agent.id,
            agent.name,
            prevSnap.currentTaskTitle,
          );
        }
      }

      // Detect error_spike via anomaly behavior entry or failed task increase
      const alreadyHasAgentErrorMilestone = milestones.some(
        (m) => m.kind === 'error_spike' && m.agentId === agent.id,
      );
      if (!alreadyHasAgentErrorMilestone) {
        if (ERROR_BEHAVIORS.has(behavior) && prevSnap?.behavior !== behavior) {
          const behaviorLabel = BEHAVIOR_INFO[behavior]?.label ?? behavior;
          addMilestone(
            'error_spike',
            `${agent.name} entered ${behaviorLabel} state`,
            agent.id,
            agent.name,
            state?.statusSummary ?? behaviorLabel,
          );
        } else if (prevSnap && failedTasksCount > prevSnap.failedTasksCount) {
          const failedList = (state?.taskHistory ?? []).filter(
            (t) => t.status === 'failed',
          );
          const latestFailed =
            failedList.length > 0
              ? [...failedList].sort(
                  (a, b) => (b.completedAt ?? b.startedAt) - (a.completedAt ?? a.startedAt),
                )[0]
              : undefined;
          addMilestone(
            'error_spike',
            latestFailed
              ? `${agent.name} failed "${latestFailed.title}"`
              : `${agent.name} recorded a failed task`,
            agent.id,
            agent.name,
            latestFailed?.title,
          );
        }
      }

      frameTotalTokens += totalTokens;
      frameTokenDelta += tokenDelta;

      compactAgents.push({
        id: agent.id,
        name: agent.name,
        emoji: agent.emoji,
        color: agent.color,
        avatar: agent.avatar,
        model: agent.model,
        modelProvider: agent.modelProvider,
        channel: agent.channel,
        sessionKey: agent.sessionKey,
        isSubagent: isSub,
        parentId: agent.parentId ?? null,
        rootId: agent.rootId ?? null,
        depth: agent.depth ?? (isSub ? 1 : 0),
        subagentIds: agent.subagentIds ? [...agent.subagentIds] : undefined,
        behavior,
        toolName: state?.toolName ?? null,
        toolPhase: state?.toolPhase ?? null,
        statusSummary: state?.statusSummary,
        currentTaskTitle: state?.currentTask?.title ?? null,
        currentTaskStartedAt: state?.currentTask?.startedAt,
        inputTokens,
        outputTokens,
        totalTokens,
        tokenDelta,
        totalTasks: Math.max(
          state?.totalTasks ?? 0,
          completedTasksCount + failedTasksCount + (state?.currentTask ? 1 : 0),
        ),
        completedTasksCount,
        failedTasksCount,
        lastActivity: state?.lastActivity ?? timestamp,
        uptime: state?.uptime ?? 0,
      });
    }

    // Multi-agent simultaneous error spike check
    const prevErrorCount = prevFrame
      ? prevFrame.agents.filter((a) => ERROR_BEHAVIORS.has(a.behavior)).length
      : 0;
    if (
      currentErrorAgentCount >= 2 &&
      prevErrorCount < 2 &&
      !milestones.some((m) => m.kind === 'error_spike')
    ) {
      addMilestone(
        'error_spike',
        `Swarm error spike (${currentErrorAgentCount} agents in anomaly state)`,
      );
    }

    // 4. Explicit caller-provided milestones
    if (input.explicitMilestones) {
      for (const m of input.explicitMilestones) {
        addMilestone(
          m.kind,
          m.label,
          m.agentId,
          m.agentName,
          m.detail,
          m.timestamp,
          m.id,
        );
      }
    }

    // 5. Deduplicate unchanged idle frames (after baseline exists)
    if (
      this.dedupeIdleFrames &&
      prevFrame !== null &&
      trigger !== 'manual' &&
      milestones.length === 0 &&
      frameTokenDelta === 0 &&
      compactAgents.every(isIdleSnapshotAgent) &&
      prevFrame.agents.every(isIdleSnapshotAgent) &&
      areAgentSnapshotsUnchanged(prevFrame.agents, compactAgents)
    ) {
      this.deduplicatedIdleCount++;
      return null;
    }

    // Commit token watermarks & seen agent IDs once frame is accepted
    for (const snap of compactAgents) {
      this.seenAgentIds.add(snap.id);
      this.lastKnownTokens.set(snap.id, snap.totalTokens);
    }
    this.hasRecordedBaseline = true;

    const effectiveTrigger: SwarmKeyframe['trigger'] =
      trigger === 'manual'
        ? 'manual'
        : milestones.length > 0
          ? 'event'
          : trigger;

    const keyframe: SwarmKeyframe = {
      frameId: this.nextFrameId++,
      timestamp,
      agents: compactAgents,
      activeAgentsCount,
      activeSubagentCount,
      totalTokens: frameTotalTokens,
      tokenDelta: frameTokenDelta,
      milestones,
      trigger: effectiveTrigger,
    };

    if (this.frames.length >= this.maxFrames) {
      this.frames.shift();
      this.evictedFramesCount++;
    }
    this.frames.push(keyframe);

    return keyframe;
  }

  /** Returns all buffered keyframes in chronological order (oldest to newest). */
  getFrames(): SwarmKeyframe[] {
    return [...this.frames];
  }

  /** Returns the newest keyframe, or `null` if empty. */
  getLatestFrame(): SwarmKeyframe | null {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1] : null;
  }

  /** Returns all milestones currently retained in the ring buffer. */
  getMilestones(): MilestoneBookmark[] {
    const list: MilestoneBookmark[] = [];
    for (const frame of this.frames) {
      list.push(...frame.milestones);
    }
    return list;
  }

  /** Returns buffer capacity, eviction, and idle-deduplication counters. */
  getStats(): FlightRecorderStats {
    return {
      frameCount: this.frames.length,
      maxFrames: this.maxFrames,
      evictedFramesCount: this.evictedFramesCount,
      deduplicatedIdleCount: this.deduplicatedIdleCount,
      milestoneCount: this.frames.reduce((sum, f) => sum + f.milestones.length, 0),
    };
  }

  /** Reconstructs full dashboard `agents`, `agentStates`, and `systemStats` at `frameIndex`. */
  reconstructAt(
    frameIndex: number,
    options?: ReconstructOptions,
  ): ReconstructedSwarmState | null {
    return reconstructSwarmState(this.frames, frameIndex, options);
  }

  /** Generates a Markdown & JSON workflow run report from buffered frames. */
  generateReport(
    options?: Omit<WorkflowRunReportInput, 'frames'>,
  ): WorkflowRunReport {
    return generateWorkflowRunReport({
      frames: this.frames,
      ...options,
    });
  }

  /** Clears all recorded frames and resets watermarks. */
  clear(): void {
    this.frames = [];
    this.nextFrameId = 1;
    this.nextMilestoneSeq = 1;
    this.evictedFramesCount = 0;
    this.deduplicatedIdleCount = 0;
    this.seenAgentIds.clear();
    this.seenSubagentIds.clear();
    this.seenEventIds.clear();
    this.seenMessageIds.clear();
    this.lastKnownTokens.clear();
    this.eventCompletedCounts.clear();
    this.eventFailedCounts.clear();
    this.lastBroadcastCount = null;
    this.hasRecordedBaseline = false;
  }
}

// ---------------------------------------------------------------------------
// Time-Travel State Reconstruction
// ---------------------------------------------------------------------------

/**
 * Reconstructs `agents`, `agentStates`, and `systemStats` at historical frame `frameIndex`
 * so the entire dashboard (Pixel Office, Subagent Tree, Agent Cards) can preview past states.
 */
export function reconstructSwarmState(
  frames: readonly SwarmKeyframe[],
  frameIndex: number,
  options: ReconstructOptions = {},
): ReconstructedSwarmState | null {
  if (frames.length === 0) return null;

  const clampedIndex = Math.max(0, Math.min(frames.length - 1, Math.floor(frameIndex)));
  const frame = frames[clampedIndex];
  const latestTimestamp =
    options.referenceTimestamp ?? frames[frames.length - 1].timestamp;
  const offsetMs = Math.min(0, frame.timestamp - latestTimestamp);

  const liveAgentLookup = new Map<string, AgentConfig>(
    (options.liveAgents ?? []).map((a) => [a.id, a]),
  );

  const reconstructedAgents: AgentConfig[] = [];
  const reconstructedStates: Record<string, AgentDashboardState> = {};

  let mainAgents = 0;
  let subAgents = 0;
  let completedTasks = 0;
  let failedTasks = 0;
  let totalTasks = 0;
  let maxUptime = 0;

  // Count broadcasts up to clampedIndex
  let broadcastsUpToFrame = 0;
  for (let i = 0; i <= clampedIndex; i++) {
    for (const m of frames[i].milestones) {
      if (m.kind === 'broadcast') broadcastsUpToFrame++;
    }
  }

  for (const snap of frame.agents) {
    const liveBase = liveAgentLookup.get(snap.id);
    const isSub = Boolean(snap.isSubagent);
    if (isSub) subAgents++;
    else mainAgents++;

    reconstructedAgents.push({
      ...(liveBase ?? {}),
      id: snap.id,
      name: snap.name,
      emoji: snap.emoji,
      color: snap.color,
      avatar: snap.avatar,
      model: snap.model ?? liveBase?.model,
      modelProvider: snap.modelProvider ?? liveBase?.modelProvider,
      channel: snap.channel ?? liveBase?.channel,
      sessionKey: snap.sessionKey ?? liveBase?.sessionKey,
      isSubagent: isSub,
      parentId: snap.parentId ?? null,
      rootId: snap.rootId ?? null,
      depth: snap.depth ?? (isSub ? 1 : 0),
      subagentIds: snap.subagentIds ? [...snap.subagentIds] : [],
    });

    // Build historical token timeline up to clampedIndex for this agent
    const tokenTimeline: TokenUsage[] = [];
    for (let i = 0; i <= clampedIndex; i++) {
      const histAgent = frames[i].agents.find((a) => a.id === snap.id);
      if (histAgent) {
        tokenTimeline.push({
          timestamp: frames[i].timestamp,
          input: histAgent.inputTokens,
          output: histAgent.outputTokens,
          total: histAgent.totalTokens,
        });
      }
    }

    // Reconstruct taskHistory up to frame.timestamp
    const liveHistory = options.liveAgentStates?.[snap.id]?.taskHistory ?? [];
    const filteredHistory = liveHistory.filter(
      (t) => (t.completedAt ?? t.startedAt) <= frame.timestamp,
    );
    const synthesizedHistory: AgentTask[] =
      filteredHistory.length > 0
        ? filteredHistory
        : [
            ...Array.from({ length: snap.completedTasksCount }, (_, idx) => ({
              id: `replay-done-${snap.id}-${idx + 1}`,
              title: `Completed task #${idx + 1}`,
              status: 'completed' as const,
              startedAt: Math.max(0, frame.timestamp - (idx + 1) * 10000),
              completedAt: frame.timestamp - idx * 5000,
            })),
            ...Array.from({ length: snap.failedTasksCount }, (_, idx) => ({
              id: `replay-fail-${snap.id}-${idx + 1}`,
              title: `Failed task #${idx + 1}`,
              status: 'failed' as const,
              startedAt: Math.max(0, frame.timestamp - (idx + 1) * 10000),
              completedAt: frame.timestamp - idx * 5000,
            })),
          ];

    const statusSummary =
      snap.statusSummary ??
      summarizeExecution({
        behavior: snap.behavior,
        isSubagent: isSub,
        agentEventData: snap.toolName
          ? { name: snap.toolName, phase: snap.toolPhase ?? undefined }
          : null,
      });

    const currentTask: AgentTask | null = snap.currentTaskTitle
      ? {
          id: `replay-active-${snap.id}-${frame.frameId}`,
          title: snap.currentTaskTitle,
          status: 'active',
          startedAt: snap.currentTaskStartedAt ?? frame.timestamp,
        }
      : null;

    const timeLabel = new Date(frame.timestamp).toISOString().slice(11, 19);
    const replayLog = [
      `[${timeLabel}] Replay frame #${frame.frameId} (${formatReplayOffset(offsetMs)})`,
      `[${timeLabel}] Status: ${statusSummary}`,
      snap.toolName
        ? `[${timeLabel}] Tool: ${snap.toolName}${snap.toolPhase ? ` (${snap.toolPhase})` : ''}`
        : '',
      `[${timeLabel}] Tokens: ${snap.totalTokens.toLocaleString()} (${snap.tokenDelta >= 0 ? `+${snap.tokenDelta}` : snap.tokenDelta} delta)`,
    ].filter(Boolean);

    reconstructedStates[snap.id] = {
      behavior: snap.behavior,
      officeState: behaviorToOfficeState(snap.behavior),
      currentTask,
      taskHistory: synthesizedHistory,
      tokenUsage: tokenTimeline,
      inputTokens: snap.inputTokens,
      outputTokens: snap.outputTokens,
      totalTokens: snap.totalTokens,
      usageKnown: true,
      totalTasks: snap.totalTasks,
      lastActivity: snap.lastActivity,
      sessionLog: replayLog,
      toolName: snap.toolName ?? null,
      toolPhase: snap.toolPhase ?? null,
      statusSummary,
      uptime: snap.uptime,
    };

    completedTasks += snap.completedTasksCount;
    failedTasks += snap.failedTasksCount;
    totalTasks += snap.totalTasks;
    if (snap.uptime > maxUptime) maxUptime = snap.uptime;
  }

  const systemStats: SystemStats = {
    totalAgents: frame.agents.length,
    mainAgents,
    subAgents,
    activeAgents: frame.activeAgentsCount,
    totalTokens: frame.totalTokens,
    totalTasks,
    completedTasks,
    failedTasks,
    totalBroadcasts: broadcastsUpToFrame,
    activeThreads: frame.activeAgentsCount,
    uptime: maxUptime,
    connected: true,
  };

  return {
    frameIndex: clampedIndex,
    frame,
    totalFrames: frames.length,
    offsetMs,
    agents: reconstructedAgents,
    agentStates: reconstructedStates,
    systemStats,
  };
}

// ---------------------------------------------------------------------------
// Workflow Run Report Generator (Markdown & JSON)
// ---------------------------------------------------------------------------

interface AggregatedAgentRecord {
  id: string;
  name: string;
  emoji: string;
  isSubagent: boolean;
  parentId: string | null;
  depth: number;
  model?: string;
  childIds: Set<string>;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  tokenDelta: number;
  completedTasks: number;
  failedTasks: number;
  behaviorCounts: Map<AgentBehavior, number>;
  errorFrames: number;
  incidents: Set<string>;
}

function renderHierarchyMarkdown(
  nodes: AgentHierarchyNode[],
  indent = 0,
): string[] {
  const lines: string[] = [];
  const prefix = '  '.repeat(indent);
  for (const node of nodes) {
    const roleTag = node.isSubagent
      ? 'Subagent'
      : node.children.length > 0
        ? 'Coordinator'
        : 'Primary Agent';
    const modelPart = node.model ? ` · \`${node.model}\`` : '';
    const branch = indent > 0 ? '└─ ' : '';
    lines.push(
      `${prefix}- ${branch}${node.emoji} **${node.name}** *(${roleTag}${modelPart})* — **${formatTokens(node.totalTokens)}** tokens (+${formatTokens(node.tokenDelta)} run delta), **${node.completedTasks}** completed, **${node.failedTasks}** failed`,
    );
    if (node.children.length > 0) {
      lines.push(...renderHierarchyMarkdown(node.children, indent + 1));
    }
  }
  return lines;
}

/**
 * Generates a structured Markdown & JSON Workflow Run Report from recorded keyframes
 * (and optional live fallback state if no frames have been captured yet).
 */
export function generateWorkflowRunReport(
  input: WorkflowRunReportInput | SwarmKeyframe[],
): WorkflowRunReport {
  const normalized: WorkflowRunReportInput = Array.isArray(input)
    ? { frames: input }
    : input;

  const generatedAtMs = normalized.generatedAt ?? Date.now();
  const generatedAt = new Date(generatedAtMs).toISOString();
  const title = normalized.title?.trim() || 'Multi-Agent Workflow Run Report';

  // Synthesize a single snapshot frame if frames is empty but live agents were provided
  let frames = normalized.frames;
  if (frames.length === 0 && normalized.agents && normalized.agents.length > 0) {
    const tempRecorder = new FlightRecorder({ maxFrames: 1, dedupeIdleFrames: false });
    tempRecorder.record({
      agents: normalized.agents,
      agentStates: normalized.agentStates ?? {},
      timestamp: generatedAtMs,
      trigger: 'manual',
    });
    frames = tempRecorder.getFrames();
  }

  const startTime = frames.length > 0 ? frames[0].timestamp : generatedAtMs;
  const endTime = frames.length > 0 ? frames[frames.length - 1].timestamp : generatedAtMs;
  const durationMs = Math.max(0, endTime - startTime);
  const durationFormatted = formatRunDuration(durationMs);

  const agentRecords = new Map<string, AggregatedAgentRecord>();
  const allMilestones: MilestoneBookmark[] = [];

  let peakActiveAgents = 0;
  let peakActiveSubagents = 0;
  let sumActiveAgents = 0;
  let peakTimestamp: number | null = null;
  let overloadFrames = 0;

  for (const frame of frames) {
    sumActiveAgents += frame.activeAgentsCount;
    if (frame.activeAgentsCount > peakActiveAgents) {
      peakActiveAgents = frame.activeAgentsCount;
      peakTimestamp = frame.timestamp;
    }
    if (frame.activeSubagentCount > peakActiveSubagents) {
      peakActiveSubagents = frame.activeSubagentCount;
    }
    if (frame.agents.some((a) => a.behavior === 'overloaded')) {
      overloadFrames++;
    }

    for (const m of frame.milestones) {
      allMilestones.push(m);
      if (m.kind === 'error_spike' && m.agentId) {
        const existing = agentRecords.get(m.agentId);
        if (existing) {
          existing.incidents.add(m.label);
        }
      }
    }

    for (const snap of frame.agents) {
      let rec = agentRecords.get(snap.id);
      if (!rec) {
        rec = {
          id: snap.id,
          name: snap.name,
          emoji: snap.emoji,
          isSubagent: Boolean(snap.isSubagent),
          parentId: snap.parentId ?? null,
          depth: snap.depth ?? (snap.isSubagent ? 1 : 0),
          model: snap.model,
          childIds: new Set<string>(snap.subagentIds ?? []),
          inputTokens: snap.inputTokens,
          outputTokens: snap.outputTokens,
          totalTokens: snap.totalTokens,
          tokenDelta: 0,
          completedTasks: snap.completedTasksCount,
          failedTasks: snap.failedTasksCount,
          behaviorCounts: new Map<AgentBehavior, number>(),
          errorFrames: 0,
          incidents: new Set<string>(),
        };
        agentRecords.set(snap.id, rec);
      }

      rec.name = snap.name;
      rec.emoji = snap.emoji;
      rec.isSubagent = rec.isSubagent || Boolean(snap.isSubagent);
      if (snap.parentId) rec.parentId = snap.parentId;
      if (snap.model) rec.model = snap.model;
      if (snap.subagentIds) {
        for (const cid of snap.subagentIds) rec.childIds.add(cid);
      }
      rec.inputTokens = Math.max(rec.inputTokens, snap.inputTokens);
      rec.outputTokens = Math.max(rec.outputTokens, snap.outputTokens);
      rec.totalTokens = Math.max(rec.totalTokens, snap.totalTokens);
      rec.tokenDelta += snap.tokenDelta;
      rec.completedTasks = Math.max(rec.completedTasks, snap.completedTasksCount);
      rec.failedTasks = Math.max(rec.failedTasks, snap.failedTasksCount);
      rec.behaviorCounts.set(
        snap.behavior,
        (rec.behaviorCounts.get(snap.behavior) ?? 0) + 1,
      );

      if (ERROR_BEHAVIORS.has(snap.behavior)) {
        rec.errorFrames++;
        rec.incidents.add(
          snap.statusSummary ?? `${BEHAVIOR_INFO[snap.behavior].label} state`,
        );
      }
    }

    // Attach milestone error incidents for agents initialized in this frame
    for (const m of frame.milestones) {
      if (m.kind === 'error_spike' && m.agentId) {
        agentRecords.get(m.agentId)?.incidents.add(m.label);
      }
    }
  }

  // Link parent -> child relationships from child.parentId as well
  for (const rec of agentRecords.values()) {
    if (rec.parentId && agentRecords.has(rec.parentId) && rec.parentId !== rec.id) {
      agentRecords.get(rec.parentId)!.childIds.add(rec.id);
    }
  }

  const pickDominantBehavior = (counts: Map<AgentBehavior, number>): AgentBehavior => {
    let best: AgentBehavior = 'idle';
    let bestCount = -1;
    for (const [b, c] of counts.entries()) {
      if (c > bestCount) {
        best = b;
        bestCount = c;
      }
    }
    return best;
  };

  // Build hierarchy tree safely (cycle-proof)
  const visitedInTree = new Set<string>();
  const buildNode = (rec: AggregatedAgentRecord, depth: number): AgentHierarchyNode => {
    visitedInTree.add(rec.id);
    const children: AgentHierarchyNode[] = [];
    for (const childId of rec.childIds) {
      if (visitedInTree.has(childId)) continue;
      const childRec = agentRecords.get(childId);
      if (childRec) {
        children.push(buildNode(childRec, depth + 1));
      }
    }
    children.sort((a, b) => b.totalTokens - a.totalTokens);

    return {
      id: rec.id,
      name: rec.name,
      emoji: rec.emoji,
      isSubagent: rec.isSubagent,
      parentId: rec.parentId,
      depth,
      model: rec.model,
      totalTokens: rec.totalTokens,
      tokenDelta: rec.tokenDelta,
      completedTasks: rec.completedTasks,
      failedTasks: rec.failedTasks,
      peakBehavior: pickDominantBehavior(rec.behaviorCounts),
      children,
    };
  };

  const rootRecords = Array.from(agentRecords.values()).filter(
    (r) => !r.parentId || !agentRecords.has(r.parentId) || r.parentId === r.id,
  );
  // Sort coordinators/roots by totalTokens descending
  rootRecords.sort((a, b) => b.totalTokens - a.totalTokens);

  const hierarchy: AgentHierarchyNode[] = [];
  for (const root of rootRecords) {
    if (!visitedInTree.has(root.id)) {
      hierarchy.push(buildNode(root, 0));
    }
  }
  for (const leftover of agentRecords.values()) {
    if (!visitedInTree.has(leftover.id)) {
      hierarchy.push(buildNode(leftover, leftover.depth));
    }
  }

  // Totals
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let deltaDuringRun = 0;
  let completedTasks = 0;
  let failedTasks = 0;
  let spawnedSubagentsCount = 0;
  let rootCoordinatorsCount = 0;

  for (const rec of agentRecords.values()) {
    totalInputTokens += rec.inputTokens;
    totalOutputTokens += rec.outputTokens;
    totalTokens += rec.totalTokens;
    deltaDuringRun += rec.tokenDelta;
    completedTasks += rec.completedTasks;
    failedTasks += rec.failedTasks;
    if (rec.isSubagent) spawnedSubagentsCount++;
    else rootCoordinatorsCount++;
  }

  // Also ensure task_complete milestones count if tasks were only emitted as events without agent records
  const milestoneCompleted = allMilestones.filter((m) => m.kind === 'task_complete').length;
  completedTasks = Math.max(completedTasks, milestoneCompleted);

  const totalTasksCount = completedTasks + failedTasks;
  const successRate =
    totalTasksCount > 0
      ? Number(((completedTasks / totalTasksCount) * 100).toFixed(1))
      : 100;

  const perAgent: AgentReportSummary[] = Array.from(agentRecords.values())
    .map((rec) => {
      const sharePercent =
        totalTokens > 0
          ? Number(((rec.totalTokens / totalTokens) * 100).toFixed(1))
          : 0;
      const role: AgentReportSummary['role'] = rec.isSubagent
        ? 'subagent'
        : rec.childIds.size > 0
          ? 'coordinator'
          : 'agent';
      return {
        agentId: rec.id,
        name: rec.name,
        emoji: rec.emoji,
        role,
        parentId: rec.parentId,
        model: rec.model,
        inputTokens: rec.inputTokens,
        outputTokens: rec.outputTokens,
        totalTokens: rec.totalTokens,
        tokenDelta: rec.tokenDelta,
        sharePercent,
        completedTasks: rec.completedTasks,
        failedTasks: rec.failedTasks,
        dominantBehavior: pickDominantBehavior(rec.behaviorCounts),
        errorFrames: rec.errorFrames,
      };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens);

  // Bottlenecks & Errors analysis
  const agentsWithErrors = Array.from(agentRecords.values())
    .filter((r) => r.errorFrames > 0 || r.failedTasks > 0 || r.incidents.size > 0)
    .map((r) => ({
      agentId: r.id,
      name: r.name,
      emoji: r.emoji,
      errorFrames: r.errorFrames,
      failedTasks: r.failedTasks,
      incidents: Array.from(r.incidents),
    }))
    .sort((a, b) => b.errorFrames + b.failedTasks - (a.errorFrames + a.failedTasks));

  const totalErrorEvents =
    allMilestones.filter((m) => m.kind === 'error_spike').length ||
    agentsWithErrors.reduce((sum, a) => sum + a.failedTasks, 0);

  const topAgent = perAgent.length > 0 ? perAgent[0] : null;
  const topTokenConsumer = topAgent
    ? {
        agentId: topAgent.agentId,
        name: topAgent.name,
        totalTokens: topAgent.totalTokens,
        tokenDelta: topAgent.tokenDelta,
        sharePercent: topAgent.sharePercent,
      }
    : null;

  const findings: string[] = [];
  if (agentsWithErrors.length === 0 && overloadFrames === 0 && failedTasks === 0) {
    findings.push('Zero error spikes, crashes, or failed tasks detected across the recorded run.');
  } else {
    if (agentsWithErrors.length > 0) {
      const names = agentsWithErrors.map((a) => `${a.emoji} ${a.name}`).join(', ');
      findings.push(
        `Anomaly/failure activity observed on ${agentsWithErrors.length} agent(s): ${names}.`,
      );
    }
    if (overloadFrames > 0) {
      findings.push(
        `Context/load pressure detected in ${overloadFrames} frame(s) (overloaded state). Consider splitting tasks across additional subagents.`,
      );
    }
  }

  if (topTokenConsumer && perAgent.length > 1 && topTokenConsumer.sharePercent >= 65) {
    findings.push(
      `Token bottleneck: ${topTokenConsumer.name} accounted for ${topTokenConsumer.sharePercent}% of swarm tokens (${formatTokens(topTokenConsumer.totalTokens)}).`,
    );
  }

  const avgActiveAgents =
    frames.length > 0 ? Number((sumActiveAgents / frames.length).toFixed(2)) : 0;

  const data: WorkflowRunReportData = {
    title,
    generatedAt,
    generatedAtMs,
    timeRange: {
      startTime,
      endTime,
      durationMs,
      durationFormatted,
      frameCount: frames.length,
    },
    concurrency: {
      totalAgentsObserved: agentRecords.size,
      rootCoordinatorsCount,
      spawnedSubagentsCount,
      peakActiveAgents,
      peakActiveSubagents,
      avgActiveAgents,
      peakTimestamp,
    },
    tasks: {
      completed: completedTasks,
      failed: failedTasks,
      total: totalTasksCount,
      successRate,
    },
    tokens: {
      totalInputTokens,
      totalOutputTokens,
      totalTokens,
      deltaDuringRun,
      perAgent,
    },
    hierarchy,
    milestones: allMilestones,
    bottlenecks: {
      totalErrorEvents,
      overloadFrames,
      agentsWithErrors,
      topTokenConsumer,
      findings,
    },
  };

  // Build GitHub-ready Markdown
  const mdLines: string[] = [
    `# ${title}`,
    '',
    `> Generated at \`${generatedAt}\` · **${frames.length}** keyframes recorded · Duration **${durationFormatted}**`,
    '',
    '## Executive Summary',
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| **Total Duration** | ${durationFormatted} |`,
    `| **Swarm Topology** | ${rootCoordinatorsCount} root agent(s), ${spawnedSubagentsCount} spawned subagent(s) (${agentRecords.size} total) |`,
    `| **Peak Concurrency** | ${peakActiveAgents} active agent(s) (${peakActiveSubagents} active subagent(s), avg ${avgActiveAgents}) |`,
    `| **Tasks (Completed / Failed)** | ${completedTasks} completed / ${failedTasks} failed (${successRate}% success) |`,
    `| **Token Consumption** | ${totalTokens.toLocaleString()} total (+${deltaDuringRun.toLocaleString()} delta during run) |`,
    `| **Key Milestones** | ${allMilestones.length} bookmark(s) |`,
    '',
    '## Coordinator & Subagent Hierarchy',
    '',
  ];

  if (hierarchy.length === 0) {
    mdLines.push('_No agents recorded in this window._');
  } else {
    mdLines.push(...renderHierarchyMarkdown(hierarchy));
  }

  mdLines.push(
    '',
    '## Per-Agent Token & Task Breakdown',
    '',
    '| Agent | Role | Model | Total Tokens | Run Delta | Share | Completed | Failed | Dominant State |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  );

  if (perAgent.length === 0) {
    mdLines.push('| _None_ | - | - | 0 | 0 | 0% | 0 | 0 | - |');
  } else {
    for (const a of perAgent) {
      const behaviorLabel = BEHAVIOR_INFO[a.dominantBehavior]?.label ?? a.dominantBehavior;
      mdLines.push(
        `| ${a.emoji} **${a.name}** | ${a.role} | ${a.model ? `\`${a.model}\`` : '-'} | ${a.totalTokens.toLocaleString()} | +${a.tokenDelta.toLocaleString()} | ${a.sharePercent}% | ${a.completedTasks} | ${a.failedTasks} | ${behaviorLabel} |`,
      );
    }
  }

  mdLines.push('', '## Key Milestones', '');
  if (allMilestones.length === 0) {
    mdLines.push('_No milestones recorded during this window._');
  } else {
    const kindIcon: Record<MilestoneKind, string> = {
      subagent_spawn: '🧬 `SPAWN`',
      task_complete: '✅ `DONE`',
      error_spike: '🚨 `ERROR`',
      broadcast: '📡 `BROADCAST`',
    };
    for (const m of allMilestones) {
      const rel = formatElapsedOffset(m.timestamp - startTime);
      mdLines.push(`- **\`${rel}\`** ${kindIcon[m.kind]} — ${m.label}`);
    }
  }

  mdLines.push('', '## Bottleneck & Error Summary', '');
  for (const finding of findings) {
    mdLines.push(`- ${finding}`);
  }
  if (agentsWithErrors.length > 0) {
    mdLines.push('');
    for (const errAgent of agentsWithErrors) {
      const detail =
        errAgent.incidents.length > 0
          ? errAgent.incidents.slice(0, 3).join('; ')
          : `${errAgent.failedTasks} failed task(s)`;
      mdLines.push(
        `  - ${errAgent.emoji} **${errAgent.name}**: ${errAgent.errorFrames} error frame(s), ${errAgent.failedTasks} failed task(s) — ${detail}`,
      );
    }
  }

  const markdown = mdLines.join('\n');
  const json = JSON.stringify(data, null, 2);

  return {
    ...data,
    markdown,
    json,
  };
}

// ---------------------------------------------------------------------------
// React Hook for Seamless Dashboard Integration
// ---------------------------------------------------------------------------

export interface UseFlightRecorderOptions {
  agents: AgentConfig[];
  agentStates: Record<string, AgentDashboardState>;
  activityFeed?: ActivityEvent[];
  globalChatMessages?: ChatMessage[];
  systemStats?: SystemStats;
  maxFrames?: number;
  captureIntervalMs?: number;
  enabled?: boolean;
}

export interface UseFlightRecorderReturn {
  frames: SwarmKeyframe[];
  stats: FlightRecorderStats;
  isLive: boolean;
  selectedFrameIndex: number | null;
  reconstructedState: ReconstructedSwarmState | null;
  effectiveAgents: AgentConfig[];
  effectiveAgentStates: Record<string, AgentDashboardState>;
  effectiveSystemStats: SystemStats | undefined;
  scrubTo: (frameIndex: number) => void;
  stepBackward: () => void;
  stepForward: () => void;
  returnToLive: () => void;
  generateReport: (title?: string) => WorkflowRunReport;
  clearHistory: () => void;
}

export function useFlightRecorder({
  agents,
  agentStates,
  activityFeed,
  globalChatMessages,
  systemStats,
  maxFrames = DEFAULT_MAX_FRAMES,
  captureIntervalMs = DEFAULT_CAPTURE_INTERVAL_MS,
  enabled = true,
}: UseFlightRecorderOptions): UseFlightRecorderReturn {
  const recorderRef = useRef<FlightRecorder | null>(null);
  if (!recorderRef.current) {
    recorderRef.current = new FlightRecorder({ maxFrames, dedupeIdleFrames: true });
  }

  const [frames, setFrames] = useState<SwarmKeyframe[]>([]);
  const [stats, setStats] = useState<FlightRecorderStats>({
    frameCount: 0,
    maxFrames,
    evictedFramesCount: 0,
    deduplicatedIdleCount: 0,
    milestoneCount: 0,
  });
  // Track selected historical frame by stable frameId so ring-buffer eviction keeps cursor pinned
  const [selectedFrameId, setSelectedFrameId] = useState<number | null>(null);

  const latestInputsRef = useRef({
    agents,
    agentStates,
    activityFeed,
    globalChatMessages,
    systemStats,
  });
  useEffect(() => {
    latestInputsRef.current = {
      agents,
      agentStates,
      activityFeed,
      globalChatMessages,
      systemStats,
    };
  }, [agents, agentStates, activityFeed, globalChatMessages, systemStats]);

  // Capture on significant live state changes as well as periodic ticks
  useEffect(() => {
    if (!enabled || agents.length === 0) return;
    const recorder = recorderRef.current!;

    const syncSnapshot = (trigger: 'periodic' | 'event') => {
      const cur = latestInputsRef.current;
      if (cur.agents.length === 0) return;
      const recorded = recorder.record({
        agents: cur.agents,
        agentStates: cur.agentStates,
        activityEvents: cur.activityFeed,
        chatMessages: cur.globalChatMessages,
        systemStats: cur.systemStats,
        trigger,
      });
      if (recorded) {
        setFrames(recorder.getFrames());
      }
      setStats(recorder.getStats());
    };

    const initialTimer = setTimeout(() => {
      syncSnapshot('event');
    }, 0);

    const interval = setInterval(() => {
      syncSnapshot('periodic');
    }, captureIntervalMs);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [enabled, agents.length, captureIntervalMs]);

  // Trigger event-driven capture when activityFeed or broadcast count advances
  const eventCount = activityFeed?.length ?? 0;
  const broadcastCount = globalChatMessages?.length ?? 0;
  useEffect(() => {
    if (!enabled || (eventCount === 0 && broadcastCount === 0)) return;
    const timer = setTimeout(() => {
      const recorder = recorderRef.current;
      const cur = latestInputsRef.current;
      if (!recorder || cur.agents.length === 0) return;
      const recorded = recorder.record({
        agents: cur.agents,
        agentStates: cur.agentStates,
        activityEvents: cur.activityFeed,
        chatMessages: cur.globalChatMessages,
        systemStats: cur.systemStats,
        trigger: 'event',
      });
      if (recorded) {
        setFrames(recorder.getFrames());
        setStats(recorder.getStats());
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [enabled, eventCount, broadcastCount]);

  const selectedFrameIndex = useMemo(() => {
    if (selectedFrameId === null || frames.length === 0) return null;
    const exactIdx = frames.findIndex((f) => f.frameId === selectedFrameId);
    if (exactIdx !== -1) return exactIdx;
    // If evicted from ring buffer, clamp to oldest retained frame
    return 0;
  }, [selectedFrameId, frames]);

  const isLive = selectedFrameIndex === null;

  const reconstructedState = useMemo(() => {
    if (selectedFrameIndex === null || frames.length === 0) return null;
    return reconstructSwarmState(frames, selectedFrameIndex, {
      liveAgents: agents,
      liveAgentStates: agentStates,
    });
  }, [selectedFrameIndex, frames, agents, agentStates]);

  const scrubTo = useCallback(
    (frameIndex: number) => {
      if (frames.length === 0) return;
      const clamped = Math.max(0, Math.min(frames.length - 1, Math.floor(frameIndex)));
      setSelectedFrameId(frames[clamped].frameId);
    },
    [frames],
  );

  const stepBackward = useCallback(() => {
    if (frames.length === 0) return;
    if (selectedFrameIndex === null) {
      const targetIdx = Math.max(0, frames.length - 2);
      setSelectedFrameId(frames[targetIdx].frameId);
    } else {
      const targetIdx = Math.max(0, selectedFrameIndex - 1);
      setSelectedFrameId(frames[targetIdx].frameId);
    }
  }, [frames, selectedFrameIndex]);

  const stepForward = useCallback(() => {
    if (frames.length === 0 || selectedFrameIndex === null) return;
    if (selectedFrameIndex >= frames.length - 1) {
      setSelectedFrameId(null);
    } else {
      setSelectedFrameId(frames[selectedFrameIndex + 1].frameId);
    }
  }, [frames, selectedFrameIndex]);

  const returnToLive = useCallback(() => {
    setSelectedFrameId(null);
  }, []);

  const generateReport = useCallback(
    (title?: string) =>
      generateWorkflowRunReport({
        frames,
        agents,
        agentStates,
        title,
      }),
    [frames, agents, agentStates],
  );

  const clearHistory = useCallback(() => {
    recorderRef.current?.clear();
    setFrames([]);
    setSelectedFrameId(null);
    if (recorderRef.current) {
      setStats(recorderRef.current.getStats());
    }
  }, []);

  return {
    frames,
    stats,
    isLive,
    selectedFrameIndex,
    reconstructedState,
    effectiveAgents: reconstructedState ? reconstructedState.agents : agents,
    effectiveAgentStates: reconstructedState ? reconstructedState.agentStates : agentStates,
    effectiveSystemStats: reconstructedState ? reconstructedState.systemStats : systemStats,
    scrubTo,
    stepBackward,
    stepForward,
    returnToLive,
    generateReport,
    clearHistory,
  };
}
