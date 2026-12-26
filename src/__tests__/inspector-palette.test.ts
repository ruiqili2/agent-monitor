import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  CommandPalette,
  singleTokenFuzzyScore,
  filterPaletteItems,
  formatAgentLineageBadge,
  DEFAULT_DASHBOARD_VIEWS,
  DEFAULT_SCENARIO_PRESETS,
  type PaletteCommandItem,
} from '@/components/shortcuts/CommandPalette';
import { ShortcutHelp } from '@/components/shortcuts/ShortcutHelp';
import {
  AgentSubtreeDrawer,
  resolveAgentLineage,
  resolveChildSubagents,
  computeContextSaturation,
} from '@/components/inspector/AgentSubtreeDrawer';

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

const ROOT_COORDINATOR: AgentConfig = {
  id: 'agent-root',
  name: 'Atlas',
  emoji: '🧭',
  color: '#4FC3F7',
  avatar: 'suit',
  model: 'claude-sonnet-4',
  modelProvider: 'anthropic',
  sessionKey: 'sess-atlas',
  subagentIds: ['agent-parent'],
  sendPolicy: 'allow',
  reasoningLevel: 'high',
  thinkingLevel: 'extended',
};

const PARENT_AGENT: AgentConfig = {
  id: 'agent-parent',
  name: 'Nova',
  emoji: '🔥',
  color: '#66BB6A',
  avatar: 'hoodie',
  model: 'gpt-5',
  modelProvider: 'openai',
  sessionKey: 'sess-nova',
  isSubagent: true,
  parentId: 'agent-root',
  rootId: 'agent-root',
  depth: 1,
  subagentIds: ['agent-leaf-1', 'agent-leaf-2'],
  sendPolicy: 'allow',
  reasoningLevel: 'xhigh',
  thinkingLevel: 'deep',
};

const LEAF_SUBAGENT_1: AgentConfig = {
  id: 'agent-leaf-1',
  name: 'Scout',
  emoji: '🔭',
  color: '#FFCA28',
  avatar: 'glasses',
  model: 'gemini-2.5-pro',
  isSubagent: true,
  parentId: 'agent-parent',
  rootId: 'agent-root',
  depth: 2,
  lastMessagePreview: 'Indexed 14 repository architecture files.',
  sendPolicy: 'allow',
  reasoningLevel: 'medium',
  thinkingLevel: 'concise',
};

const LEAF_SUBAGENT_2: AgentConfig = {
  id: 'agent-leaf-2',
  name: 'Verifier',
  emoji: '🛡️',
  color: '#AB47BC',
  avatar: 'robot',
  model: 'claude-sonnet-4',
  isSubagent: true,
  parentId: 'agent-parent',
  rootId: 'agent-root',
  depth: 2,
  sendPolicy: 'deny',
  reasoningLevel: 'high',
  thinkingLevel: 'verbose',
};

const ALL_FIXTURE_AGENTS: AgentConfig[] = [
  ROOT_COORDINATOR,
  PARENT_AGENT,
  LEAF_SUBAGENT_1,
  LEAF_SUBAGENT_2,
];

function makeState(overrides: Partial<AgentDashboardState> = {}): AgentDashboardState {
  const now = Date.now();
  return {
    behavior: 'working',
    officeState: 'working',
    currentTask: {
      id: 'task-active-1',
      title: 'Synthesize subagent traces',
      status: 'active',
      startedAt: now - 45000,
      tokenUsage: 4200,
    },
    taskHistory: [
      {
        id: 'task-hist-1',
        title: 'Audit authentication middleware',
        status: 'completed',
        startedAt: now - 300000,
        completedAt: now - 180000,
        tokenUsage: 8500,
      },
      {
        id: 'task-hist-2',
        title: 'Validate WebSocket reconnect backoff',
        status: 'failed',
        startedAt: now - 600000,
        completedAt: now - 540000,
        tokenUsage: 2100,
      },
    ],
    tokenUsage: [{ timestamp: now, input: 18000, output: 6000, total: 24000 }],
    inputTokens: 18000,
    outputTokens: 6000,
    totalTokens: 24000,
    usageKnown: true,
    contextTokens: 96000,
    maxContextTokens: 128000,
    totalTasks: 3,
    lastActivity: now - 2000,
    sessionLog: [
      '[14:20:01] Spawned from parent Nova',
      '[14:20:15] Tool call: web_search("OpenClaw DAG protocol")',
      '[14:20:42] Streaming synthesis summary to coordinator',
    ],
    streamType: 'tool_execution',
    toolName: 'web_search',
    toolPhase: 'running',
    statusSummary: 'Subagent running web_search (Running)',
    lastRunId: 'run-991',
    lastMessagePreview: 'Found 6 relevant multi-agent trace specifications.',
    sendPolicy: 'allow',
    reasoningLevel: 'xhigh',
    thinkingLevel: 'deep',
    uptime: 3720000,
    ...overrides,
  };
}

