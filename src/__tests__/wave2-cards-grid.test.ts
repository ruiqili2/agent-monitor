import React from 'react';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import type { AgentConfig, AgentDashboardState, SystemStats as SystemStatsType } from '@/lib/types';
import { Navbar } from '@/components/dashboard/Navbar';
import { AgentCard, deriveCardExecutionIntent } from '@/components/dashboard/AgentCard';
import {
  AgentGrid,
  buildAgentHierarchyTree,
  isAgentAttentionState,
} from '@/components/dashboard/AgentGrid';
import { SystemStats } from '@/components/dashboard/SystemStats';
import { AgentDetail } from '@/components/agent/AgentDetail';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: 'coord-1' }),
}));

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => null,
  ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function makeState(overrides: Partial<AgentDashboardState> = {}): AgentDashboardState {
  const now = Date.now();
  return {
    behavior: 'working',
    officeState: 'working',
    currentTask: {
      id: 'task-1',
      title: 'Implement Wave 2 UI',
      status: 'active',
      startedAt: now - 15_000,
      tokenUsage: 5_000,
    },
    taskHistory: [],
    tokenUsage: [{ timestamp: now, input: 16_000, output: 4_000, total: 20_000 }],
    inputTokens: 16_000,
    outputTokens: 4_000,
    totalTokens: 20_000,
    usageKnown: true,
    contextTokens: 40_000,
    maxContextTokens: 200_000,
    totalTasks: 3,
    lastActivity: now - 5_000,
    sessionLog: ['claude-sonnet-4', 'gateway'],
    toolName: null,
    toolPhase: null,
    statusSummary: undefined,
    uptime: 120_000,
    ...overrides,
  };
}

const COORDINATOR: AgentConfig = {
  id: 'coord-1',
  name: 'Commander',
  emoji: '🧭',
  color: '#4FC3F7',
  avatar: 'suit',
  model: 'claude-sonnet-4',
  modelProvider: 'anthropic',
  subagentIds: ['sub-l1-a', 'sub-l1-b'],
};

const SUBAGENT_L1_A: AgentConfig = {
  id: 'sub-l1-a',
  name: 'Builder',
  emoji: '🛠️',
  color: '#66BB6A',
  avatar: 'hoodie',
  model: 'gpt-5',
  modelProvider: 'openai',
  isSubagent: true,
  parentId: 'coord-1',
  rootId: 'coord-1',
  depth: 1,
  subagentIds: ['sub-l2-test'],
};

const SUBAGENT_L1_B: AgentConfig = {
  id: 'sub-l1-b',
  name: 'Researcher',
  emoji: '🔬',
  color: '#FFCA28',
  avatar: 'glasses',
  model: 'gemini-2.5-pro',
  modelProvider: 'google',
  isSubagent: true,
  parentId: 'coord-1',
  rootId: 'coord-1',
  depth: 1,
};

const SUBAGENT_L2_TEST: AgentConfig = {
  id: 'sub-l2-test',
  name: 'TestRunner',
  emoji: '🧪',
  color: '#AB47BC',
  avatar: 'robot',
  model: 'ollama/qwen2.5-coder',
  modelProvider: 'ollama',
  isSubagent: true,
  parentId: 'sub-l1-a',
  rootId: 'coord-1',
  depth: 2,
};

const STANDALONE_AGENT: AgentConfig = {
  id: 'solo-1',
  name: 'Sentinel',
  emoji: '🛡️',
  color: '#EF5350',
  avatar: 'wizard',
  model: 'claude-sonnet-4',
  modelProvider: 'anthropic',
};

const FLEET_AGENTS: AgentConfig[] = [
  COORDINATOR,
  SUBAGENT_L1_A,
  SUBAGENT_L1_B,
  SUBAGENT_L2_TEST,
  STANDALONE_AGENT,
];

