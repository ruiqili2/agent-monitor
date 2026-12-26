// ============================================================================
// Office Choreography, Multi-Agent Beams & Interactive Inspector Test Suite
// ============================================================================

import { createElement } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type {
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentRuntime,
  OfficeState,
  OwnerConfig,
} from '@/lib/types';
import { gridToScreen } from '@/engine/isometric';
import { renderFrame } from '@/engine/canvas';
import { buildFurnitureLayout, createWalkGrid } from '@/office/layout';
import { getDeterministicPointInZone, ZONES_TEMPLATE } from '@/office/zones';
import { resolveZone } from '@/office/behaviors';
import {
  assignWorkstations,
  buildOfficeChoreography,
  deriveAgentHudPill,
  deriveDelegationBeams,
  filterChoreographedAgents,
  findAgentAtScreenPos,
  isSubagentActiveForBeam,
  resolveAgentHierarchy,
} from '@/office/choreography';
import OfficeCanvasInner from '@/components/office/OfficeCanvas';
import MiniOffice from '@/components/office/MiniOffice';
import OfficeControls from '@/components/office/OfficeControls';

// ---------------------------------------------------------------------------
// Test Fixtures & Helpers
// ---------------------------------------------------------------------------

const TEST_OWNER: OwnerConfig = {
  name: 'Commander',
  emoji: '👩‍✈️',
  avatar: 'boss',
};

function makeAgent(overrides: Partial<AgentConfig> & { id: string; name: string }): AgentConfig {
  return {
    emoji: '🤖',
    color: '#4FC3F7',
    avatar: 'glasses',
    ...overrides,
  };
}

function makeDashState(
  behavior: AgentBehavior,
  overrides: Partial<AgentDashboardState> = {},
): AgentDashboardState {
  return {
    behavior,
    officeState: 'working',
    currentTask: null,
    taskHistory: [],
    tokenUsage: [],
    totalTokens: 24_500,
    totalTasks: 4,
    lastActivity: Date.now(),
    sessionLog: [],
    uptime: 3600,
    ...overrides,
  };
}

function makeOfficeState(agents: AgentConfig[], defaultPos = { col: 4, row: 3 }): OfficeState {
  const runtimes: AgentRuntime[] = agents.map((a, idx) => {
    const deskIds = ['desk_0', 'desk_1', 'desk_2', 'desk_3', 'desk_4', 'desk_5'] as const;
    const deskZone = deskIds[idx] ?? 'desk_0';
    const pos = idx < 6 ? ZONES_TEMPLATE[deskZone].center : { ...defaultPos };
    return {
      id: a.id,
      currentState: 'working',
      pos: { ...pos },
      screenPos: gridToScreen(pos),
      direction: 's',
      anim: 'sit_typing',
      path: [],
      transitioning: false,
      deskZone,
    };
  });

  return {
    agents: runtimes,
    owner: { anim: 'sit_typing' },
    bubbles: [{ text: '🚀 Swarm active', ttl: 90, x: 500, y: 200 }],
    particles: [{ type: 'code', x: 500, y: 180, age: 10, maxAge: 60 }],
    tick: 42,
    autoMode: true,
    autoTimer: 0,
    dayNightPhase: 0.2,
  };
}

function createMockCanvasContext(): CanvasRenderingContext2D {
  const gradientMock = {
    addColorStop: vi.fn(),
  };
  return {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
    createLinearGradient: vi.fn(() => gradientMock),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
    imageSmoothingEnabled: false,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineDashOffset: 0,
    globalAlpha: 1,
    font: '10px monospace',
    textAlign: 'left',
    shadowColor: '#000000',
    shadowBlur: 0,
  } as unknown as CanvasRenderingContext2D;
}

// Mock Next.js Link cleanly for component tests
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    createElement('a', { href, ...rest }, children),
}));

