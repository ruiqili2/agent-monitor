// ============================================================================
// Flight Recorder, DVR Session Replay & Run Summary Reports — Test Suite
// ============================================================================

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, renderHook } from '@testing-library/react';
import {
  DEFAULT_MAX_FRAMES,
  FlightRecorder,
  formatElapsedOffset,
  formatReplayOffset,
  formatRunDuration,
  generateWorkflowRunReport,
  reconstructSwarmState,
  useFlightRecorder,
} from '@/lib/flight-recorder';
import { FlightRecorderBar } from '@/components/replay/FlightRecorderBar';
import { RunSummaryExporter } from '@/components/replay/RunSummaryExporter';
import type {
  ActivityEvent,
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentTask,
  ChatMessage,
} from '@/lib/types';
import { behaviorToOfficeState } from '@/lib/state-mapper';

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function makeAgent(overrides: Partial<AgentConfig> & { id: string; name: string }): AgentConfig {
  return {
    emoji: '⚡',
    color: '#4FC3F7',
    avatar: 'glasses',
    model: 'claude-3-7-sonnet',
    isSubagent: false,
    parentId: null,
    depth: 0,
    subagentIds: [],
    ...overrides,
  };
}

function makeState(
  behavior: AgentBehavior = 'idle',
  overrides: Partial<AgentDashboardState> = {},
): AgentDashboardState {
  const inputTokens = overrides.inputTokens ?? 600;
  const outputTokens = overrides.outputTokens ?? 400;
  const totalTokens = overrides.totalTokens ?? inputTokens + outputTokens;
  return {
    behavior,
    officeState: behaviorToOfficeState(behavior),
    currentTask: null,
    taskHistory: [],
    tokenUsage: [],
    inputTokens,
    outputTokens,
    totalTokens,
    totalTasks: 0,
    lastActivity: 1_700_000_000_000,
    sessionLog: [],
    toolName: null,
    toolPhase: null,
    uptime: 120,
    ...overrides,
  };
}

function makeTask(
  id: string,
  title: string,
  status: AgentTask['status'],
  startedAt: number,
  completedAt?: number,
): AgentTask {
  return {
    id,
    title,
    status,
    startedAt,
    completedAt,
  };
}

// ---------------------------------------------------------------------------
// 1. Ring-Buffer Eviction & Capacity
// ---------------------------------------------------------------------------

describe('FlightRecorder — ring buffer & capacity', () => {
  it('uses DEFAULT_MAX_FRAMES (180) by default and records initial baseline frame', () => {
    const recorder = new FlightRecorder();
    const coordinator = makeAgent({ id: 'coord-1', name: 'Atlas' });
    const frame = recorder.record({
      agents: [coordinator],
      agentStates: { 'coord-1': makeState('idle', { totalTokens: 1000 }) },
      timestamp: 10_000,
    });

    expect(frame).not.toBeNull();
    expect(frame?.frameId).toBe(1);
    expect(frame?.tokenDelta).toBe(0); // baseline frame has 0 delta
    expect(recorder.getStats()).toEqual({
      frameCount: 1,
      maxFrames: DEFAULT_MAX_FRAMES,
      evictedFramesCount: 0,
      deduplicatedIdleCount: 0,
      milestoneCount: 0,
    });
  });

  it('evicts oldest frames FIFO when exceeding maxFrames and tracks evictedFramesCount', () => {
    const recorder = new FlightRecorder({ maxFrames: 4 });
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    for (let i = 1; i <= 7; i++) {
      recorder.record({
        agents: [agent],
        agentStates: {
          a1: makeState('working', {
            totalTokens: i * 500,
            currentTask: makeTask(`t-${i}`, `Step ${i}`, 'active', i * 1000),
          }),
        },
        timestamp: i * 2000,
      });
    }

    const frames = recorder.getFrames();
    expect(frames).toHaveLength(4);
    expect(frames.map((f) => f.frameId)).toEqual([4, 5, 6, 7]);
    expect(frames[0].timestamp).toBe(8000);
    expect(frames[3].timestamp).toBe(14000);
    expect(recorder.getStats().evictedFramesCount).toBe(3);
  });

  it('clamps maxFrames < 1 safely to 1', () => {
    const recorder = new FlightRecorder({ maxFrames: 0 });
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 100 }) },
      timestamp: 1000,
    });
    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('deploying', { totalTokens: 250 }) },
      timestamp: 2000,
    });

    expect(recorder.getFrames()).toHaveLength(1);
    expect(recorder.getLatestFrame()?.frameId).toBe(2);
    expect(recorder.getStats().maxFrames).toBe(1);
  });

  it('clear() resets buffered keyframes, counters, and watermarks cleanly', () => {
    const recorder = new FlightRecorder({ maxFrames: 3 });
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    for (let i = 1; i <= 5; i++) {
      recorder.record({
        agents: [agent],
        agentStates: { a1: makeState('working', { totalTokens: i * 100 }) },
        timestamp: i * 1000,
      });
    }

    recorder.clear();
    expect(recorder.getFrames()).toEqual([]);
    expect(recorder.getLatestFrame()).toBeNull();
    expect(recorder.getStats()).toEqual({
      frameCount: 0,
      maxFrames: 3,
      evictedFramesCount: 0,
      deduplicatedIdleCount: 0,
      milestoneCount: 0,
    });
  });
});