const FLEET_STATES: Record<string, AgentDashboardState> = {
  'coord-1': makeState({
    behavior: 'meeting',
    officeState: 'meeting',
    toolName: null,
    inputTokens: 30_000,
    outputTokens: 8_000,
    totalTokens: 38_000,
    contextTokens: 50_000,
    maxContextTokens: 200_000,
  }),
  'sub-l1-a': makeState({
    behavior: 'working',
    toolName: 'edit',
    toolPhase: 'running',
    statusSummary: 'Editing src/api/route.ts',
    inputTokens: 20_000,
    outputTokens: 5_000,
    totalTokens: 25_000,
  }),
  'sub-l1-b': makeState({
    behavior: 'researching',
    toolName: 'mcp__github__search_code',
    toolPhase: 'running',
    inputTokens: 12_000,
    outputTokens: 3_000,
    totalTokens: 15_000,
  }),
  'sub-l2-test': makeState({
    behavior: 'debugging',
    toolName: 'bash',
    toolPhase: 'running',
    statusSummary: 'Running vitest',
    inputTokens: 8_000,
    outputTokens: 2_000,
    totalTokens: 10_000,
  }),
  'solo-1': makeState({
    behavior: 'panicking',
    officeState: 'idle',
    toolName: 'deploy_release',
    toolPhase: 'error',
    statusSummary: 'Deployment failed with exit code 1',
    contextTokens: 190_000,
    maxContextTokens: 200_000,
    totalTokens: 190_000,
  }),
};

// ---------------------------------------------------------------------------
// 1. Navbar V2 Tests
// ---------------------------------------------------------------------------