describe('Pixel Office Subagent Choreography & Engine Upgrade', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => createMockCanvasContext() as unknown as RenderingContext,
    );
  });

  // -------------------------------------------------------------------------
  // 1. Hierarchy & Role Extraction
  // -------------------------------------------------------------------------

  it('extracts Coordinator, Subagent, and Standalone roles plus parent color & active counts', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'lead-1',
        name: 'Atlas',
        color: '#FF7043',
        subagentIds: ['sub-1', 'sub-2', 'sub-3'],
      }),
      makeAgent({
        id: 'sub-1',
        name: 'Scout',
        color: '#4FC3F7',
        isSubagent: true,
        parentId: 'lead-1',
        depth: 1,
      }),
      makeAgent({
        id: 'sub-2',
        name: 'Coder',
        color: '#66BB6A',
        isSubagent: true,
        parentId: 'lead-1',
        depth: 1,
      }),
      makeAgent({
        id: 'sub-3',
        name: 'Sleeper',
        color: '#AB47BC',
        isSubagent: true,
        parentId: 'lead-1',
        depth: 1,
      }),
      makeAgent({
        id: 'solo-1',
        name: 'Hermit',
        color: '#FFCA28',
      }),
    ];

    const states: Record<string, AgentDashboardState> = {
      'lead-1': makeDashState('working'),
      'sub-1': makeDashState('researching', { toolName: 'grep' }),
      'sub-2': makeDashState('reporting'),
      'sub-3': makeDashState('idle'),
      'solo-1': makeDashState('working'),
    };

    const hierarchy = resolveAgentHierarchy(agents, states);

    expect(hierarchy['lead-1'].isCoordinator).toBe(true);
    expect(hierarchy['lead-1'].isSubagent).toBe(false);
    expect(hierarchy['lead-1'].totalSubagentCount).toBe(3);
    expect(hierarchy['lead-1'].activeSubagentCount).toBe(2); // sub-1 + sub-2 active, sub-3 idle
    expect(hierarchy['lead-1'].subtreeAgentIds).toEqual(['lead-1', 'sub-1', 'sub-2', 'sub-3']);

    expect(hierarchy['sub-1'].isSubagent).toBe(true);
    expect(hierarchy['sub-1'].isCoordinator).toBe(false);
    expect(hierarchy['sub-1'].parentColor).toBe('#FF7043');
    expect(hierarchy['sub-1'].parentName).toBe('Atlas');

    expect(hierarchy['solo-1'].isCoordinator).toBe(false);
    expect(hierarchy['solo-1'].isSubagent).toBe(false);
  });

  it('infers multi-level subtrees (L0 -> L1 -> L2) even when only parentId is provided', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'root', name: 'Orchestrator', color: '#00E5FF' }),
      makeAgent({ id: 'mid', name: 'WaveLead', isSubagent: true, parentId: 'root', depth: 1 }),
      makeAgent({ id: 'leaf', name: 'WorkerBee', isSubagent: true, parentId: 'mid', depth: 2 }),
    ];

    const hierarchy = resolveAgentHierarchy(agents, {
      root: makeDashState('thinking'),
      mid: makeDashState('working'),
      leaf: makeDashState('working'),
    });

    expect(hierarchy.root.isCoordinator).toBe(true);
    expect(hierarchy.root.subagentIds).toContain('mid');
    expect(hierarchy.root.subtreeAgentIds).toEqual(['root', 'mid', 'leaf']);
    expect(hierarchy.leaf.depth).toBe(2);
    expect(hierarchy.leaf.subtreeAgentIds).toEqual(['root', 'mid', 'leaf']);
  });

  // -------------------------------------------------------------------------
  // 2. Overflow Station Assignment & Collision-Free Pixel Coordinates
  // -------------------------------------------------------------------------

  it('assigns <= 6 agents to desk_0..desk_5 and > 6 overflow agents to pods, library, consoles & whiteboards', () => {
    const agents: AgentConfig[] = [
      ...Array.from({ length: 4 }, (_, i) =>
        makeAgent({ id: `lead-${i}`, name: `Lead ${i}`, subagentIds: [`sub-${i}a`, `sub-${i}b`] }),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeAgent({
          id: `sub-${i}`,
          name: `Sub ${i}`,
          isSubagent: true,
          parentId: `lead-${i % 4}`,
          depth: 1,
        }),
      ),
    ];

    const states: Record<string, AgentDashboardState> = {
      'sub-2': makeDashState('researching', { toolName: 'grep' }),
      'sub-3': makeDashState('deploying', { toolName: 'bash' }),
      'sub-4': makeDashState('thinking'),
      'sub-5': makeDashState('working', { toolName: 'edit' }),
    };

    const workstations = assignWorkstations(agents, states);
    const values = Object.values(workstations);
    const primaryDesks = values.filter((w) => !w.isOverflow);
    const overflowStations = values.filter((w) => w.isOverflow);

    expect(primaryDesks).toHaveLength(6);
    expect(overflowStations).toHaveLength(8);

    const overflowKinds = new Set(overflowStations.map((w) => w.kind));
    expect(overflowKinds.has('library_table')).toBe(true);
    expect(overflowKinds.has('server_console')).toBe(true);
    expect(overflowKinds.has('whiteboard_station')).toBe(true);
    expect(overflowKinds.has('collab_pod')).toBe(true);
  });

  it('guarantees zero overlapping pixel coordinates across 16 agents when useOffice defaults overflow to desk_0', () => {
    const agents: AgentConfig[] = Array.from({ length: 16 }, (_, i) =>
      makeAgent({
        id: `agent-${i}`,
        name: `Agent ${i}`,
        isSubagent: i >= 3,
        parentId: i >= 3 ? `agent-${i % 3}` : null,
      }),
    );

    const states: Record<string, AgentDashboardState> = {};
    for (const a of agents) {
      states[a.id] = makeDashState('working', { toolName: 'edit' });
    }

    const officeState = makeOfficeState(agents, { col: 4, row: 3 }); // Overflow parked on desk_0
    const plan = buildOfficeChoreography(officeState, agents, states);

    const coords = plan.agents.map((ca) => `${ca.screenPos.x},${ca.screenPos.y}`);
    const uniqueCoords = new Set(coords);
    expect(uniqueCoords.size).toBe(agents.length);

    // Verify subagents get compact 0.88x scale and coordinators get 1.06x scale
    const coordAgent = plan.agents.find((a) => a.id === 'agent-0')!;
    const subAgent = plan.agents.find((a) => a.id === 'agent-7')!;
    expect(coordAgent.scale).toBeCloseTo(1.06);
    expect(subAgent.scale).toBeCloseTo(0.88);
    expect(subAgent.workstation.isOverflow).toBe(true);
    expect(subAgent.pos).not.toEqual({ col: 4, row: 3 });
  });

  it('guarantees zero overlapping pixel coordinates even for a 45-agent swarm', () => {
    const agents: AgentConfig[] = Array.from({ length: 45 }, (_, i) =>
      makeAgent({
        id: `swarm-${i}`,
        name: `Swarm ${i}`,
        isSubagent: i >= 5,
        parentId: i >= 5 ? `swarm-${i % 5}` : null,
      }),
    );
    const states: Record<string, AgentDashboardState> = Object.fromEntries(
      agents.map((a) => [a.id, makeDashState('working')]),
    );

    const officeState = makeOfficeState(agents);
    const plan = buildOfficeChoreography(officeState, agents, states);

    const pixelSet = new Set(plan.agents.map((a) => `${a.screenPos.x},${a.screenPos.y}`));
    expect(pixelSet.size).toBe(45);
  });

  it('de-collides 10 reporting subagents simultaneously converging on boss_office', () => {
    const lead = makeAgent({ id: 'lead', name: 'Lead', color: '#FFD54F' });
    const subs = Array.from({ length: 10 }, (_, i) =>
      makeAgent({
        id: `rep-${i}`,
        name: `Reporter ${i}`,
        isSubagent: true,
        parentId: 'lead',
      }),
    );
    const allAgents = [lead, ...subs];
    const officeState = makeOfficeState(allAgents);
    // Place all 10 subagents at the exact same boss_office center tile (14,3)
    officeState.agents.forEach((rt) => {
      if (rt.id.startsWith('rep-')) {
        rt.pos = { col: 14, row: 3 };
        rt.screenPos = gridToScreen(rt.pos);
        rt.transitioning = false;
      }
    });

    const states: Record<string, AgentDashboardState> = {
      lead: makeDashState('working'),
      ...Object.fromEntries(subs.map((s) => [s.id, makeDashState('reporting')])),
    };

    const plan = buildOfficeChoreography(officeState, allAgents, states);
    const subCoords = plan.agents
      .filter((a) => a.id.startsWith('rep-'))
      .map((a) => `${a.screenPos.x},${a.screenPos.y}`);

    expect(new Set(subCoords).size).toBe(10);
  });

  it('dynamically adds collaborative pod & library study furniture when agentCount > 6', () => {
    const baseFurniture = buildFurnitureLayout(4);
    const largeSwarmFurniture = buildFurnitureLayout(12);

    expect(largeSwarmFurniture.length).toBeGreaterThan(baseFurniture.length);
    expect(
      largeSwarmFurniture.some((f) => f.type === 'round_table' && f.col === 4 && f.row === 13),
    ).toBe(true);
    expect(
      largeSwarmFurniture.some((f) => f.type === 'long_table' && f.col === 14 && f.row === 15),
    ).toBe(true);
    expect(
      largeSwarmFurniture.some((f) => f.type === 'round_table' && f.col === 7 && f.row === 13),
    ).toBe(true);

    const grid = createWalkGrid(12);
    expect(grid[13][4]).toBe('furniture');
    expect(grid[13][3]).toBe('floor'); // Pod seat remains walkable!
  });

  it('supports deterministic zone slotting and overflow zone resolution', () => {
    const libZone = { id: 'library' as const, ...ZONES_TEMPLATE.library };
    const slot0 = getDeterministicPointInZone(libZone, 0);
    const slot1 = getDeterministicPointInZone(libZone, 1);
    expect(slot0).not.toEqual(slot1);
    expect(resolveZone('working', 'desk_0', { overflowZone: 'server_room' })).toBe('server_room');
    expect(resolveZone('researching', 'desk_0', { overflowZone: 'server_room' })).toBe('library');
  });

  // -------------------------------------------------------------------------
  // 3. Delegation & Report-Back Signal Beams
  // -------------------------------------------------------------------------

  it('derives outbound cyan/indigo delegation beams and inbound green/gold report-back beams', () => {
    const agents: AgentConfig[] = [
      makeAgent({
        id: 'coord',
        name: 'Coordinator',
        color: '#4FC3F7',
        subagentIds: ['s-work', 's-recv', 's-report', 's-idle'],
      }),
      makeAgent({ id: 's-work', name: 'Worker', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 's-recv', name: 'Receiver', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 's-report', name: 'Reporter', isSubagent: true, parentId: 'coord' }),
      makeAgent({ id: 's-idle', name: 'Idler', isSubagent: true, parentId: 'coord' }),
    ];

    const states: Record<string, AgentDashboardState> = {
      coord: makeDashState('working'),
      's-work': makeDashState('researching', { toolName: 'grep' }),
      's-recv': makeDashState('receiving_task'),
      's-report': makeDashState('reporting'),
      's-idle': makeDashState('coffee'),
    };

    const plan = buildOfficeChoreography(makeOfficeState(agents), agents, states, {
      showBeams: true,
    });

    // Only 3 active subagents should have beams; idle/coffee subagent has none
    expect(plan.beams).toHaveLength(3);

    const workBeam = plan.beams.find((b) => b.subagentId === 's-work')!;
    expect(workBeam.direction).toBe('outbound');
    expect(workBeam.fromAgentId).toBe('coord');
    expect(workBeam.toAgentId).toBe('s-work');
    expect(workBeam.primaryColor).toBe('#00E5FF');

    const recvBeam = plan.beams.find((b) => b.subagentId === 's-recv')!;
    expect(recvBeam.direction).toBe('outbound');
    expect(recvBeam.primaryColor).toBe('#651FFF');

    const reportBeam = plan.beams.find((b) => b.subagentId === 's-report')!;
    expect(reportBeam.direction).toBe('inbound');
    expect(reportBeam.fromAgentId).toBe('s-report');
    expect(reportBeam.toAgentId).toBe('coord');
    expect(reportBeam.primaryColor).toBe('#00E676');
    expect(reportBeam.secondaryColor).toBe('#FFD54F');

    // Disabling beams returns empty array
    expect(deriveDelegationBeams(plan.agents, false)).toHaveLength(0);
    expect(isSubagentActiveForBeam('sleeping')).toBe(false);
    expect(isSubagentActiveForBeam('thinking')).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 4. Live Tool & Status HUD Micro-Pills
  // -------------------------------------------------------------------------

  it('derives crisp HUD micro-pills for edit, grep, test, and coordinator subagent counts', () => {
    const coord = makeAgent({ id: 'c1', name: 'Lead', subagentIds: ['s1', 's2'] });
    const sub1 = makeAgent({ id: 's1', name: 'Sub1', isSubagent: true, parentId: 'c1' });
    const sub2 = makeAgent({ id: 's2', name: 'Sub2', isSubagent: true, parentId: 'c1' });

    const states: Record<string, AgentDashboardState> = {
      c1: makeDashState('thinking'),
      s1: makeDashState('working', { toolName: 'edit' }),
      s2: makeDashState('researching', { toolName: 'grep' }),
    };
    const hierarchy = resolveAgentHierarchy([coord, sub1, sub2], states);

    expect(deriveAgentHudPill(sub1, states.s1, hierarchy.s1).text).toBe('⚡ edit');
    expect(deriveAgentHudPill(sub2, states.s2, hierarchy.s2).text).toBe('🔍 grep');
    expect(deriveAgentHudPill(coord, states.c1, hierarchy.c1).text).toBe('⏳ sub×2');

    const testState = makeDashState('debugging', { toolName: 'vitest' });
    expect(deriveAgentHudPill(sub1, testState, hierarchy.s1).text).toBe('🧪 vitest');
  });

  // -------------------------------------------------------------------------
  // 5. Filtering & Screen Hit-Testing
  // -------------------------------------------------------------------------

  it('filters Coordinators Only and Active Subtree accurately', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'c1', name: 'Lead A', subagentIds: ['s1'] }),
      makeAgent({ id: 's1', name: 'Sub A1', isSubagent: true, parentId: 'c1' }),
      makeAgent({ id: 'c2', name: 'Lead B', subagentIds: ['s2'] }),
      makeAgent({ id: 's2', name: 'Sub B1', isSubagent: true, parentId: 'c2' }),
      makeAgent({ id: 'solo', name: 'Solo' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      c1: makeDashState('working'),
      s1: makeDashState('working'),
      c2: makeDashState('idle'),
      s2: makeDashState('idle'),
      solo: makeDashState('working'),
    };

    const basePlan = buildOfficeChoreography(makeOfficeState(agents), agents, states);

    const coordsOnly = filterChoreographedAgents(basePlan.agents, 'coordinators');
    expect(coordsOnly.filter((a) => a.visible).map((a) => a.id)).toEqual(['c1', 'c2']);

    // Active Subtree with selected agent 's2' isolates Lead B's tree (c2 + s2)
    const treeB = filterChoreographedAgents(basePlan.agents, 'active_subtree', 's2');
    expect(treeB.filter((a) => a.visible).map((a) => a.id)).toEqual(['c2', 's2']);

    // Active Subtree with no selection isolates currently active hierarchy (c1 + s1)
    const activeTrees = filterChoreographedAgents(basePlan.agents, 'active_subtree', null);
    expect(activeTrees.filter((a) => a.visible).map((a) => a.id)).toEqual(['c1', 's1']);
  });

  it('hit-tests agent sprites accurately on screen and skips hidden agents', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'c1', name: 'Lead A', subagentIds: ['s1'] }),
      makeAgent({ id: 's1', name: 'Sub A1', isSubagent: true, parentId: 'c1' }),
    ];
    const plan = buildOfficeChoreography(
      makeOfficeState(agents),
      agents,
      { c1: makeDashState('working'), s1: makeDashState('working') },
      { filterMode: 'coordinators' },
    );

    const leadAgent = plan.agents.find((a) => a.id === 'c1')!;
    const hiddenSub = plan.agents.find((a) => a.id === 's1')!;

    expect(
      findAgentAtScreenPos(plan.agents, leadAgent.screenPos.x, leadAgent.screenPos.y - 16)?.id,
    ).toBe('c1');
    expect(
      findAgentAtScreenPos(plan.agents, hiddenSub.screenPos.x, hiddenSub.screenPos.y - 16),
    ).toBeNull();
  });

  // -------------------------------------------------------------------------
  // 6. Canvas Engine Rendering Verification
  // -------------------------------------------------------------------------

  it('renders full frame with crowns, pip badges, subagent collars, beams & HUD pills onto 2D context', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'c1', name: 'CommanderLead', color: '#FF7043', subagentIds: ['s1', 's2'] }),
      makeAgent({ id: 's1', name: 'GrepSub', avatar: 'duckbot', isSubagent: true, parentId: 'c1' }),
      makeAgent({ id: 's2', name: 'ReportSub', avatar: 'wizard', isSubagent: true, parentId: 'c1' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      c1: makeDashState('working'),
      s1: makeDashState('researching', { toolName: 'grep' }),
      s2: makeDashState('reporting'),
    };
    const mockCtx = createMockCanvasContext();

    const plan = renderFrame(mockCtx, 1100, 620, makeOfficeState(agents), {
      agents,
      agentStates: states,
      owner: TEST_OWNER,
      connected: true,
      demoMode: false,
      selectedAgentId: 'c1',
      showBeams: true,
      showHudLabels: true,
    });

    expect(plan.beams).toHaveLength(2);
    expect(mockCtx.quadraticCurveTo).toHaveBeenCalled(); // Curved signal beams drawn
    expect(mockCtx.fillText).toHaveBeenCalledWith('×2', expect.any(Number), expect.any(Number)); // Coordinator pip badge
    expect(mockCtx.fillText).toHaveBeenCalledWith('🔍 grep', expect.any(Number), expect.any(Number)); // Floating tool HUD pill
  });

  // -------------------------------------------------------------------------
  // 7. React Component Rendering & Interactive HUD Card Tests
  // -------------------------------------------------------------------------

  it('renders OfficeCanvas overlay filter toggles and updates active states on click', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'c1', name: 'Atlas', subagentIds: ['s1'] }),
      makeAgent({ id: 's1', name: 'Scout', isSubagent: true, parentId: 'c1' }),
    ];
    const states = {
      c1: makeDashState('working'),
      s1: makeDashState('working', { toolName: 'edit' }),
    };
    const onFilterChange = vi.fn();
    const onToggleBeams = vi.fn();
    const onToggleHud = vi.fn();

    render(
      createElement(OfficeCanvasInner, {
        officeState: makeOfficeState(agents),
        agents,
        agentStates: states,
        owner: TEST_OWNER,
        onTick: vi.fn(),
        onFilterModeChange: onFilterChange,
        onToggleBeams,
        onToggleHudLabels: onToggleHud,
      }),
    );

    expect(screen.getByText(/All Agents \(2\)/)).toBeInTheDocument();
    const coordBtn = screen.getByText(/Coordinators Only \(1\)/);
    fireEvent.click(coordBtn);
    expect(onFilterChange).toHaveBeenCalledWith('coordinators');

    const beamsBtn = screen.getByText(/Delegation Beams/);
    fireEvent.click(beamsBtn);
    expect(onToggleBeams).toHaveBeenCalledWith(false);

    const hudBtn = screen.getByText(/Live Tool Labels/);
    fireEvent.click(hudBtn);
    expect(onToggleHud).toHaveBeenCalledWith(true);
  });

  it('opens the inline Agent & Subtree HUD Card when clicking an agent on OfficeCanvas and navigates parent/children', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'lead', name: 'NovaLead', emoji: '🌟', color: '#00E5FF', subagentIds: ['sub-a'] }),
      makeAgent({
        id: 'sub-a',
        name: 'PatchWorker',
        emoji: '🛠️',
        color: '#66BB6A',
        isSubagent: true,
        parentId: 'lead',
        depth: 1,
      }),
    ];
    const states: Record<string, AgentDashboardState> = {
      lead: makeDashState('thinking', {
        statusSummary: 'Coordinating Wave 1 implementation',
        contextTokens: 64_000,
        maxContextTokens: 128_000,
      }),
      'sub-a': makeDashState('working', {
        toolName: 'edit',
        toolPhase: 'Running',
        statusSummary: 'Subagent running edit (Running)',
        contextTokens: 32_000,
        maxContextTokens: 128_000,
      }),
    };

    const officeState = makeOfficeState(agents);
    const plan = buildOfficeChoreography(officeState, agents, states);
    const leadPos = plan.agents.find((a) => a.id === 'lead')!.screenPos;

    const onSelectAgent = vi.fn();
    render(
      createElement(OfficeCanvasInner, {
        officeState,
        agents,
        agentStates: states,
        owner: TEST_OWNER,
        onTick: vi.fn(),
        width: 1100,
        height: 620,
        onSelectAgent,
      }),
    );

    const canvas = screen.getByTestId('office-canvas');
    // Click directly on NovaLead's sprite coordinates
    fireEvent.click(canvas, { clientX: leadPos.x, clientY: leadPos.y - 18 });

    expect(onSelectAgent).toHaveBeenCalledWith('lead');
    const hudCard = screen.getByTestId('agent-subtree-hud-card');
    expect(hudCard).toBeInTheDocument();
    expect(screen.getByText('NovaLead')).toBeInTheDocument();
    expect(screen.getByText('Coordinating Wave 1 implementation')).toBeInTheDocument();
    expect(screen.getByText(/64\.0k \/ 128\.0k \(50%\)/)).toBeInTheDocument();

    // Navigate from Coordinator card -> Child Subagent ('PatchWorker')
    fireEvent.click(screen.getByText('PatchWorker'));
    expect(onSelectAgent).toHaveBeenCalledWith('sub-a');
    expect(screen.getByText('Parent Coordinator')).toBeInTheDocument();
    expect(screen.getByText(/Subagent running edit/)).toBeInTheDocument();

    // Navigate back to Parent Coordinator
    fireEvent.click(screen.getByText('NovaLead'));
    expect(onSelectAgent).toHaveBeenLastCalledWith('lead');
  });

  it('renders MiniOffice with backward-compatible required props and supports inline agent inspection', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'lead-m', name: 'MiniCoordinator', subagentIds: ['sub-m'] }),
      makeAgent({ id: 'sub-m', name: 'MiniSub', isSubagent: true, parentId: 'lead-m' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      'lead-m': makeDashState('working'),
      'sub-m': makeDashState('reporting'),
    };

    render(
      createElement(MiniOffice, {
        agents,
        agentStates: states,
        ownerConfig: TEST_OWNER,
        theme: 'cyberpunk',
      }),
    );

    expect(screen.getByText('Office')).toBeInTheDocument();
    expect(screen.getByText(/1 Lead · 🛰️ 1 Sub/)).toBeInTheDocument();
    expect(screen.getByText('Full View →')).toBeInTheDocument();

    // Click MiniCoordinator (scaled from 1100x620 -> 900x510 display dimensions)
    const plan = buildOfficeChoreography(makeOfficeState(agents), agents, states);
    const leadScreen = plan.agents.find((a) => a.id === 'lead-m')!.screenPos;
    const canvas = screen.getByTestId('office-canvas');
    fireEvent.click(canvas, {
      clientX: (leadScreen.x / 1100) * 900,
      clientY: ((leadScreen.y - 16) / 620) * 510,
    });

    expect(screen.getByTestId('agent-subtree-hud-card')).toBeInTheDocument();
    expect(screen.getByText('MiniCoordinator')).toBeInTheDocument();
  });

  it('renders OfficeControls with swarm telemetry, roster chips, and demo behavior buttons', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'c1', name: 'LeadOne', subagentIds: ['s1'] }),
      makeAgent({ id: 's1', name: 'SubOne', isSubagent: true, parentId: 'c1' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      c1: makeDashState('working'),
      s1: makeDashState('researching', { toolName: 'grep' }),
    };
    const onSetBehavior = vi.fn();
    const onSelectAgent = vi.fn();

    render(
      createElement(OfficeControls, {
        agents,
        agentStates: states,
        demoMode: true,
        onSetBehavior,
        onSelectAgent,
      }),
    );

    expect(screen.getByText(/2 Agents · 1 Lead · 1 Sub · 1 Active Links/)).toBeInTheDocument();

    // Select SubOne via roster chip
    fireEvent.click(screen.getByText('SubOne'));
    expect(onSelectAgent).toHaveBeenCalledWith('s1');

    // Expand controls and trigger 'Reporting' behavior
    fireEvent.click(screen.getByText(/Expand/));
    fireEvent.click(screen.getByText(/Reporting/));
    expect(onSetBehavior).toHaveBeenCalledWith('s1', 'reporting');
  });

  it('derives cascading multi-hop beams across L0 -> L1 -> L2 subagent chains', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'l0', name: 'RootCoord', subagentIds: ['l1'] }),
      makeAgent({ id: 'l1', name: 'MidAgent', isSubagent: true, parentId: 'l0', depth: 1, subagentIds: ['l2'] }),
      makeAgent({ id: 'l2', name: 'LeafWorker', isSubagent: true, parentId: 'l1', depth: 2 }),
    ];
    const states: Record<string, AgentDashboardState> = {
      l0: makeDashState('thinking'),
      l1: makeDashState('working'),
      l2: makeDashState('reporting'),
    };

    const plan = buildOfficeChoreography(makeOfficeState(agents), agents, states);
    expect(plan.beams).toHaveLength(2);
    expect(plan.beams.find((b) => b.subagentId === 'l1')?.direction).toBe('outbound');
    expect(plan.beams.find((b) => b.subagentId === 'l2')?.direction).toBe('inbound');
  });

  it('triggers onHoverAgent and renders hovered agent HUD tag even when showHudLabels is false', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'a1', name: 'HoverTarget' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      a1: makeDashState('working', { toolName: 'edit' }),
    };
    const officeState = makeOfficeState(agents);
    const pos = buildOfficeChoreography(officeState, agents, states).agents[0].screenPos;

    const onHoverAgent = vi.fn();
    render(
      createElement(OfficeCanvasInner, {
        officeState,
        agents,
        agentStates: states,
        owner: TEST_OWNER,
        onTick: vi.fn(),
        onHoverAgent,
        showHudLabels: false,
      }),
    );

    const canvas = screen.getByTestId('office-canvas');
    fireEvent.mouseMove(canvas, { clientX: pos.x, clientY: pos.y - 16 });
    expect(onHoverAgent).toHaveBeenCalledWith('a1');

    // Verify renderFrame draws HUD pill for hovered agent even with showHudLabels=false
    const mockCtx = createMockCanvasContext();
    renderFrame(mockCtx, 1100, 620, officeState, {
      agents,
      agentStates: states,
      owner: TEST_OWNER,
      connected: true,
      demoMode: false,
      hoveredAgentId: 'a1',
      showHudLabels: false,
    });
    expect(mockCtx.fillText).toHaveBeenCalledWith('⚡ edit', expect.any(Number), expect.any(Number));
  });

  it('supports Focus Subtree toggle, Chat callback, and closing the Agent & Subtree HUD Card', () => {
    const agents: AgentConfig[] = [
      makeAgent({ id: 'lead', name: 'AlphaLead', subagentIds: ['sub1'] }),
      makeAgent({ id: 'sub1', name: 'AlphaSub', isSubagent: true, parentId: 'lead' }),
    ];
    const states: Record<string, AgentDashboardState> = {
      lead: makeDashState('working'),
      sub1: makeDashState('working', { toolName: 'grep' }),
    };
    const onFilterModeChange = vi.fn();
    const onOpenChat = vi.fn();

    render(
      createElement(OfficeCanvasInner, {
        officeState: makeOfficeState(agents),
        agents,
        agentStates: states,
        owner: TEST_OWNER,
        onTick: vi.fn(),
        onFilterModeChange,
        onOpenChat,
      }),
    );

    const leadPos = buildOfficeChoreography(makeOfficeState(agents), agents, states).agents[0].screenPos;
    fireEvent.click(screen.getByTestId('office-canvas'), { clientX: leadPos.x, clientY: leadPos.y - 16 });

    expect(screen.getByTestId('agent-subtree-hud-card')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Focus Subtree'));
    expect(onFilterModeChange).toHaveBeenCalledWith('active_subtree');

    fireEvent.click(screen.getByText('💬 Chat'));
    expect(onOpenChat).toHaveBeenCalledWith('lead');

    fireEvent.click(screen.getByLabelText('Close agent inspector'));
    expect(screen.queryByTestId('agent-subtree-hud-card')).not.toBeInTheDocument();
  });
});