// ---------------------------------------------------------------------------
// 2. Idle Frame Deduplication
// ---------------------------------------------------------------------------

describe('FlightRecorder — idle deduplication', () => {
  it('deduplicates consecutive unchanged idle/life frames to keep memory tiny', () => {
    const recorder = new FlightRecorder();
    const agents = [
      makeAgent({ id: 'a1', name: 'Atlas' }),
      makeAgent({ id: 'a2', name: 'Nova' }),
    ];
    const idleStates = {
      a1: makeState('idle', { totalTokens: 1200 }),
      a2: makeState('coffee', { totalTokens: 800 }),
    };

    const first = recorder.record({ agents, agentStates: idleStates, timestamp: 1000 });
    const second = recorder.record({ agents, agentStates: idleStates, timestamp: 3000 });
    const third = recorder.record({ agents, agentStates: idleStates, timestamp: 5000 });

    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(third).toBeNull();
    expect(recorder.getFrames()).toHaveLength(1);
    expect(recorder.getStats().deduplicatedIdleCount).toBe(2);
  });

  it('records working -> idle transition frame, then deduplicates subsequent unchanged idle frames', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 1000, toolName: 'read_file' }) },
      timestamp: 1000,
    });

    // Transition into idle: MUST record
    const transitionToIdle = recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('idle', { totalTokens: 1100, toolName: null }) },
      timestamp: 3000,
    });
    // Still idle & unchanged: MUST deduplicate
    const repeatedIdle = recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('idle', { totalTokens: 1100, toolName: null }) },
      timestamp: 5000,
    });

    expect(transitionToIdle).not.toBeNull();
    expect(repeatedIdle).toBeNull();
    expect(recorder.getFrames()).toHaveLength(2);
    expect(recorder.getFrames()[1].agents[0].behavior).toBe('idle');
  });

  it('does NOT deduplicate idle frames when a milestone (e.g. broadcast) occurs', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });
    const idleState = { a1: makeState('idle', { totalTokens: 500 }) };

    recorder.record({ agents: [agent], agentStates: idleState, timestamp: 1000 });

    const broadcastMsg: ChatMessage = {
      id: 'msg-1',
      agentId: 'owner',
      agentName: 'Boss',
      agentEmoji: '👑',
      role: 'user',
      content: 'Start phase 2 audit immediately',
      timestamp: 2500,
      scope: 'broadcast',
      channel: 'global',
    };

    const withBroadcast = recorder.record({
      agents: [agent],
      agentStates: idleState,
      chatMessages: [broadcastMsg],
      timestamp: 3000,
    });

    expect(withBroadcast).not.toBeNull();
    expect(withBroadcast?.milestones).toHaveLength(1);
    expect(withBroadcast?.milestones[0].kind).toBe('broadcast');
  });

  it('records unchanged idle frames when trigger is manual or dedupeIdleFrames is false', () => {
    const recorder = new FlightRecorder({ dedupeIdleFrames: false });
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });
    const idleState = { a1: makeState('sleeping', { totalTokens: 500 }) };

    recorder.record({ agents: [agent], agentStates: idleState, timestamp: 1000 });
    const second = recorder.record({ agents: [agent], agentStates: idleState, timestamp: 2000 });

    expect(second).not.toBeNull();
    expect(recorder.getFrames()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// 3. Milestone Detection
// ---------------------------------------------------------------------------

describe('FlightRecorder — milestone detection', () => {
  it('detects subagent_spawn when a new subagent joins after baseline and attributes coordinator', () => {
    const recorder = new FlightRecorder();
    const coord = makeAgent({ id: 'coord', name: 'Atlas', subagentIds: [] });

    recorder.record({
      agents: [coord],
      agentStates: { coord: makeState('thinking', { totalTokens: 1000 }) },
      timestamp: 1000,
    });

    const coordWithSub = makeAgent({ id: 'coord', name: 'Atlas', subagentIds: ['sub-1'] });
    const sub = makeAgent({
      id: 'sub-1',
      name: 'Scout-Alpha',
      emoji: '🚀',
      isSubagent: true,
      parentId: 'coord',
      depth: 1,
    });

    const frame2 = recorder.record({
      agents: [coordWithSub, sub],
      agentStates: {
        coord: makeState('meeting', { totalTokens: 1400 }),
        'sub-1': makeState('researching', { totalTokens: 350, toolName: 'web_search' }),
      },
      timestamp: 3000,
    });

    expect(frame2).not.toBeNull();
    expect(frame2?.activeAgentsCount).toBe(2);
    expect(frame2?.activeSubagentCount).toBe(1);
    expect(frame2?.tokenDelta).toBe(400 + 350); // coord +400, newly spawned sub +350
    const spawn = frame2?.milestones.find((m) => m.kind === 'subagent_spawn');
    expect(spawn).toBeDefined();
    expect(spawn?.label).toContain('Atlas spawned subagent Scout-Alpha');
  });

  it('detects task_complete from ActivityEvents and taskHistory increments without duplicate entries', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Nova' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 1000 }) },
      timestamp: 1000,
    });

    const events: ActivityEvent[] = [
      {
        id: 'ev-done-1',
        agentId: 'a1',
        agentName: 'Nova',
        agentEmoji: '✨',
        type: 'task_complete',
        message: 'Completed: Build dashboard UI',
        timestamp: 2800,
      },
    ];

    const frame2 = recorder.record({
      agents: [agent],
      agentStates: {
        a1: makeState('reporting', {
          totalTokens: 1500,
          taskHistory: [makeTask('t1', 'Build dashboard UI', 'completed', 1000, 2800)],
        }),
      },
      activityEvents: events,
      timestamp: 3000,
    });

    // Re-passing the same event ID on next tick should NOT re-fire milestone
    const frame3 = recorder.record({
      agents: [agent],
      agentStates: {
        a1: makeState('working', {
          totalTokens: 1800,
          taskHistory: [
            makeTask('t1', 'Build dashboard UI', 'completed', 1000, 2800),
            makeTask('t2', 'Write unit tests', 'completed', 3100, 4800),
          ],
        }),
      },
      activityEvents: events,
      timestamp: 5000,
    });

    expect(frame2?.milestones.filter((m) => m.kind === 'task_complete')).toHaveLength(1);
    expect(frame3?.milestones.filter((m) => m.kind === 'task_complete')).toHaveLength(1);
    expect(frame3?.milestones[0].label).toContain('Nova completed');
  });

  it('detects error_spike on anomaly behaviors (panicking/dead/overloaded) and error events', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Spark' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 900 }) },
      timestamp: 1000,
    });

    const frame2 = recorder.record({
      agents: [agent],
      agentStates: {
        a1: makeState('panicking', {
          totalTokens: 950,
          statusSummary: 'Agent hit an execution error',
        }),
      },
      activityEvents: [
        {
          id: 'ev-err-1',
          agentId: 'a1',
          agentName: 'Spark',
          agentEmoji: '⚡',
          type: 'error',
          message: 'Error: Rate limit exceeded',
          timestamp: 2900,
        },
      ],
      timestamp: 3000,
    });

    const errorMilestones = frame2?.milestones.filter((m) => m.kind === 'error_spike') ?? [];
    expect(errorMilestones.length).toBeGreaterThanOrEqual(1);
    expect(errorMilestones.some((m) => m.label.includes('Rate limit exceeded'))).toBe(true);
  });

  it('detects broadcast milestone from systemStats.totalBroadcasts counter increase', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 500 }) },
      systemStats: { totalBroadcasts: 0 },
      timestamp: 1000,
    });

    const frame2 = recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 700 }) },
      systemStats: { totalBroadcasts: 2 },
      timestamp: 3000,
    });

    expect(frame2?.milestones).toHaveLength(1);
    expect(frame2?.milestones[0].kind).toBe('broadcast');
    expect(frame2?.milestones[0].label).toContain('2 team broadcasts dispatched');
  });

  it('supports explicitMilestones alongside auto-detected state milestones', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    const frame = recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('deploying', { totalTokens: 2000 }) },
      explicitMilestones: [
        {
          kind: 'task_complete',
          label: 'Release v2.0.0 promoted',
          agentId: 'a1',
          agentName: 'Atlas',
        },
      ],
      timestamp: 5000,
    });

    expect(frame?.milestones).toHaveLength(1);
    expect(frame?.milestones[0].label).toBe('Release v2.0.0 promoted');
    expect(recorder.getMilestones()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 4. Time-Travel Scrubbing & Historical State Reconstruction
// ---------------------------------------------------------------------------

describe('reconstructSwarmState — DVR time-travel reconstruction', () => {
  it('reconstructs agents, agentStates, officeState, active tools, and subagent presence at frame i', () => {
    const recorder = new FlightRecorder();
    const coord = makeAgent({ id: 'coord', name: 'Atlas' });
    const sub = makeAgent({
      id: 'sub-1',
      name: 'Worker-1',
      emoji: '🔧',
      isSubagent: true,
      parentId: 'coord',
      depth: 1,
    });

    // Frame 0 (t = 10_000): Only coordinator researching
    recorder.record({
      agents: [coord],
      agentStates: {
        coord: makeState('researching', {
          inputTokens: 600,
          outputTokens: 400,
          totalTokens: 1000,
          toolName: 'grep_code',
          toolPhase: 'running',
          currentTask: makeTask('t0', 'Scan repo', 'active', 9000),
        }),
      },
      timestamp: 10_000,
    });

    // Frame 1 (t = 75_000): Coordinator + spawned subagent debugging
    recorder.record({
      agents: [{ ...coord, subagentIds: ['sub-1'] }, sub],
      agentStates: {
        coord: makeState('meeting', { inputTokens: 900, outputTokens: 600, totalTokens: 1500 }),
        'sub-1': makeState('debugging', {
          inputTokens: 300,
          outputTokens: 200,
          totalTokens: 500,
          toolName: 'vitest',
        }),
      },
      timestamp: 75_000,
    });

    // Frame 2 (t = 145_000): Both idle after completion (135s after Frame 0 => -02:15)
    recorder.record({
      agents: [{ ...coord, subagentIds: ['sub-1'] }, sub],
      agentStates: {
        coord: makeState('idle', { inputTokens: 1200, outputTokens: 800, totalTokens: 2000 }),
        'sub-1': makeState('idle', { inputTokens: 500, outputTokens: 400, totalTokens: 900 }),
      },
      timestamp: 145_000,
    });

    // Scrub back to Frame 0: sub-1 should NOT exist yet!
    const snap0 = recorder.reconstructAt(0);
    expect(snap0).not.toBeNull();
    expect(snap0!.agents).toHaveLength(1);
    expect(snap0!.agents[0].id).toBe('coord');
    expect(snap0!.agentStates.coord.behavior).toBe('researching');
    expect(snap0!.agentStates.coord.officeState).toBe('researching');
    expect(snap0!.agentStates.coord.toolName).toBe('grep_code');
    expect(snap0!.agentStates.coord.currentTask?.title).toBe('Scan repo');
    expect(snap0!.agentStates['sub-1']).toBeUndefined();
    expect(snap0!.offsetMs).toBe(-135_000);
    expect(formatReplayOffset(snap0!.offsetMs)).toBe('-02:15');

    // Scrub forward to Frame 1: sub-1 exists and is debugging!
    const snap1 = recorder.reconstructAt(1);
    expect(snap1!.agents).toHaveLength(2);
    expect(snap1!.agentStates['sub-1'].behavior).toBe('debugging');
    expect(snap1!.agentStates['sub-1'].officeState).toBe('working');
    expect(snap1!.agentStates['sub-1'].toolName).toBe('vitest');
    expect(snap1!.systemStats.subAgents).toBe(1);
    expect(snap1!.systemStats.activeAgents).toBe(2);
  });

  it('builds cumulative historical tokenUsage timeline up to scrubbed frameIndex', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });

    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { inputTokens: 100, outputTokens: 50, totalTokens: 150 }) },
      timestamp: 1000,
    });
    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { inputTokens: 300, outputTokens: 150, totalTokens: 450 }) },
      timestamp: 2000,
    });
    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('reporting', { inputTokens: 500, outputTokens: 300, totalTokens: 800 }) },
      timestamp: 3000,
    });

    const atMiddle = recorder.reconstructAt(1);
    expect(atMiddle!.agentStates.a1.tokenUsage).toHaveLength(2);
    expect(atMiddle!.agentStates.a1.tokenUsage.map((u) => u.total)).toEqual([150, 450]);
  });

  it('returns null on empty frames and clamps out-of-range indices safely', () => {
    expect(reconstructSwarmState([], 0)).toBeNull();

    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });
    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('working', { totalTokens: 100 }) },
      timestamp: 1000,
    });
    recorder.record({
      agents: [agent],
      agentStates: { a1: makeState('deploying', { totalTokens: 300 }) },
      timestamp: 4000,
    });

    expect(recorder.reconstructAt(-99)?.frameIndex).toBe(0);
    expect(recorder.reconstructAt(999)?.frameIndex).toBe(1);
  });

  it('formats multi-hour replay offsets, elapsed milestones, and durations accurately', () => {
    expect(formatReplayOffset(-3_725_000)).toBe('-01:02:05');
    expect(formatElapsedOffset(95_000)).toBe('+01:35');
    expect(formatElapsedOffset(3_661_000)).toBe('+01:01:01');
    expect(formatRunDuration(0)).toBe('0s');
    expect(formatRunDuration(45_000)).toBe('45s');
    expect(formatRunDuration(135_000)).toBe('2m 15s');
    expect(formatRunDuration(3_850_000)).toBe('1h 04m 10s');
  });
});