describe('Navbar V2', () => {
  it('rebrands to AgentMonitor with Multi-Agent Studio badge and all 3 core nav links', () => {
    render(
      React.createElement(Navbar, {
        connected: true,
        demoMode: false,
        onSettingsClick: vi.fn(),
      }),
    );

    expect(screen.getByTestId('navbar-brand')).toHaveTextContent('AgentMonitor');
    expect(screen.getByTestId('navbar-subtitle-badge')).toHaveTextContent('Multi-Agent Studio');
    expect(screen.queryByText('DuckBot')).not.toBeInTheDocument();

    const cmdLink = screen.getByTestId('nav-link-command-center');
    const officeLink = screen.getByTestId('nav-link-office');
    const councilLink = screen.getByTestId('nav-link-council');

    expect(cmdLink).toHaveAttribute('href', '/');
    expect(cmdLink).toHaveTextContent('Command Center');
    expect(officeLink).toHaveAttribute('href', '/office');
    expect(officeLink).toHaveTextContent('Pixel Office');
    expect(councilLink).toHaveAttribute('href', '/council');
    expect(councilLink).toHaveTextContent('AI Council');
  });

  it('renders Command Palette ⌘K / Ctrl+K button, Swarm Health pill, subagents badge, and simulation indicator', () => {
    const onOpenPalette = vi.fn();
    render(
      React.createElement(Navbar, {
        connected: true,
        demoMode: true,
        onSettingsClick: vi.fn(),
        onOpenCommandPalette: onOpenPalette,
        swarmHealthScore: 94.4,
        activeSubagentsCount: 3,
        autoSimulating: true,
      }),
    );

    const paletteBtn = screen.getByTestId('navbar-command-palette-trigger');
    expect(paletteBtn).toHaveTextContent('⌘K / Ctrl+K');
    fireEvent.click(paletteBtn);
    expect(onOpenPalette).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('navbar-swarm-health-pill')).toHaveTextContent('Swarm 94%');
    expect(screen.getByTestId('navbar-subagents-pill')).toHaveTextContent('3 subagents');
    expect(screen.getByTestId('navbar-simulating-pill')).toHaveTextContent('Simulating');
  });

  it('omits optional palette and health pills when optional props are not passed', () => {
    render(
      React.createElement(Navbar, {
        connected: false,
        demoMode: false,
        onSettingsClick: vi.fn(),
      }),
    );

    expect(screen.queryByTestId('navbar-command-palette-trigger')).not.toBeInTheDocument();
    expect(screen.queryByTestId('navbar-swarm-health-pill')).not.toBeInTheDocument();
    expect(screen.queryByTestId('navbar-simulating-pill')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// 2. AgentCard Semantic Intent, Hierarchy Pills, Context Health & Economics
// ---------------------------------------------------------------------------

describe('AgentCard Semantic Intent & Telemetry', () => {
  it('classifies and renders file editing intent ("Editing src/api/route.ts")', () => {
    render(
      React.createElement(AgentCard, {
        agent: SUBAGENT_L1_A,
        state: FLEET_STATES['sub-l1-a'],
        parentAgent: COORDINATOR,
        onChatClick: vi.fn(),
      }),
    );

    const badge = screen.getByTestId('live-intent-badge');
    expect(badge).toHaveAttribute('data-kind', 'code_editing');
    expect(badge).toHaveTextContent('Editing src/api/route.ts');
  });

  it('classifies and renders shell test execution ("Running vitest") and zero-cost local model pricing', () => {
    render(
      React.createElement(AgentCard, {
        agent: SUBAGENT_L2_TEST,
        state: FLEET_STATES['sub-l2-test'],
        parentAgent: SUBAGENT_L1_A,
        onChatClick: vi.fn(),
      }),
    );

    const badge = screen.getByTestId('live-intent-badge');
    expect(badge).toHaveAttribute('data-kind', 'testing');
    expect(badge).toHaveTextContent('Running vitest');
    expect(screen.getByTestId('role-pill-subagent')).toHaveTextContent('Subagent · L2');
    expect(screen.getByTestId('parent-lineage-badge')).toHaveTextContent('Builder');
    expect(screen.getByTestId('est-cost-pill')).toHaveTextContent('Est. $0.00 (local)');
  });

  it('classifies and renders Coordinator waiting on active subagents ("Waiting on 3 active subagents")', () => {
    const intent = deriveCardExecutionIntent(COORDINATOR, FLEET_STATES['coord-1'], 3);
    expect(intent.kind).toBe('waiting_subagents');
    expect(intent.headline).toBe('Waiting on 3 active subagents');

    render(
      React.createElement(AgentCard, {
        agent: COORDINATOR,
        state: FLEET_STATES['coord-1'],
        activeSubagentCount: 3,
        subagentCount: 3,
        onChatClick: vi.fn(),
      }),
    );

    expect(screen.getByTestId('live-intent-badge')).toHaveTextContent(
      'Waiting on 3 active subagents',
    );
    expect(screen.getByTestId('role-pill-coordinator')).toHaveTextContent(
      'Coordinator · 3 subagents (3 active)',
    );
  });

  it('classifies and renders MCP server tool calls ("MCP github · search_code")', () => {
    render(
      React.createElement(AgentCard, {
        agent: SUBAGENT_L1_B,
        state: FLEET_STATES['sub-l1-b'],
        parentAgent: COORDINATOR,
        onChatClick: vi.fn(),
      }),
    );

    const badge = screen.getByTestId('live-intent-badge');
    expect(badge).toHaveAttribute('data-kind', 'mcp_calling');
    expect(badge).toHaveTextContent('MCP github · search_code');
    expect(screen.getByTestId('intent-mcp-badge')).toHaveTextContent('MCP:github');
  });

  it('renders Context Window saturation tiers, Input/Output token split, and estimated USD cost', () => {
    render(
      React.createElement(AgentCard, {
        agent: STANDALONE_AGENT,
        state: makeState({
          contextTokens: 190_000,
          maxContextTokens: 200_000,
          inputTokens: 100_000,
          outputTokens: 20_000,
          totalTokens: 120_000,
        }),
        onChatClick: vi.fn(),
      }),
    );

    const ctxBar = screen.getByTestId('context-saturation-bar');
    expect(ctxBar).toHaveAttribute('data-status', 'critical_overflow');
    expect(ctxBar).toHaveTextContent('95%');
    expect(screen.getByTestId('context-compaction-badge')).toHaveTextContent('Compact now');

    const tokenCostRow = screen.getByTestId('token-cost-row');
    expect(tokenCostRow).toHaveTextContent('In 100.0K');
    expect(tokenCostRow).toHaveTextContent('Out 20.0K');
    // claude-sonnet-4: 100k * $3/1M ($0.30) + 20k * $15/1M ($0.30) = $0.600
    expect(screen.getByTestId('est-cost-pill')).toHaveTextContent('Est. $0.600');
  });

  it('invokes onInspectAgent for both the Inspect button and parent lineage badge', () => {
    const onInspect = vi.fn();
    render(
      React.createElement(AgentCard, {
        agent: SUBAGENT_L1_A,
        state: FLEET_STATES['sub-l1-a'],
        parentAgent: COORDINATOR,
        onChatClick: vi.fn(),
        onInspectAgent: onInspect,
      }),
    );

    fireEvent.click(screen.getByTestId('inspect-agent-btn'));
    expect(onInspect).toHaveBeenCalledWith('sub-l1-a');

    fireEvent.click(screen.getByTestId('parent-lineage-badge'));
    expect(onInspect).toHaveBeenCalledWith('coord-1');
  });
});

// ---------------------------------------------------------------------------
// 3. AgentGrid Subtree Hierarchy, Collapse, Filters, Search & Flat Mode Tests
// ---------------------------------------------------------------------------

describe('AgentGrid Hierarchy & Interactive Filtering', () => {
  it('builds cycle-safe multi-depth coordinator subtrees and standalone partitions', () => {
    const tree = buildAgentHierarchyTree(FLEET_AGENTS, FLEET_STATES);
    expect(tree.hasHierarchy).toBe(true);
    expect(tree.coordinatorRoots).toHaveLength(1);
    expect(tree.standaloneAgents).toHaveLength(1);

    const root = tree.coordinatorRoots[0];
    expect(root.agent.id).toBe('coord-1');
    expect(root.descendantCount).toBe(3); // sub-l1-a, sub-l1-b, sub-l2-test
    expect(root.activeSubagentCount).toBe(3);
    expect(root.subtreeTokens).toBe(38_000 + 25_000 + 15_000 + 10_000);

    // Cyclic safety check
    const cyclicA: AgentConfig = { ...COORDINATOR, id: 'cyc-a', parentId: 'cyc-b', subagentIds: ['cyc-b'] };
    const cyclicB: AgentConfig = { ...SUBAGENT_L1_A, id: 'cyc-b', parentId: 'cyc-a', subagentIds: ['cyc-a'] };
    const cyclicTree = buildAgentHierarchyTree([cyclicA, cyclicB], {});
    expect(cyclicTree.nodesById.size).toBe(2);
  });

  it('defaults to Subtree Hierarchy when subagents exist and renders Standalone section', () => {
    render(
      React.createElement(AgentGrid, {
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
      }),
    );

    expect(screen.getByTestId('layout-toggle-hierarchy')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('agent-grid-hierarchy')).toBeInTheDocument();
    expect(screen.getByTestId('subtree-children-coord-1')).toBeInTheDocument();
    expect(screen.getByTestId('subtree-children-sub-l1-a')).toBeInTheDocument();

    const standalone = screen.getByTestId('standalone-agents-section');
    expect(standalone).toHaveTextContent('Unattached / Standalone Agents (1)');
    expect(within(standalone).getByTestId('agent-card-solo-1')).toBeInTheDocument();
  });

  it('defaults to Flat Grid when no subagents exist in the fleet', () => {
    render(
      React.createElement(AgentGrid, {
        agents: [STANDALONE_AGENT],
        agentStates: { 'solo-1': FLEET_STATES['solo-1'] },
        onChatClick: vi.fn(),
      }),
    );

    expect(screen.getByTestId('layout-toggle-flat')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('agent-grid-flat')).toBeInTheDocument();
  });

  it('collapses and expands nested subtrees individually and via Collapse all / Expand all', () => {
    render(
      React.createElement(AgentGrid, {
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
      }),
    );

    expect(screen.getByTestId('agent-card-sub-l1-a')).toBeInTheDocument();
    expect(screen.getByTestId('agent-card-sub-l2-test')).toBeInTheDocument();

    // Collapse root coordinator subtree
    fireEvent.click(screen.getByTestId('toggle-subtree-coord-1'));
    expect(screen.getByTestId('agent-card-coord-1')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-sub-l1-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-sub-l2-test')).not.toBeInTheDocument();

    // Expand root coordinator subtree back
    fireEvent.click(screen.getByTestId('toggle-subtree-coord-1'));
    expect(screen.getByTestId('agent-card-sub-l1-a')).toBeInTheDocument();

    // Collapse all button
    fireEvent.click(screen.getByTestId('toggle-all-subtrees-btn'));
    expect(screen.queryByTestId('subtree-children-coord-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('toggle-all-subtrees-btn')).toHaveTextContent('Expand all');

    fireEvent.click(screen.getByTestId('toggle-all-subtrees-btn'));
    expect(screen.getByTestId('subtree-children-coord-1')).toBeInTheDocument();
  });

  it('toggles cleanly between Subtree Hierarchy and Flat Grid layout modes', () => {
    render(
      React.createElement(AgentGrid, {
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByTestId('layout-toggle-flat'));
    expect(screen.getByTestId('agent-grid-flat')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-grid-hierarchy')).not.toBeInTheDocument();
    expect(screen.getAllByTestId(/^agent-card-/)).toHaveLength(5);

    fireEvent.click(screen.getByTestId('layout-toggle-hierarchy'));
    expect(screen.getByTestId('agent-grid-hierarchy')).toBeInTheDocument();
  });

  it('filters sessions via quick filter pills (Coordinators, Subagents, Attention / Errors) and search', () => {
    expect(isAgentAttentionState(STANDALONE_AGENT, FLEET_STATES['solo-1'], 0)).toBe(true);

    render(
      React.createElement(AgentGrid, {
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
      }),
    );

    // Filter: Coordinators
    fireEvent.click(screen.getByTestId('grid-filter-coordinators'));
    expect(screen.getByTestId('agent-card-coord-1')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-sub-l1-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-solo-1')).not.toBeInTheDocument();

    // Filter: Subagents
    fireEvent.click(screen.getByTestId('grid-filter-subagents'));
    expect(screen.queryByTestId('agent-card-coord-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('agent-card-sub-l1-a')).toBeInTheDocument();
    expect(screen.getByTestId('agent-card-sub-l1-b')).toBeInTheDocument();
    expect(screen.getByTestId('agent-card-sub-l2-test')).toBeInTheDocument();

    // Filter: Attention / Errors
    fireEvent.click(screen.getByTestId('grid-filter-attention'));
    expect(screen.getByTestId('agent-card-solo-1')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-sub-l1-a')).not.toBeInTheDocument();

    // Reset back to All & search by semantic target
    fireEvent.click(screen.getByTestId('grid-filter-all'));
    const searchInput = screen.getByTestId('agent-grid-search');
    fireEvent.change(searchInput, { target: { value: 'route.ts' } });
    expect(screen.getByTestId('agent-card-sub-l1-a')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-card-sub-l1-b')).not.toBeInTheDocument();

    // Unmatched query -> Empty state + Reset filters
    fireEvent.change(searchInput, { target: { value: 'nonexistent-xyz-999' } });
    expect(screen.getByTestId('agent-grid-empty-filter')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Reset filters'));
    expect(screen.getAllByTestId(/^agent-card-/)).toHaveLength(5);
  });

  it('forwards onInspectAgent from AgentGrid down to nested AgentCards', () => {
    const onInspect = vi.fn();
    render(
      React.createElement(AgentGrid, {
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
        onInspectAgent: onInspect,
      }),
    );

    const card = screen.getByTestId('agent-card-sub-l2-test');
    fireEvent.click(within(card).getByTestId('inspect-agent-btn'));
    expect(onInspect).toHaveBeenCalledWith('sub-l2-test');
  });
});

// ---------------------------------------------------------------------------
// 4. SystemStats & AgentDetail Integration Tests
// ---------------------------------------------------------------------------

describe('SystemStats & AgentDetail Enrichments', () => {
  it('renders Main vs Subagent active ratio, parallel fan-out width, and prompt/output token split', () => {
    const stats: SystemStatsType = {
      totalAgents: 5,
      mainAgents: 2,
      subAgents: 3,
      activeAgents: 4,
      totalTokens: 278_000,
      totalTasks: 12,
      completedTasks: 8,
      failedTasks: 1,
      totalBroadcasts: 2,
      uptime: 300_000,
      connected: true,
    };

    render(
      React.createElement(SystemStats, {
        stats,
        agents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
      }),
    );

    expect(screen.getByTestId('stats-main-sub-ratio')).toHaveTextContent('1/2P · 3/3S');
    expect(screen.getByTestId('stats-fanout-indicator')).toHaveTextContent('2x width');
    expect(screen.getByTestId('stats-token-split')).toHaveTextContent('%');
  });

  it('enriches AgentDetail with expanded LiveIntentBadge, lineage links, and ContextWindowRadar', () => {
    render(
      React.createElement(AgentDetail, {
        agent: SUBAGENT_L1_A,
        state: FLEET_STATES['sub-l1-a'],
        allAgents: FLEET_AGENTS,
        agentStates: FLEET_STATES,
        onChatClick: vi.fn(),
      }),
    );

    const badge = screen.getByTestId('live-intent-badge');
    expect(badge).toHaveAttribute('data-mode', 'expanded');
    expect(badge).toHaveTextContent('Editing src/api/route.ts');

    // Ancestor link to Commander & child link to TestRunner
    const ancestorLink = screen.getByTestId('lineage-link-coord-1');
    expect(ancestorLink).toHaveAttribute('href', '/agent/coord-1');

    const childLink = screen.getByTestId('child-subagent-link-sub-l2-test');
    expect(childLink).toHaveAttribute('href', '/agent/sub-l2-test');

    // Scoped ContextWindowRadar section
    expect(screen.getByRole('region', { name: 'Context Window Radar' })).toBeInTheDocument();
  });
});