const FIXTURE_STATES: Record<string, AgentDashboardState> = {
  'agent-root': makeState({
    behavior: 'meeting',
    officeState: 'meeting',
    toolName: null,
    toolPhase: null,
    totalTokens: 40000,
    inputTokens: 28000,
    outputTokens: 12000,
    contextTokens: 42000,
    maxContextTokens: 200000,
    statusSummary: 'Coordinator orchestrating 2 active subagent branches',
  }),
  'agent-parent': makeState({
    behavior: 'thinking',
    officeState: 'thinking',
    toolName: 'plan_subtasks',
    toolPhase: 'streaming',
    totalTokens: 30000,
    inputTokens: 20000,
    outputTokens: 10000,
    contextTokens: 112000,
    maxContextTokens: 128000,
    statusSummary: 'Subagent delegating verification steps',
  }),
  'agent-leaf-1': makeState({
    behavior: 'researching',
    officeState: 'researching',
    toolName: 'web_search',
    toolPhase: 'running',
    totalTokens: 15000,
    inputTokens: 12000,
    outputTokens: 3000,
  }),
  'agent-leaf-2': makeState({
    behavior: 'debugging',
    officeState: 'working',
    toolName: 'vitest_runner',
    toolPhase: 'executing',
    totalTokens: 5000,
    inputTokens: 3500,
    outputTokens: 1500,
    statusSummary: 'Subagent running vitest_runner (Executing)',
  }),
};

// ---------------------------------------------------------------------------
// 1. Pure Fuzzy Matching, Lineage & Subtree Calculation Tests
// ---------------------------------------------------------------------------