// ---------------------------------------------------------------------------
// 5. Markdown & JSON Workflow Run Reports
// ---------------------------------------------------------------------------

describe('generateWorkflowRunReport — Markdown & JSON export', () => {
  it('generates comprehensive Markdown & JSON report with hierarchy, concurrency, tokens, milestones, and bottlenecks', () => {
    const recorder = new FlightRecorder();
    const coord = makeAgent({ id: 'coord', name: 'Atlas', model: 'gpt-5.4' });
    const subA = makeAgent({
      id: 'sub-a',
      name: 'Frontend-Bot',
      emoji: '🎨',
      model: 'claude-3-7-sonnet',
      isSubagent: true,
      parentId: 'coord',
      depth: 1,
    });
    const subB = makeAgent({
      id: 'sub-b',
      name: 'Test-Runner',
      emoji: '🧪',
      model: 'claude-3-7-sonnet',
      isSubagent: true,
      parentId: 'coord',
      depth: 1,
    });

    // t = 0s
    recorder.record({
      agents: [coord],
      agentStates: { coord: makeState('thinking', { totalTokens: 2000 }) },
      timestamp: 1_000_000,
    });

    // t = +30s: spawn 2 subagents
    recorder.record({
      agents: [{ ...coord, subagentIds: ['sub-a', 'sub-b'] }, subA, subB],
      agentStates: {
        coord: makeState('meeting', { totalTokens: 5000 }),
        'sub-a': makeState('working', { totalTokens: 3000 }),
        'sub-b': makeState('debugging', { totalTokens: 1500 }),
      },
      timestamp: 1_030_000,
    });

    // t = +90s: sub-b hits overload & failed task, sub-a completes 2 tasks
    recorder.record({
      agents: [{ ...coord, subagentIds: ['sub-a', 'sub-b'] }, subA, subB],
      agentStates: {
        coord: makeState('reporting', {
          totalTokens: 12_000,
          taskHistory: [makeTask('tc1', 'Coordinate wave', 'completed', 1_000_000, 1_085_000)],
        }),
        'sub-a': makeState('reporting', {
          totalTokens: 4500,
          taskHistory: [
            makeTask('ta1', 'Build scrubber', 'completed', 1_030_000, 1_060_000),
            makeTask('ta2', 'Build exporter', 'completed', 1_060_000, 1_088_000),
          ],
        }),
        'sub-b': makeState('overloaded', {
          totalTokens: 2500,
          taskHistory: [makeTask('tb1', 'Run e2e suite', 'failed', 1_030_000, 1_089_000)],
        }),
      },
      timestamp: 1_090_000,
    });

    const report = recorder.generateReport({
      title: 'Wave 1 Swarm Verification',
      generatedAt: 1_100_000,
    });

    expect(report.title).toBe('Wave 1 Swarm Verification');
    expect(report.timeRange.durationMs).toBe(90_000);
    expect(report.timeRange.durationFormatted).toBe('1m 30s');
    expect(report.concurrency.rootCoordinatorsCount).toBe(1);
    expect(report.concurrency.spawnedSubagentsCount).toBe(2);
    expect(report.concurrency.peakActiveAgents).toBe(3);
    expect(report.concurrency.peakActiveSubagents).toBe(2);
    expect(report.tasks.completed).toBe(3);
    expect(report.tasks.failed).toBe(1);
    expect(report.tasks.successRate).toBe(75);
    expect(report.tokens.totalTokens).toBe(19_000);
    expect(report.hierarchy).toHaveLength(1);
    expect(report.hierarchy[0].children).toHaveLength(2);
    expect(report.bottlenecks.overloadFrames).toBe(1);
    expect(report.bottlenecks.agentsWithErrors.some((a) => a.name === 'Test-Runner')).toBe(true);

    // Markdown sections check
    expect(report.markdown).toContain('# Wave 1 Swarm Verification');
    expect(report.markdown).toContain('## Executive Summary');
    expect(report.markdown).toContain('## Coordinator & Subagent Hierarchy');
    expect(report.markdown).toContain('└─ 🎨 **Frontend-Bot** *(Subagent');
    expect(report.markdown).toContain('## Per-Agent Token & Task Breakdown');
    expect(report.markdown).toContain('## Key Milestones');
    expect(report.markdown).toContain('`+00:30`');
    expect(report.markdown).toContain('## Bottleneck & Error Summary');

    // JSON parseability check
    const parsed = JSON.parse(report.json);
    expect(parsed.title).toBe('Wave 1 Swarm Verification');
    expect(parsed.tasks.completed).toBe(3);
    expect(parsed.hierarchy[0].id).toBe('coord');
  });

  it('reports clean zero-error summary when run has no anomalies or failures', () => {
    const recorder = new FlightRecorder();
    const agent = makeAgent({ id: 'a1', name: 'Atlas' });
    recorder.record({
      agents: [agent],
      agentStates: {
        a1: makeState('working', {
          totalTokens: 2000,
          taskHistory: [makeTask('t1', 'Ship feature', 'completed', 1000, 2000)],
        }),
      },
      timestamp: 2000,
    });

    const report = generateWorkflowRunReport(recorder.getFrames());
    expect(report.tasks.failed).toBe(0);
    expect(report.tasks.successRate).toBe(100);
    expect(report.markdown).toContain(
      'Zero error spikes, crashes, or failed tasks detected across the recorded run.',
    );
  });

  it('synthesizes fallback report when frames array is empty and live agents are passed', () => {
    const agent = makeAgent({ id: 'live-1', name: 'Nova' });
    const report = generateWorkflowRunReport({
      frames: [],
      agents: [agent],
      agentStates: { 'live-1': makeState('working', { totalTokens: 4200 }) },
      generatedAt: 50_000,
    });

    expect(report.timeRange.frameCount).toBe(1);
    expect(report.tokens.totalTokens).toBe(4200);
    expect(report.markdown).toContain('Nova');
  });
});