describe('CommandPalette & Inspector Pure Helpers', () => {
  it('ranks exact, prefix, word-boundary, and subsequence matches accurately', () => {
    const exact = singleTokenFuzzyScore('overview', 'Overview');
    const prefix = singleTokenFuzzyScore('over', 'Overview');
    const boundary = singleTokenFuzzyScore('dag', 'Subagent Topology / DAG');
    const subseq = singleTokenFuzzyScore('subdag', 'Subagent Topology / DAG');
    const miss = singleTokenFuzzyScore('zzz999', 'Subagent Topology / DAG');

    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(boundary);
    expect(boundary).toBeGreaterThan(subseq);
    expect(subseq).toBeGreaterThan(0);
    expect(miss).toBe(0);
  });

  it('filters palette items with multi-word out-of-order and subsequence queries', () => {
    const sampleItems: PaletteCommandItem[] = [
      {
        id: 'view-topology',
        label: 'Subagent Topology / DAG',
        description: 'Parent-child delegation tree',
        icon: '🕸️',
        paletteCategory: 'view',
        action: 'view:topology',
        keywords: ['dag', 'graph', 'hierarchy'],
        viewId: 'topology',
      },
      {
        id: 'theme-cyberpunk',
        label: 'Switch Theme: Cyberpunk',
        description: 'Neon synthwave theme',
        icon: '⚡',
        paletteCategory: 'action',
        action: 'theme:cyberpunk',
        keywords: ['theme', 'cyberpunk'],
        themeName: 'cyberpunk',
      },
    ];

    expect(filterPaletteItems(sampleItems, 'subdag').map((i) => i.id)).toEqual(['view-topology']);
    expect(filterPaletteItems(sampleItems, 'cyberpunk switch').map((i) => i.id)).toEqual([
      'theme-cyberpunk',
    ]);
    expect(filterPaletteItems(sampleItems, 'cyberpunk', 'view')).toEqual([]);
  });

  it('formats parent→child and coordinator lineage badges accurately', () => {
    expect(formatAgentLineageBadge(ROOT_COORDINATOR, ALL_FIXTURE_AGENTS)).toBe(
      'Coordinator · 1 subagent',
    );
    expect(formatAgentLineageBadge(PARENT_AGENT, ALL_FIXTURE_AGENTS)).toBe('Atlas → Nova');
    expect(formatAgentLineageBadge(LEAF_SUBAGENT_1, ALL_FIXTURE_AGENTS)).toBe('Nova → Scout');
  });

  it('resolves multi-hop Root Coordinator → Parent Agent → Current Subagent lineage', () => {
    const lineage = resolveAgentLineage('agent-leaf-1', ALL_FIXTURE_AGENTS);
    expect(lineage.map((a) => a.id)).toEqual(['agent-root', 'agent-parent', 'agent-leaf-1']);
    expect(lineage.map((a) => a.name)).toEqual(['Atlas', 'Nova', 'Scout']);
  });

  it('guards against cyclic parent references without infinite loops', () => {
    const cyclicAgents: AgentConfig[] = [
      { id: 'cyc-a', name: 'Alpha', emoji: '🅰️', color: '#fff', avatar: 'robot', parentId: 'cyc-b' },
      { id: 'cyc-b', name: 'Beta', emoji: '🅱️', color: '#fff', avatar: 'robot', parentId: 'cyc-a' },
    ];
    const chain = resolveAgentLineage('cyc-a', cyclicAgents);
    expect(chain.map((a) => a.id)).toEqual(['cyc-b', 'cyc-a']);
  });

  it('resolves lineage via parentSessionKey or parent subagentIds when parentId is absent', () => {
    const implicitAgents: AgentConfig[] = [
      {
        id: 'coord-1',
        name: 'CoordinatorOne',
        emoji: '👑',
        color: '#4FC3F7',
        avatar: 'suit',
        sessionKey: 'sk-coord',
        subagentIds: ['worker-via-list'],
      },
      {
        id: 'worker-via-list',
        name: 'ListedWorker',
        emoji: '🛠️',
        color: '#66BB6A',
        avatar: 'casual',
        sessionKey: 'sk-worker-1',
      },
      {
        id: 'worker-via-sk',
        name: 'SessionKeyWorker',
        emoji: '📡',
        color: '#FFCA28',
        avatar: 'glasses',
        parentSessionKey: 'sk-worker-1',
      },
    ];

    const chain = resolveAgentLineage('worker-via-sk', implicitAgents);
    expect(chain.map((a) => a.id)).toEqual(['coord-1', 'worker-via-list', 'worker-via-sk']);
  });

  it('resolves child subagents without duplicates and computes sibling token share percentages', () => {
    const children = resolveChildSubagents(PARENT_AGENT, ALL_FIXTURE_AGENTS, FIXTURE_STATES);
    expect(children).toHaveLength(2);
    expect(children[0].agent.id).toBe('agent-leaf-1');
    expect(children[0].totalTokens).toBe(15000);
    expect(children[0].tokenSharePercent).toBe(75); // 15k / (15k + 5k)
    expect(children[1].agent.id).toBe('agent-leaf-2');
    expect(children[1].totalTokens).toBe(5000);
    expect(children[1].tokenSharePercent).toBe(25); // 5k / (15k + 5k)
  });

  it('computes context saturation percentages and severity thresholds accurately', () => {
    const normal = computeContextSaturation(
      makeState({ contextTokens: 32000, maxContextTokens: 128000 }),
    );
    expect(normal.percent).toBe(25);
    expect(normal.severity).toBe('normal');
    expect(normal.isEstimated).toBe(false);

    const elevated = computeContextSaturation(
      makeState({ contextTokens: 96000, maxContextTokens: 128000 }),
    );
    expect(elevated.percent).toBe(75);
    expect(elevated.severity).toBe('elevated');

    const critical = computeContextSaturation(
      makeState({ contextTokens: 118000, maxContextTokens: 128000 }),
    );
    expect(critical.percent).toBe(92);
    expect(critical.severity).toBe('critical');

    const estimated = computeContextSaturation(
      makeState({ contextTokens: undefined, inputTokens: 64000, maxContextTokens: undefined }),
    );
    expect(estimated.maxContextTokens).toBe(128000);
    expect(estimated.percent).toBe(50);
    expect(estimated.isEstimated).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. CommandPalette Component Tests
// ---------------------------------------------------------------------------

describe('CommandPalette Component', () => {
  it('renders agents and subagents with parent→child badge, behavior, active tool, and tokens', () => {
    render(
      React.createElement(CommandPalette, {
        isOpen: true,
        agents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    expect(screen.getByTestId('palette-lineage-agent-leaf-1')).toHaveTextContent('Nova → Scout');
    expect(screen.getByTestId('palette-tool-agent-leaf-1')).toHaveTextContent('web_search (running)');
    expect(screen.getByTestId('palette-tokens-agent-leaf-1')).toHaveTextContent('15.0k');
    expect(screen.getByTestId('palette-lineage-agent-root')).toHaveTextContent(
      'Coordinator · 1 subagent',
    );
  });

  it('fuzzy-searches across agents by tool, dashboard views, and scenario presets', () => {
    render(
      React.createElement(CommandPalette, {
        isOpen: true,
        agents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    const input = screen.getByRole('combobox', { name: /command palette search/i });

    // Search by live tool name
    fireEvent.change(input, { target: { value: 'vitest_runner' } });
    expect(screen.getByTestId('palette-item-agent-agent-leaf-2')).toBeInTheDocument();
    expect(screen.queryByTestId('palette-item-agent-agent-leaf-1')).not.toBeInTheDocument();

    // Search dashboard views via fuzzy subsequence ("subdag" -> Subagent Topology / DAG)
    fireEvent.change(input, { target: { value: 'subdag' } });
    expect(screen.getByTestId('palette-item-view-topology')).toBeInTheDocument();

    // Verify all 7 required multi-agent views exist in defaults
    expect(DEFAULT_DASHBOARD_VIEWS.map((v) => v.label)).toEqual([
      'Overview',
      'Subagent Topology / DAG',
      'Execution Trace',
      'Usage & Economics',
      'Workflow Playbooks',
      'AI Council',
      'Pixel Office',
    ]);

    // Search scenario presets
    fireEvent.change(input, { target: { value: 'Incident War Room' } });
    expect(screen.getByTestId('palette-item-scenario-incident-war-room')).toBeInTheDocument();
    expect(DEFAULT_SCENARIO_PRESETS.length).toBeGreaterThanOrEqual(5);
  });

  it('filters results when switching category filter pills', () => {
    render(
      React.createElement(CommandPalette, {
        isOpen: true,
        agents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onAction: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Scenarios/i }));
    expect(screen.getByTestId('palette-item-scenario-parallel-swarm')).toBeInTheDocument();
    expect(screen.queryByTestId('palette-item-agent-agent-root')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Views/i }));
    expect(screen.getByTestId('palette-item-view-economics')).toBeInTheDocument();
    expect(screen.queryByTestId('palette-item-scenario-parallel-swarm')).not.toBeInTheDocument();
  });

  it('supports ArrowDown, ArrowUp, Enter selection, and Escape dismissal', () => {
    const onSelectAgent = vi.fn();
    const onAction = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(CommandPalette, {
        isOpen: true,
        agents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onSelectAgent,
        onAction,
        onClose,
      }),
    );

    const input = screen.getByRole('combobox', { name: /command palette search/i });

    // First item is Atlas (index 0); ArrowDown moves to Nova (index 1); ArrowDown moves to Scout (index 2); ArrowUp moves back to Nova (index 1)
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onSelectAgent).toHaveBeenCalledWith('agent-parent');
    expect(onAction).toHaveBeenCalledWith('inspect-agent:agent-parent');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Escape closes without firing another action
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('toggles open and closed with global Ctrl+K and Cmd+K shortcuts', () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      React.createElement(CommandPalette, {
        isOpen: false,
        onOpen,
        onClose,
        onAction: vi.fn(),
      }),
    );

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(onOpen).toHaveBeenCalledTimes(1);

    rerender(
      React.createElement(CommandPalette, {
        isOpen: true,
        onOpen,
        onClose,
        onAction: vi.fn(),
      }),
    );

    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('executes all Quick Operator Actions and Theme switches cleanly', () => {
    const onBroadcastDirective = vi.fn();
    const onRestartStuckAgents = vi.fn();
    const onSwitchTheme = vi.fn();
    const onToggleDemoMode = vi.fn();
    const onExportReport = vi.fn();
    const onSelectView = vi.fn();
    const onSelectScenario = vi.fn();
    const onAction = vi.fn();

    const renderPalette = () =>
      render(
        React.createElement(CommandPalette, {
          isOpen: true,
          onBroadcastDirective,
          onRestartStuckAgents,
          onSwitchTheme,
          onToggleDemoMode,
          onExportReport,
          onSelectView,
          onSelectScenario,
          onAction,
          onClose: vi.fn(),
        }),
      );

    const { unmount } = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-operator-broadcast-directive'));
    expect(onBroadcastDirective).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('operator:broadcast-directive');
    unmount();

    const r2 = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-operator-restart-stuck'));
    expect(onRestartStuckAgents).toHaveBeenCalledTimes(1);
    r2.unmount();

    for (const theme of ['default', 'dark', 'cozy', 'cyberpunk'] as const) {
      const rt = renderPalette();
      fireEvent.click(screen.getByTestId(`palette-item-operator-theme-${theme}`));
      expect(onSwitchTheme).toHaveBeenCalledWith(theme);
      rt.unmount();
    }

    const r3 = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-operator-toggle-demo'));
    expect(onToggleDemoMode).toHaveBeenCalledTimes(1);
    r3.unmount();

    const r4 = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-operator-export-report'));
    expect(onExportReport).toHaveBeenCalledTimes(1);
    r4.unmount();

    const r5 = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-view-council'));
    expect(onSelectView).toHaveBeenCalledWith('council');
    r5.unmount();

    const r6 = renderPalette();
    fireEvent.click(screen.getByTestId('palette-item-scenario-parallel-swarm'));
    expect(onSelectScenario).toHaveBeenCalledWith('parallel-swarm');
    r6.unmount();
  });

  it('preserves backward compatibility with legacy customCommands props', () => {
    const onAction = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(CommandPalette, {
        isOpen: true,
        onClose,
        onAction,
        customCommands: [
          {
            id: 'legacy-cmd',
            label: 'Run Custom Diagnostic',
            icon: '🩺',
            action: 'custom:diagnostic',
            keywords: ['healthcheck'],
          },
        ],
      }),
    );

    const input = screen.getByRole('combobox', { name: /command palette search/i });
    fireEvent.change(input, { target: { value: 'healthcheck' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onAction).toHaveBeenCalledWith('custom:diagnostic');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 3. ShortcutHelp Component Tests
// ---------------------------------------------------------------------------

describe('ShortcutHelp Component', () => {
  it('renders multi-agent shortcuts, filters via search input, and triggers Command Palette CTA', () => {
    const onClose = vi.fn();
    const onOpenCommandPalette = vi.fn();

    render(
      React.createElement(ShortcutHelp, {
        isOpen: true,
        onClose,
        onOpenCommandPalette,
      }),
    );

    expect(
      screen.getByText(/Inspect selected agent & subtree lineage drawer/i),
    ).toBeInTheDocument();

    const filterInput = screen.getByLabelText(/Filter shortcuts/i);
    fireEvent.change(filterInput, { target: { value: 'Subagent Topology' } });
    expect(screen.getByText(/Go to Subagent Topology \/ DAG/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open Command Palette/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// 4. AgentSubtreeDrawer Component Tests
// ---------------------------------------------------------------------------

describe('AgentSubtreeDrawer Component', () => {
  it('renders full lineage breadcrumb (Root → Parent → Current Subagent) and jumps on click', () => {
    const onSelectAgent = vi.fn();

    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-leaf-1',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onSelectAgent,
      }),
    );

    const breadcrumb = screen.getByTestId('lineage-breadcrumb');
    expect(within(breadcrumb).getByTestId('lineage-node-agent-root')).toHaveTextContent('Atlas');
    expect(within(breadcrumb).getByTestId('lineage-node-agent-parent')).toHaveTextContent('Nova');
    expect(within(breadcrumb).getByTestId('lineage-node-agent-leaf-1')).toHaveTextContent('Scout');

    // Clicking Root Coordinator jumps inspector to root
    fireEvent.click(screen.getByTestId('lineage-node-agent-root'));
    expect(onSelectAgent).toHaveBeenCalledWith('agent-root');
  });

  it('renders clickable Child Subagents List with live status, tools, and token share bars', () => {
    const onSelectAgent = vi.fn();

    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-parent',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onSelectAgent,
      }),
    );

    const childList = screen.getByTestId('child-subagents-list');
    const scoutRow = within(childList).getByTestId('child-subagent-row-agent-leaf-1');
    const verifierRow = within(childList).getByTestId('child-subagent-row-agent-leaf-2');

    expect(scoutRow).toHaveTextContent('Scout');
    expect(scoutRow).toHaveTextContent('Researching');
    expect(scoutRow).toHaveTextContent('web_search');
    expect(scoutRow).toHaveTextContent('15.0k (75%)');

    expect(verifierRow).toHaveTextContent('Verifier');
    expect(verifierRow).toHaveTextContent('Debugging');
    expect(verifierRow).toHaveTextContent('vitest_runner');
    expect(verifierRow).toHaveTextContent('5.0k (25%)');

    expect(screen.getByTestId('subagent-token-share-agent-leaf-1')).toHaveStyle({ width: '75%' });
    expect(screen.getByTestId('subagent-token-share-agent-leaf-2')).toHaveStyle({ width: '25%' });

    fireEvent.click(verifierRow);
    expect(onSelectAgent).toHaveBeenCalledWith('agent-leaf-2');
  });

  it('displays live execution telemetry: toolName, toolPhase, statusSummary, lastMessagePreview, and policy pills', () => {
    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-leaf-1',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
      }),
    );

    expect(screen.getByTestId('inspector-status-summary')).toHaveTextContent(
      'Subagent running web_search (Running)',
    );
    expect(screen.getByTestId('inspector-active-tool')).toHaveTextContent('web_search');
    expect(screen.getByTestId('inspector-active-tool')).toHaveTextContent('running');
    expect(screen.getByTestId('inspector-last-message')).toHaveTextContent(
      'Found 6 relevant multi-agent trace specifications.',
    );
    expect(screen.getByTestId('pill-reasoning-level')).toHaveTextContent('Reasoning: xhigh');
    expect(screen.getByTestId('pill-thinking-level')).toHaveTextContent('Thinking: deep');
    expect(screen.getByTestId('pill-send-policy')).toHaveTextContent('Send Policy: allow');
  });

  it('displays Input vs Output token breakdown and Context Saturation progress gauge', () => {
    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-parent',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
      }),
    );

    // Nova has 20k input / 10k output (67% / 33%) and 112k / 128k context (88% critical)
    expect(screen.getByTestId('token-input-summary')).toHaveTextContent('Input: 20.0k (67%)');
    expect(screen.getByTestId('token-output-summary')).toHaveTextContent('Output: 10.0k (33%)');
    expect(screen.getByTestId('context-saturation-label')).toHaveTextContent(
      '112.0k / 128.0k (88%)',
    );
    expect(screen.getByRole('progressbar', { name: /Context saturation/i })).toHaveAttribute(
      'aria-valuenow',
      '88',
    );
  });

  it('filters taskHistory and sessionLog entries in real time with search query and tab switches', () => {
    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-leaf-1',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
      }),
    );

    const searchInput = screen.getByLabelText(/Search tasks and session logs/i);

    // Initially shows all 3 tasks (1 active + 2 history) and 3 log lines
    expect(screen.getByTestId('inspector-task-list')).toHaveTextContent(
      'Audit authentication middleware',
    );
    expect(screen.getByTestId('inspector-session-log')).toHaveTextContent('OpenClaw DAG protocol');

    // Filter to "WebSocket" -> matches only the failed task, and 0 session logs
    fireEvent.change(searchInput, { target: { value: 'WebSocket' } });
    expect(screen.getByTestId('inspector-task-list')).toHaveTextContent(
      'Validate WebSocket reconnect backoff',
    );
    expect(screen.getByTestId('inspector-task-list')).not.toHaveTextContent(
      'Audit authentication middleware',
    );
    expect(screen.getByTestId('inspector-session-log')).toHaveTextContent(
      'No matching session log entries',
    );

    // Switch to Logs tab only -> hides task list
    fireEvent.click(screen.getByRole('button', { name: /Logs \(0\)/i }));
    expect(screen.queryByTestId('inspector-task-list')).not.toBeInTheDocument();
  });

  it('wires Direct Controls: Open Direct Chat, Restart Session, Jump to Parent, and Jump to Child', () => {
    const onOpenChat = vi.fn();
    const onRestartSession = vi.fn();
    const onSelectAgent = vi.fn();

    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-parent',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onOpenChat,
        onRestartSession,
        onSelectAgent,
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: /Open Direct Chat/i }));
    expect(onOpenChat).toHaveBeenCalledWith('agent-parent');

    fireEvent.click(screen.getByRole('button', { name: /Restart Session/i }));
    expect(onRestartSession).toHaveBeenCalledWith('agent-parent');

    fireEvent.click(screen.getByRole('button', { name: /Jump to Parent/i }));
    expect(onSelectAgent).toHaveBeenCalledWith('agent-root');

    fireEvent.click(screen.getByRole('button', { name: /Jump to Child/i }));
    expect(onSelectAgent).toHaveBeenCalledWith('agent-leaf-1');
  });

  it('dispatches preset and custom Quick Nudge directives and shows confirmation', () => {
    const onSendNudge = vi.fn();

    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-leaf-1',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose: vi.fn(),
        onSendNudge,
      }),
    );

    // Preset quick nudge button
    fireEvent.click(screen.getByRole('button', { name: /Status & Blockers/i }));
    expect(onSendNudge).toHaveBeenCalledWith(
      'agent-leaf-1',
      expect.stringContaining('Report your exact current step'),
    );

    // Custom quick nudge input + Enter
    const nudgeInput = screen.getByLabelText(/Custom quick nudge directive/i);
    fireEvent.change(nudgeInput, { target: { value: 'Prioritize latency regression check' } });
    fireEvent.keyDown(nudgeInput, { key: 'Enter' });

    expect(onSendNudge).toHaveBeenCalledWith(
      'agent-leaf-1',
      'Prioritize latency regression check',
    );
    expect(screen.getByTestId('nudge-confirmation')).toHaveTextContent(
      'Prioritize latency regression check',
    );
  });

  it('closes drawer on Escape key and backdrop click', () => {
    const onClose = vi.fn();

    render(
      React.createElement(AgentSubtreeDrawer, {
        agentId: 'agent-root',
        allAgents: ALL_FIXTURE_AGENTS,
        agentStates: FIXTURE_STATES,
        onClose,
      }),
    );

    // Root coordinator has no parent -> Jump to Parent should be disabled
    expect(screen.getByRole('button', { name: /Jump to Parent/i })).toBeDisabled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('inspector-drawer-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