// ---------------------------------------------------------------------------
// 6. UI Components & Hook Tests (FlightRecorderBar, RunSummaryExporter, useFlightRecorder)
// ---------------------------------------------------------------------------

describe('FlightRecorderBar — DVR timeline UI & scrubbing', () => {
  function buildSampleFrames() {
    const recorder = new FlightRecorder();
    const coord = makeAgent({ id: 'c1', name: 'Atlas' });
    const sub = makeAgent({
      id: 's1',
      name: 'Worker',
      isSubagent: true,
      parentId: 'c1',
      depth: 1,
    });

    recorder.record({
      agents: [coord],
      agentStates: { c1: makeState('working', { totalTokens: 1000 }) },
      timestamp: 100_000,
    });
    recorder.record({
      agents: [coord, sub],
      agentStates: {
        c1: makeState('meeting', { totalTokens: 1500 }),
        s1: makeState('working', { totalTokens: 400 }),
      },
      timestamp: 160_000,
    });
    recorder.record({
      agents: [coord, sub],
      agentStates: {
        c1: makeState('reporting', {
          totalTokens: 2200,
          taskHistory: [makeTask('t1', 'Audit API', 'completed', 100_000, 235_000)],
        }),
        s1: makeState('panicking', { totalTokens: 600 }),
      },
      timestamp: 235_000,
    });
    return recorder.getFrames();
  }

  it('renders LIVE badge, sparkline SVG, and milestone markers; clicking marker scrubs to frame', () => {
    const frames = buildSampleFrames();
    const onScrub = vi.fn();
    const onReturnToLive = vi.fn();

    render(
      React.createElement(FlightRecorderBar, {
        frames,
        selectedFrameIndex: null,
        onScrub,
        onReturnToLive,
      }),
    );

    expect(screen.getByTestId('dvr-mode-badge')).toHaveTextContent('LIVE');
    expect(screen.getByTestId('dvr-sparkline')).toBeInTheDocument();
    expect(screen.queryByText('Return to Live')).not.toBeInTheDocument();

    const spawnMarker = screen.getByTestId('milestone-marker-subagent_spawn');
    fireEvent.click(spawnMarker);
    expect(onScrub).toHaveBeenCalledWith(1);
  });

  it('displays REPLAY -02:15 badge, supports slider & ◀ / ▶ stepping, and Return to Live button', () => {
    const frames = buildSampleFrames(); // timestamps: 100_000, 160_000, 235_000
    const onScrub = vi.fn();
    const onReturnToLive = vi.fn();

    render(
      React.createElement(FlightRecorderBar, {
        frames,
        selectedFrameIndex: 0,
        onScrub,
        onReturnToLive,
        nowTimestamp: 235_000,
      }),
    );

    expect(screen.getByTestId('dvr-mode-badge')).toHaveTextContent('REPLAY -02:15');

    // At index 0, previous button is disabled, next button advances to index 1
    const prevBtn = screen.getByLabelText('Step previous frame');
    const nextBtn = screen.getByLabelText('Step next frame');
    expect(prevBtn).toBeDisabled();
    expect(nextBtn).not.toBeDisabled();

    fireEvent.click(nextBtn);
    expect(onScrub).toHaveBeenCalledWith(1);

    // Slider scrub to index 2
    const slider = screen.getByLabelText('Timeline scrubber');
    fireEvent.change(slider, { target: { value: '2' } });
    expect(onScrub).toHaveBeenCalledWith(2);

    // 1-click Return to Live
    fireEvent.click(screen.getByText('Return to Live'));
    expect(onReturnToLive).toHaveBeenCalledTimes(1);
  });

  it('stepping backward from LIVE enters replay, and stepping forward from final frame returns to live', () => {
    const frames = buildSampleFrames();
    const onScrub = vi.fn();
    const onReturnToLive = vi.fn();

    const { rerender } = render(
      React.createElement(FlightRecorderBar, {
        frames,
        selectedFrameIndex: null,
        onScrub,
        onReturnToLive,
      }),
    );

    // From LIVE (3 frames -> maxIndex 2), clicking ◀ steps to index 1
    fireEvent.click(screen.getByLabelText('Step previous frame'));
    expect(onScrub).toHaveBeenCalledWith(1);

    // Rerender at final replay frame (index 2): clicking ▶ returns to live
    rerender(
      React.createElement(FlightRecorderBar, {
        frames,
        selectedFrameIndex: 2,
        onScrub,
        onReturnToLive,
      }),
    );
    fireEvent.click(screen.getByLabelText('Step next frame'));
    expect(onReturnToLive).toHaveBeenCalledTimes(1);
  });
});

describe('RunSummaryExporter — Markdown/JSON preview, copy & download actions', () => {
  const originalClipboard = navigator.clipboard;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
    URL.createObjectURL = vi.fn(() => 'blob:mock-report-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  function makeSampleReport() {
    const recorder = new FlightRecorder();
    const coord = makeAgent({ id: 'c1', name: 'Atlas' });
    recorder.record({
      agents: [coord],
      agentStates: {
        c1: makeState('working', {
          totalTokens: 5400,
          taskHistory: [makeTask('t1', 'Implement DVR', 'completed', 1000, 4000)],
        }),
      },
      timestamp: 4000,
    });
    return recorder.generateReport({
      title: 'DVR Verification Run',
      generatedAt: Date.UTC(2026, 11, 26, 6, 30, 0),
    });
  }

  it('previews Markdown, switches to JSON tab, and copies Markdown with 1-click confirmation', async () => {
    const report = makeSampleReport();

    render(
      React.createElement(RunSummaryExporter, {
        report,
        mode: 'card',
      }),
    );

    const preview = screen.getByTestId('report-preview-content');
    expect(preview.textContent).toContain('# DVR Verification Run');

    // Switch to JSON preview tab
    fireEvent.click(screen.getByText('JSON Payload (.json)'));
    expect(preview.textContent).toContain('"title": "DVR Verification Run"');

    // Copy Markdown action
    fireEvent.click(screen.getByText('Copy Markdown'));
    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(report.markdown);
      expect(screen.getByText('Copied!')).toBeInTheDocument();
    });
  });

  it('triggers .md and .json Blob downloads and handles modal close', () => {
    const report = makeSampleReport();
    const onDownload = vi.fn();
    const onClose = vi.fn();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    render(
      React.createElement(RunSummaryExporter, {
        report,
        onClose,
        onDownload,
        filenamePrefix: 'swarm-audit',
      }),
    );

    fireEvent.click(screen.getByText('Download .md'));
    expect(onDownload).toHaveBeenCalledWith(
      'md',
      report.markdown,
      expect.stringMatching(/^swarm-audit-.*\.md$/),
    );

    fireEvent.click(screen.getByText('Download .json'));
    expect(onDownload).toHaveBeenCalledWith(
      'json',
      report.json,
      expect.stringMatching(/^swarm-audit-.*\.json$/),
    );
    expect(anchorClickSpy).toHaveBeenCalledTimes(2);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTestId('run-summary-exporter-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('useFlightRecorder — live capture & time-travel state hook', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('captures live snapshots, overrides effectiveAgents/effectiveAgentStates on scrub, and returns to live', () => {
    const coord = makeAgent({ id: 'c1', name: 'Atlas' });
    const sub = makeAgent({
      id: 's1',
      name: 'Sub-Worker',
      isSubagent: true,
      parentId: 'c1',
      depth: 1,
    });

    const initialStates = {
      c1: makeState('working', { totalTokens: 1000 }),
    };

    const { result, rerender } = renderHook(
      (props: { agents: AgentConfig[]; states: Record<string, AgentDashboardState> }) =>
        useFlightRecorder({
          agents: props.agents,
          agentStates: props.states,
          captureIntervalMs: 1000,
        }),
      {
        initialProps: { agents: [coord], states: initialStates },
      },
    );

    // Flush initial snapshot timer
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current.frames).toHaveLength(1);
    expect(result.current.isLive).toBe(true);

    // Advance state with spawned subagent and next interval tick
    const nextStates = {
      c1: makeState('meeting', { totalTokens: 1800 }),
      s1: makeState('debugging', { totalTokens: 400 }),
    };
    rerender({ agents: [coord, sub], states: nextStates });
    act(() => {
      vi.advanceTimersByTime(1100);
    });

    expect(result.current.frames.length).toBeGreaterThanOrEqual(2);
    expect(result.current.effectiveAgents).toHaveLength(2);

    // Scrub back to frame 0: effectiveAgents should reflect historical 1-agent state!
    act(() => {
      result.current.scrubTo(0);
    });
    expect(result.current.isLive).toBe(false);
    expect(result.current.effectiveAgents).toHaveLength(1);
    expect(result.current.effectiveAgentStates.c1.behavior).toBe('working');

    // Return to live: effectiveAgents immediately reflects 2 live agents again!
    act(() => {
      result.current.returnToLive();
    });
    expect(result.current.isLive).toBe(true);
    expect(result.current.effectiveAgents).toHaveLength(2);
  });
});
