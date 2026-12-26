// ============================================================================
// Office Choreography — Multi-Agent & Subagent Swarm Layout, Beams & HUD Logic
// ============================================================================

import type {
  AgentBehavior,
  AgentConfig,
  AgentDashboardState,
  AgentRuntime,
  AgentState,
  GridPos,
  OfficeState,
  ScreenPos,
  ZoneId,
} from '@/lib/types';
import { gridToScreen } from '@/engine/isometric';
import { BEHAVIOR_MAP, resolveZone } from './behaviors';
import { ZONES_TEMPLATE } from './zones';

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type OfficeFilterMode = 'all' | 'coordinators' | 'active_subtree';

export type WorkstationKind =
  | 'desk'
  | 'collab_pod'
  | 'library_table'
  | 'server_console'
  | 'whiteboard_station';

export interface WorkstationAssignment {
  agentId: string;
  kind: WorkstationKind;
  stationId: string;
  label: string;
  emoji: string;
  zoneId: ZoneId;
  pos: GridPos;
  isOverflow: boolean;
}

export interface AgentHierarchyNode {
  agentId: string;
  isCoordinator: boolean;
  isSubagent: boolean;
  parentId: string | null;
  rootId: string | null;
  parentColor: string | null;
  parentName: string | null;
  subagentIds: string[];
  activeSubagentIds: string[];
  activeSubagentCount: number;
  totalSubagentCount: number;
  depth: number;
  subtreeAgentIds: string[];
}

export interface HudMicroPill {
  icon: string;
  label: string;
  text: string;
  color: string;
  bgColor: string;
  isToolActive: boolean;
}

export type BeamDirection = 'outbound' | 'inbound';

export interface DelegationBeam {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  coordinatorId: string;
  subagentId: string;
  from: ScreenPos;
  to: ScreenPos;
  direction: BeamDirection;
  subagentBehavior: AgentBehavior;
  primaryColor: string;
  secondaryColor: string;
  intensity: number;
  label: string;
}

export interface ChoreographedAgent {
  id: string;
  agent: AgentConfig;
  runtime: AgentRuntime;
  behavior: AgentBehavior;
  pos: GridPos;
  screenPos: ScreenPos;
  scale: number;
  workstation: WorkstationAssignment;
  hierarchy: AgentHierarchyNode;
  hudPill: HudMicroPill;
  visible: boolean;
  dimmed: boolean;
  isSelected: boolean;
  isHovered: boolean;
}

export interface OfficeChoreographyOptions {
  filterMode?: OfficeFilterMode;
  selectedAgentId?: string | null;
  hoveredAgentId?: string | null;
  showBeams?: boolean;
  showHudLabels?: boolean;
}

export interface OfficeChoreographyPlan {
  agents: ChoreographedAgent[];
  visibleAgents: ChoreographedAgent[];
  beams: DelegationBeam[];
  hierarchy: Record<string, AgentHierarchyNode>;
  workstations: Record<string, WorkstationAssignment>;
  summary: {
    totalCount: number;
    coordinatorCount: number;
    subagentCount: number;
    activeBeamCount: number;
    overflowCount: number;
  };
}

// ---------------------------------------------------------------------------
// Station Catalog (Primary Desks + Overflow Collaborative Stations)
// ---------------------------------------------------------------------------

const PRIMARY_DESK_IDS: ZoneId[] = [
  'desk_0',
  'desk_1',
  'desk_2',
  'desk_3',
  'desk_4',
  'desk_5',
];

interface OverflowStationDef {
  stationId: string;
  kind: Exclude<WorkstationKind, 'desk'>;
  label: string;
  emoji: string;
  zoneId: ZoneId;
  pos: GridPos;
}

/**
 * Curated walkable overflow stations distributed across Collaborative Pods,
 * Library Research Tables, Server Room Consoles, and Whiteboard Stations.
 * None collide with walls or solid furniture tiles in layout.ts.
 */
export const OVERFLOW_STATIONS: OverflowStationDef[] = [
  // Collaborative Pod Alpha (lower-left hub around table at 4,13)
  { stationId: 'pod_a_w', kind: 'collab_pod', label: 'Collab Pod A1', emoji: '🫧', zoneId: 'lounge', pos: { col: 3, row: 13 } },
  { stationId: 'pod_a_e', kind: 'collab_pod', label: 'Collab Pod A2', emoji: '🫧', zoneId: 'lounge', pos: { col: 5, row: 13 } },
  { stationId: 'pod_a_n', kind: 'collab_pod', label: 'Collab Pod A3', emoji: '🫧', zoneId: 'lounge', pos: { col: 4, row: 12 } },
  { stationId: 'pod_a_s', kind: 'collab_pod', label: 'Collab Pod A4', emoji: '🫧', zoneId: 'lounge', pos: { col: 4, row: 14 } },

  // Library Research Table (commons around 14,15 and bookshelves at 10,14..16)
  { stationId: 'lib_t_1', kind: 'library_table', label: 'Library Table 1', emoji: '📚', zoneId: 'library', pos: { col: 13, row: 15 } },
  { stationId: 'lib_t_2', kind: 'library_table', label: 'Library Table 2', emoji: '📚', zoneId: 'library', pos: { col: 15, row: 15 } },
  { stationId: 'lib_t_3', kind: 'library_table', label: 'Library Table 3', emoji: '📚', zoneId: 'library', pos: { col: 14, row: 14 } },
  { stationId: 'lib_t_4', kind: 'library_table', label: 'Library Table 4', emoji: '📚', zoneId: 'library', pos: { col: 14, row: 16 } },

  // Whiteboard War-Room Stations (around whiteboard at 10,12)
  { stationId: 'wb_1', kind: 'whiteboard_station', label: 'Whiteboard W1', emoji: '📝', zoneId: 'whiteboard', pos: { col: 9, row: 12 } },
  { stationId: 'wb_2', kind: 'whiteboard_station', label: 'Whiteboard W2', emoji: '📝', zoneId: 'whiteboard', pos: { col: 11, row: 12 } },
  { stationId: 'wb_3', kind: 'whiteboard_station', label: 'Whiteboard W3', emoji: '📝', zoneId: 'whiteboard', pos: { col: 10, row: 11 } },
  { stationId: 'wb_4', kind: 'whiteboard_station', label: 'Whiteboard W4', emoji: '📝', zoneId: 'whiteboard', pos: { col: 10, row: 13 } },

  // Server Room Consoles (between server racks at 19,8 / 21,8 / 19,10)
  { stationId: 'srv_1', kind: 'server_console', label: 'Server Console 1', emoji: '🖧', zoneId: 'server_room', pos: { col: 20, row: 9 } },
  { stationId: 'srv_2', kind: 'server_console', label: 'Server Console 2', emoji: '🖧', zoneId: 'server_room', pos: { col: 21, row: 9 } },
  { stationId: 'srv_3', kind: 'server_console', label: 'Server Console 3', emoji: '🖧', zoneId: 'server_room', pos: { col: 18, row: 9 } },
  { stationId: 'srv_4', kind: 'server_console', label: 'Server Console 4', emoji: '🖧', zoneId: 'server_room', pos: { col: 22, row: 9 } },

  // Collaborative Pod Beta (around table at 7,13)
  { stationId: 'pod_b_w', kind: 'collab_pod', label: 'Collab Pod B1', emoji: '🫧', zoneId: 'lounge', pos: { col: 6, row: 13 } },
  { stationId: 'pod_b_e', kind: 'collab_pod', label: 'Collab Pod B2', emoji: '🫧', zoneId: 'lounge', pos: { col: 8, row: 13 } },
  { stationId: 'pod_b_n', kind: 'collab_pod', label: 'Collab Pod B3', emoji: '🫧', zoneId: 'lounge', pos: { col: 7, row: 12 } },
  { stationId: 'pod_b_s', kind: 'collab_pod', label: 'Collab Pod B4', emoji: '🫧', zoneId: 'lounge', pos: { col: 7, row: 14 } },

  // Extended Library & Whiteboard Alcoves
  { stationId: 'lib_t_5', kind: 'library_table', label: 'Library Table 5', emoji: '📚', zoneId: 'library', pos: { col: 12, row: 15 } },
  { stationId: 'lib_t_6', kind: 'library_table', label: 'Library Table 6', emoji: '📚', zoneId: 'library', pos: { col: 13, row: 14 } },
  { stationId: 'lib_t_7', kind: 'library_table', label: 'Library Table 7', emoji: '📚', zoneId: 'library', pos: { col: 15, row: 16 } },
  { stationId: 'wb_5', kind: 'whiteboard_station', label: 'Whiteboard W5', emoji: '📝', zoneId: 'whiteboard', pos: { col: 12, row: 12 } },
  { stationId: 'srv_5', kind: 'server_console', label: 'Server Console 5', emoji: '🖧', zoneId: 'server_room', pos: { col: 20, row: 8 } },
  { stationId: 'srv_6', kind: 'server_console', label: 'Server Console 6', emoji: '🖧', zoneId: 'server_room', pos: { col: 21, row: 10 } },
  { stationId: 'pod_c_1', kind: 'collab_pod', label: 'Collab Pod C1', emoji: '🫧', zoneId: 'lounge', pos: { col: 3, row: 15 } },
  { stationId: 'pod_c_2', kind: 'collab_pod', label: 'Collab Pod C2', emoji: '🫧', zoneId: 'lounge', pos: { col: 6, row: 15 } },
  { stationId: 'pod_c_3', kind: 'collab_pod', label: 'Collab Pod C3', emoji: '🫧', zoneId: 'lounge', pos: { col: 8, row: 15 } },
  { stationId: 'lib_t_8', kind: 'library_table', label: 'Library Table 8', emoji: '📚', zoneId: 'library', pos: { col: 16, row: 15 } },
];

/** Solid furniture & owner positions that zone slot spreading must avoid */
const BLOCKED_OCCUPANCY_TILES = new Set<string>([
  // Desks
  '3,3', '3,6', '3,9', '7,3', '7,6', '7,9',
  // Collaborative pod & library tables
  '4,13', '7,13', '14,15',
  // Boss desk + owner seat + window + plant
  '14,2', '14,3', '13,1', '16,1',
  // Meeting room table + whiteboard
  '14,7', '16,6',
  // Break room appliances
  '20,2', '22,2', '20,4', '21,3', '19,4',
  // Whiteboard & library shelves
  '10,12', '10,14', '10,16',
  // Lounge sofa & plant
  '20,13', '20,14', '22,12',
  // Server racks
  '19,8', '21,8', '19,10',
  // Scattered plants/decorations
  '2,17', '6,1', '10,1', '10,3', '10,9', '3,1', '7,1',
]);

// ---------------------------------------------------------------------------
// Behavior & Beam Classification Helpers
// ---------------------------------------------------------------------------

const ACTIVE_BEAM_BEHAVIORS = new Set<AgentBehavior>([
  'working',
  'researching',
  'thinking',
  'receiving_task',
  'reporting',
  'debugging',
  'deploying',
]);

export function isSubagentActiveForBeam(behavior: AgentBehavior): boolean {
  return ACTIVE_BEAM_BEHAVIORS.has(behavior);
}

function inferBehaviorFromRuntimeState(state?: AgentState): AgentBehavior {
  switch (state) {
    case 'working':
      return 'working';
    case 'thinking':
      return 'thinking';
    case 'researching':
      return 'researching';
    case 'meeting':
      return 'meeting';
    case 'deploying':
      return 'deploying';
    case 'receiving_task':
      return 'receiving_task';
    case 'reporting':
      return 'reporting';
    case 'resting':
      return 'sleeping';
    default:
      return 'idle';
  }
}

export function resolveEffectiveBehavior(
  agentId: string,
  agentStates?: Record<string, AgentDashboardState>,
  runtime?: AgentRuntime,
): AgentBehavior {
  const explicit = agentStates?.[agentId]?.behavior;
  if (explicit) return explicit;
  return inferBehaviorFromRuntimeState(runtime?.currentState);
}

// ---------------------------------------------------------------------------
// Hierarchy Resolution (Coordinators, Subagents, Depth & Subtrees)
// ---------------------------------------------------------------------------

export function resolveAgentHierarchy(
  agents: AgentConfig[],
  agentStates?: Record<string, AgentDashboardState>,
  runtimes?: AgentRuntime[],
): Record<string, AgentHierarchyNode> {
  const agentMap = new Map<string, AgentConfig>();
  for (const a of agents) {
    agentMap.set(a.id, a);
  }

  const runtimeMap = new Map<string, AgentRuntime>();
  if (runtimes) {
    for (const r of runtimes) {
      runtimeMap.set(r.id, r);
    }
  }

  // Build bidirectional parent <-> children links
  const childrenMap = new Map<string, Set<string>>();
  const parentMap = new Map<string, string | null>();

  for (const a of agents) {
    childrenMap.set(a.id, new Set<string>());
  }

  // Pass 1: explicit subagentIds from coordinator configs
  for (const a of agents) {
    if (Array.isArray(a.subagentIds)) {
      for (const childId of a.subagentIds) {
        if (childId && childId !== a.id && agentMap.has(childId)) {
          childrenMap.get(a.id)!.add(childId);
          if (!parentMap.has(childId)) {
            parentMap.set(childId, a.id);
          }
        }
      }
    }
  }

  // Pass 2: explicit parentId (or rootId fallback) from subagent configs
  for (const a of agents) {
    const candidateParent =
      (a.parentId && agentMap.has(a.parentId) ? a.parentId : null) ??
      (a.isSubagent && a.rootId && a.rootId !== a.id && agentMap.has(a.rootId) ? a.rootId : null);

    if (candidateParent && candidateParent !== a.id) {
      parentMap.set(a.id, candidateParent);
      childrenMap.get(candidateParent)?.add(a.id);
    } else if (!parentMap.has(a.id)) {
      parentMap.set(a.id, a.parentId ?? null);
    }
  }

  // Helper to find root ancestor in present agents
  const findRootId = (id: string): string => {
    const visited = new Set<string>([id]);
    let curr = id;
    while (true) {
      const p = parentMap.get(curr);
      if (!p || !agentMap.has(p) || visited.has(p)) break;
      visited.add(p);
      curr = p;
    }
    return curr;
  };

  // Helper to collect full subtree starting from any node
  const collectDescendants = (startId: string): string[] => {
    const result: string[] = [];
    const visited = new Set<string>([startId]);
    const queue: string[] = [startId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      result.push(curr);
      const kids = childrenMap.get(curr);
      if (!kids) continue;
      for (const k of kids) {
        if (!visited.has(k)) {
          visited.add(k);
          queue.push(k);
        }
      }
    }
    return result;
  };

  const hierarchy: Record<string, AgentHierarchyNode> = {};

  for (const a of agents) {
    const parentId = parentMap.get(a.id) ?? null;
    const parentAgent = parentId ? agentMap.get(parentId) : undefined;
    const directChildren = Array.from(childrenMap.get(a.id) ?? []);
    // Also preserve raw subagentIds count when child sessions aren't all materialized yet
    const externalSubIds = (a.subagentIds ?? []).filter(
      (id) => id && id !== a.id && !directChildren.includes(id),
    );
    const allChildIds = [...directChildren, ...externalSubIds];

    const isSubagent = Boolean(
      a.isSubagent ||
      (typeof a.depth === 'number' && a.depth > 0) ||
      (parentId && parentId !== a.id),
    );
    const isCoordinator = !isSubagent && allChildIds.length > 0;

    // Calculate depth cleanly
    let computedDepth = typeof a.depth === 'number' ? a.depth : isSubagent ? 1 : 0;
    if (isSubagent && computedDepth === 0) {
      computedDepth = 1;
    }

    const activeSubagentIds = directChildren.filter((cid) => {
      const beh = resolveEffectiveBehavior(cid, agentStates, runtimeMap.get(cid));
      return isSubagentActiveForBeam(beh) || beh === 'meeting';
    });

    const rootNodeId = findRootId(a.id);
    const subtreeAgentIds = collectDescendants(rootNodeId);

    hierarchy[a.id] = {
      agentId: a.id,
      isCoordinator,
      isSubagent,
      parentId,
      rootId: a.rootId ?? (rootNodeId !== a.id ? rootNodeId : null),
      parentColor: parentAgent?.color ?? (isSubagent ? a.color : null),
      parentName: parentAgent?.name ?? null,
      subagentIds: allChildIds,
      activeSubagentIds,
      activeSubagentCount: activeSubagentIds.length,
      totalSubagentCount: allChildIds.length,
      depth: computedDepth,
      subtreeAgentIds,
    };
  }

  return hierarchy;
}

// ---------------------------------------------------------------------------
// Dynamic Workstation Assignment (6 Primary Desks + Overflow Swarm Stations)
// ---------------------------------------------------------------------------

function preferredStationKind(
  agent: AgentConfig,
  dashState?: AgentDashboardState,
): Exclude<WorkstationKind, 'desk'> | null {
  const behavior = dashState?.behavior;
  const tool = (dashState?.toolName ?? '').toLowerCase();

  if (behavior === 'researching' || tool.includes('search') || tool.includes('grep') || tool.includes('read')) {
    return 'library_table';
  }
  if (behavior === 'deploying' || behavior === 'debugging' || tool.includes('test') || tool.includes('bash') || tool.includes('exec')) {
    return 'server_console';
  }
  if (behavior === 'thinking' || behavior === 'meeting' || tool.includes('plan')) {
    return 'whiteboard_station';
  }
  if (agent.isSubagent) {
    return 'collab_pod';
  }
  return null;
}

export function assignWorkstations(
  agents: AgentConfig[],
  agentStates?: Record<string, AgentDashboardState>,
): Record<string, WorkstationAssignment> {
  const assignments: Record<string, WorkstationAssignment> = {};
  if (agents.length === 0) return assignments;

  // When <= 6 agents, preserve exact index -> desk_0..desk_5 compatibility.
  // When > 6 agents, prioritize lead/non-subagent agents for desk_0..desk_5,
  // and assign overflow agents/subagents across pods, library, server consoles & whiteboards.
  let deskCandidates: AgentConfig[];
  let overflowCandidates: AgentConfig[];

  if (agents.length <= PRIMARY_DESK_IDS.length) {
    deskCandidates = agents;
    overflowCandidates = [];
  } else {
    const mainAgents = agents.filter((a) => !a.isSubagent && !a.parentId && !(a.depth && a.depth > 0));
    const subAgents = agents.filter((a) => !mainAgents.includes(a));
    const ordered = [...mainAgents, ...subAgents];
    deskCandidates = ordered.slice(0, PRIMARY_DESK_IDS.length);
    overflowCandidates = ordered.slice(PRIMARY_DESK_IDS.length);
  }

  deskCandidates.forEach((agent, idx) => {
    const zoneId = PRIMARY_DESK_IDS[idx];
    const tmpl = ZONES_TEMPLATE[zoneId];
    assignments[agent.id] = {
      agentId: agent.id,
      kind: 'desk',
      stationId: zoneId,
      label: `${agent.name}'s Desk`,
      emoji: '🖥️',
      zoneId,
      pos: { ...tmpl.center },
      isOverflow: false,
    };
  });

  const usedStationIndices = new Set<number>();

  overflowCandidates.forEach((agent, overflowIdx) => {
    const dashState = agentStates?.[agent.id];
    const preferred = preferredStationKind(agent, dashState);

    let chosenIdx = -1;
    if (preferred) {
      chosenIdx = OVERFLOW_STATIONS.findIndex(
        (st, idx) => !usedStationIndices.has(idx) && st.kind === preferred,
      );
    }
    if (chosenIdx === -1) {
      chosenIdx = OVERFLOW_STATIONS.findIndex((_, idx) => !usedStationIndices.has(idx));
    }

    if (chosenIdx !== -1) {
      usedStationIndices.add(chosenIdx);
      const st = OVERFLOW_STATIONS[chosenIdx];
      assignments[agent.id] = {
        agentId: agent.id,
        kind: st.kind,
        stationId: st.stationId,
        label: st.label,
        emoji: st.emoji,
        zoneId: st.zoneId,
        pos: { ...st.pos },
        isOverflow: true,
      };
    } else {
      // Beyond 36 total agents: cycle stations with deterministic station IDs;
      // buildOfficeChoreography guarantees unique pixel coordinates via ring offsets.
      const base = OVERFLOW_STATIONS[overflowIdx % OVERFLOW_STATIONS.length];
      const tier = Math.floor(overflowIdx / OVERFLOW_STATIONS.length) + 1;
      assignments[agent.id] = {
        agentId: agent.id,
        kind: base.kind,
        stationId: `${base.stationId}_t${tier}`,
        label: `${base.label} #${tier + 1}`,
        emoji: base.emoji,
        zoneId: base.zoneId,
        pos: { ...base.pos },
        isOverflow: true,
      };
    }
  });

  return assignments;
}

// ---------------------------------------------------------------------------
// Live Tool / Status HUD Micro-Pill Derivation
// ---------------------------------------------------------------------------

function extractToolFromSummary(summary?: string): string | null {
  if (!summary) return null;
  const match = summary.match(/running\s+([a-zA-Z0-9_:.-]+)/i);
  return match ? match[1] : null;
}

function shortenToolName(raw: string): string {
  const stripped = raw
    .replace(/^(mcp__|github-mcp-server-|default_api:)/i, '')
    .replace(/_tool$/i, '');
  return stripped.length > 10 ? stripped.slice(0, 10) : stripped;
}

export function deriveAgentHudPill(
  agent: AgentConfig,
  dashState: AgentDashboardState | undefined,
  hierarchy: AgentHierarchyNode,
  fallbackState?: AgentState,
): HudMicroPill {
  const rawTool = dashState?.toolName || extractToolFromSummary(dashState?.statusSummary);
  if (rawTool) {
    const short = shortenToolName(rawTool);
    const lower = short.toLowerCase();

    if (lower.includes('grep') || lower.includes('search') || lower.includes('glob') || lower.includes('find') || lower.includes('fetch')) {
      return {
        icon: '🔍',
        label: short,
        text: `🔍 ${short}`,
        color: '#4FC3F7',
        bgColor: 'rgba(13, 35, 58, 0.92)',
        isToolActive: true,
      };
    }
    if (lower.includes('test') || lower.includes('vitest') || lower.includes('jest') || lower.includes('spec') || lower.includes('debug')) {
      return {
        icon: '🧪',
        label: short,
        text: `🧪 ${short}`,
        color: '#69F0AE',
        bgColor: 'rgba(14, 42, 30, 0.92)',
        isToolActive: true,
      };
    }
    if (lower.includes('read') || lower.includes('view')) {
      return {
        icon: '📖',
        label: short,
        text: `📖 ${short}`,
        color: '#90CAF9',
        bgColor: 'rgba(18, 32, 54, 0.92)',
        isToolActive: true,
      };
    }
    if (lower.includes('deploy') || lower.includes('build') || lower.includes('publish')) {
      return {
        icon: '🚀',
        label: short,
        text: `🚀 ${short}`,
        color: '#00E5FF',
        bgColor: 'rgba(10, 38, 48, 0.92)',
        isToolActive: true,
      };
    }
    return {
      icon: '⚡',
      label: short,
      text: `⚡ ${short}`,
      color: '#FFD54F',
      bgColor: 'rgba(44, 34, 12, 0.92)',
      isToolActive: true,
    };
  }

  // Coordinator orchestrating active subagents without a direct local tool call
  if (hierarchy.isCoordinator && hierarchy.activeSubagentCount > 0) {
    const count = hierarchy.activeSubagentCount;
    return {
      icon: '⏳',
      label: `sub×${count}`,
      text: `⏳ sub×${count}`,
      color: '#80DEEA',
      bgColor: 'rgba(16, 36, 48, 0.92)',
      isToolActive: false,
    };
  }

  const behavior = dashState?.behavior ?? inferBehaviorFromRuntimeState(fallbackState);
  switch (behavior) {
    case 'working':
      return { icon: '⚡', label: 'work', text: '⚡ work', color: '#4FC3F7', bgColor: 'rgba(12, 32, 48, 0.9)', isToolActive: false };
    case 'thinking':
      return { icon: '🧠', label: 'think', text: '🧠 think', color: '#FFCA28', bgColor: 'rgba(42, 32, 12, 0.9)', isToolActive: false };
    case 'researching':
      return { icon: '🔍', label: 'research', text: '🔍 research', color: '#42A5F5', bgColor: 'rgba(14, 30, 52, 0.9)', isToolActive: false };
    case 'debugging':
      return { icon: '🐛', label: 'debug', text: '🐛 debug', color: '#FF5252', bgColor: 'rgba(48, 16, 20, 0.9)', isToolActive: false };
    case 'deploying':
      return { icon: '🚀', label: 'deploy', text: '🚀 deploy', color: '#00E5FF', bgColor: 'rgba(10, 38, 46, 0.9)', isToolActive: false };
    case 'meeting':
      return { icon: '🤝', label: 'sync', text: '🤝 sync', color: '#CE93D8', bgColor: 'rgba(38, 18, 48, 0.9)', isToolActive: false };
    case 'receiving_task':
      return { icon: '📥', label: 'task', text: '📥 task', color: '#8C9EFF', bgColor: 'rgba(20, 24, 56, 0.9)', isToolActive: false };
    case 'reporting':
      return { icon: '📤', label: 'report', text: '📤 report', color: '#69F0AE', bgColor: 'rgba(14, 42, 28, 0.9)', isToolActive: false };
    case 'panicking':
      return { icon: '🚨', label: 'error', text: '🚨 error', color: '#FF5252', bgColor: 'rgba(52, 12, 16, 0.92)', isToolActive: false };
    case 'overloaded':
      return { icon: '🔥', label: 'load', text: '🔥 load', color: '#FF7043', bgColor: 'rgba(48, 20, 12, 0.92)', isToolActive: false };
    case 'dead':
      return { icon: '💀', label: 'down', text: '💀 down', color: '#EF5350', bgColor: 'rgba(40, 14, 14, 0.92)', isToolActive: false };
    case 'reviving':
      return { icon: '🔄', label: 'boot', text: '🔄 boot', color: '#FFB74D', bgColor: 'rgba(44, 28, 12, 0.9)', isToolActive: false };
    case 'sleeping':
    case 'napping':
      return { icon: '💤', label: 'rest', text: '💤 rest', color: '#B39DDB', bgColor: 'rgba(26, 20, 42, 0.88)', isToolActive: false };
    default:
      return {
        icon: '☕',
        label: agent.isSubagent ? 'standby' : 'idle',
        text: agent.isSubagent ? '🛰️ standby' : '☕ idle',
        color: '#B0BEC5',
        bgColor: 'rgba(22, 28, 36, 0.86)',
        isToolActive: false,
      };
  }
}

// ---------------------------------------------------------------------------
// Non-Overlapping Grid & Screen Coordinate Resolution
// ---------------------------------------------------------------------------

function getCandidateZoneTiles(zoneId: ZoneId): GridPos[] {
  const tmpl = ZONES_TEMPLATE[zoneId];
  if (!tmpl) return [];

  const tiles: GridPos[] = [];
  for (let col = tmpl.minCol; col <= tmpl.maxCol; col++) {
    for (let row = tmpl.minRow; row <= tmpl.maxRow; row++) {
      const key = `${col},${row}`;
      if (BLOCKED_OCCUPANCY_TILES.has(key)) continue;
      tiles.push({ col, row });
    }
  }

  // Sort deterministically by Manhattan distance to zone center
  tiles.sort((a, b) => {
    const da = Math.abs(a.col - tmpl.center.col) + Math.abs(a.row - tmpl.center.row);
    const db = Math.abs(b.col - tmpl.center.col) + Math.abs(b.row - tmpl.center.row);
    if (da !== db) return da - db;
    if (a.row !== b.row) return a.row - b.row;
    return a.col - b.col;
  });

  return tiles;
}

function isInsideZone(pos: GridPos, zoneId: ZoneId): boolean {
  const tmpl = ZONES_TEMPLATE[zoneId];
  if (!tmpl) return false;
  return (
    pos.col >= tmpl.minCol &&
    pos.col <= tmpl.maxCol &&
    pos.row >= tmpl.minRow &&
    pos.row <= tmpl.maxRow
  );
}

/**
 * Compute a deterministic pixel offset so saturated zones (>25 agents in one room)
 * never place two agents on the exact same (x, y) pixel coordinate.
 */
function resolveUniqueScreenPos(
  basePos: ScreenPos,
  duplicateIdx: number,
  occupiedPixels: Set<string>,
): ScreenPos {
  if (duplicateIdx === 0) {
    const initialKey = `${Math.round(basePos.x)},${Math.round(basePos.y)}`;
    if (!occupiedPixels.has(initialKey)) {
      occupiedPixels.add(initialKey);
      return { x: Math.round(basePos.x), y: Math.round(basePos.y) };
    }
  }

  let attempt = Math.max(1, duplicateIdx);
  while (attempt < 500) {
    const ring = Math.floor((attempt - 1) / 6) + 1;
    const spoke = (attempt - 1) % 6;
    const angle = spoke * (Math.PI / 3) + (ring % 2) * (Math.PI / 6);
    const dx = Math.round(Math.cos(angle) * 16 * ring);
    const dy = Math.round(Math.sin(angle) * 9 * ring);
    const candidateX = Math.round(basePos.x + dx);
    const candidateY = Math.round(basePos.y + dy);
    const key = `${candidateX},${candidateY}`;
    if (!occupiedPixels.has(key)) {
      occupiedPixels.add(key);
      return { x: candidateX, y: candidateY };
    }
    attempt++;
  }

  return { x: Math.round(basePos.x + duplicateIdx * 12), y: Math.round(basePos.y) };
}

// ---------------------------------------------------------------------------
// Delegation & Report-Back Beam Derivation
// ---------------------------------------------------------------------------

export function deriveDelegationBeams(
  choreographedAgents: ChoreographedAgent[],
  showBeams: boolean = true,
): DelegationBeam[] {
  if (!showBeams) return [];

  const byId = new Map<string, ChoreographedAgent>();
  for (const ca of choreographedAgents) {
    byId.set(ca.id, ca);
  }

  const beams: DelegationBeam[] = [];

  for (const child of choreographedAgents) {
    if (!child.visible) continue;
    if (!child.hierarchy.isSubagent) continue;

    const parentId = child.hierarchy.parentId ?? child.hierarchy.rootId;
    if (!parentId) continue;

    const parent = byId.get(parentId);
    if (!parent || !parent.visible) continue;

    if (!isSubagentActiveForBeam(child.behavior)) continue;

    const isReporting = child.behavior === 'reporting';
    const isReceiving = child.behavior === 'receiving_task';

    const direction: BeamDirection = isReporting ? 'inbound' : 'outbound';
    const from = isReporting ? child.screenPos : parent.screenPos;
    const to = isReporting ? parent.screenPos : child.screenPos;

    const primaryColor = isReporting
      ? '#00E676' // Inbound green pulse
      : isReceiving
        ? '#651FFF' // Fresh task delegation indigo pulse
        : '#00E5FF'; // Active outbound cyan pulse

    const secondaryColor = isReporting
      ? '#FFD54F' // Gold report packet accent
      : '#7C4DFF'; // Indigo command packet accent

    beams.push({
      id: `beam-${parent.id}-${child.id}`,
      fromAgentId: isReporting ? child.id : parent.id,
      toAgentId: isReporting ? parent.id : child.id,
      coordinatorId: parent.id,
      subagentId: child.id,
      from,
      to,
      direction,
      subagentBehavior: child.behavior,
      primaryColor,
      secondaryColor,
      intensity: isReporting || isReceiving ? 1.0 : 0.82,
      label: isReporting ? 'report' : isReceiving ? 'delegate' : child.hudPill.label,
    });
  }

  return beams;
}

// ---------------------------------------------------------------------------
// Agent Filtering (All Agents | Coordinators Only | Active Subtree)
// ---------------------------------------------------------------------------

export function filterChoreographedAgents(
  agents: ChoreographedAgent[],
  filterMode: OfficeFilterMode,
  selectedAgentId?: string | null,
): ChoreographedAgent[] {
  if (filterMode === 'all') {
    const selectedNode = selectedAgentId
      ? agents.find((a) => a.id === selectedAgentId)
      : undefined;
    const activeTreeSet = selectedNode
      ? new Set(selectedNode.hierarchy.subtreeAgentIds)
      : null;

    return agents.map((a) => ({
      ...a,
      visible: true,
      dimmed: activeTreeSet ? !activeTreeSet.has(a.id) : false,
    }));
  }

  if (filterMode === 'coordinators') {
    const hasAnyCoordinator = agents.some((a) => a.hierarchy.isCoordinator);
    return agents.map((a) => ({
      ...a,
      visible: hasAnyCoordinator ? a.hierarchy.isCoordinator : !a.hierarchy.isSubagent,
      dimmed: false,
    }));
  }

  // filterMode === 'active_subtree'
  if (selectedAgentId) {
    const target = agents.find((a) => a.id === selectedAgentId);
    if (target) {
      const treeIds = new Set(target.hierarchy.subtreeAgentIds);
      return agents.map((a) => ({
        ...a,
        visible: treeIds.has(a.id),
        dimmed: false,
      }));
    }
  }

  // No agent explicitly selected: show all trees that currently have active swarm work
  const activeSubtreeIds = new Set<string>();
  for (const a of agents) {
    const partOfHierarchy = a.hierarchy.isCoordinator || a.hierarchy.isSubagent;
    if (partOfHierarchy && (isSubagentActiveForBeam(a.behavior) || a.hierarchy.activeSubagentCount > 0)) {
      for (const memberId of a.hierarchy.subtreeAgentIds) {
        activeSubtreeIds.add(memberId);
      }
    }
  }

  // Fallback if no active subagents right now: show any hierarchy members, or active standalone agents
  if (activeSubtreeIds.size === 0) {
    for (const a of agents) {
      if (a.hierarchy.isCoordinator || a.hierarchy.isSubagent || isSubagentActiveForBeam(a.behavior)) {
        activeSubtreeIds.add(a.id);
      }
    }
  }

  // Ultimate fallback if everyone is idle and standalone: keep everyone visible
  if (activeSubtreeIds.size === 0) {
    return agents.map((a) => ({ ...a, visible: true, dimmed: false }));
  }

  return agents.map((a) => ({
    ...a,
    visible: activeSubtreeIds.has(a.id),
    dimmed: false,
  }));
}

// ---------------------------------------------------------------------------
// Master Choreography Builder
// ---------------------------------------------------------------------------

export function buildOfficeChoreography(
  state: OfficeState,
  agents: AgentConfig[],
  agentStates?: Record<string, AgentDashboardState>,
  options: OfficeChoreographyOptions = {},
): OfficeChoreographyPlan {
  const {
    filterMode = 'all',
    selectedAgentId = null,
    hoveredAgentId = null,
    showBeams = true,
  } = options;

  const hierarchy = resolveAgentHierarchy(agents, agentStates, state.agents);
  const workstations = assignWorkstations(agents, agentStates);

  const runtimeById = new Map<string, AgentRuntime>();
  for (const rt of state.agents) {
    runtimeById.set(rt.id, rt);
  }

  const occupiedTiles = new Map<string, number>();
  const occupiedPixels = new Set<string>();
  const rawChoreographed: ChoreographedAgent[] = [];

  agents.forEach((agent) => {
    const node = hierarchy[agent.id];
    const ws = workstations[agent.id];
    const dashState = agentStates?.[agent.id];

    const fallbackRuntime: AgentRuntime = runtimeById.get(agent.id) ?? {
      id: agent.id,
      currentState: 'idle',
      pos: { ...ws.pos },
      screenPos: gridToScreen(ws.pos),
      direction: 's',
      anim: 'stand',
      path: [],
      transitioning: false,
      deskZone: ws.zoneId,
    };

    const behavior = resolveEffectiveBehavior(agent.id, agentStates, fallbackRuntime);
    const mapping = BEHAVIOR_MAP[behavior] ?? BEHAVIOR_MAP.idle;

    // Determine desired grid position:
    // If this agent is assigned to an overflow workstation AND its behavior maps to '_own_desk'
    // (or useOffice parked it in desk_0 due to the 6-desk limit), place it at its overflow station!
    let desiredPos: GridPos = { ...fallbackRuntime.pos };
    let targetZoneForDeCollision: ZoneId = resolveZone(behavior, ws.zoneId);

    if (ws.isOverflow && (mapping.zone === '_own_desk' || isInsideZone(fallbackRuntime.pos, 'desk_0'))) {
      desiredPos = { ...ws.pos };
      targetZoneForDeCollision = ws.zoneId;
    } else if (!ws.isOverflow && fallbackRuntime.deskZone !== ws.zoneId && mapping.zone === '_own_desk') {
      desiredPos = { ...ws.pos };
      targetZoneForDeCollision = ws.zoneId;
    }

    // Tile-level de-collision when multiple stationary agents land on the same grid cell
    const tileKey = `${desiredPos.col},${desiredPos.row}`;
    const existingCountAtTile = occupiedTiles.get(tileKey) ?? 0;

    let resolvedPos = desiredPos;
    let duplicateSlot = 0;

    if (existingCountAtTile > 0 && !fallbackRuntime.transitioning) {
      const candidates = getCandidateZoneTiles(targetZoneForDeCollision);
      const freeTile = candidates.find((c) => !occupiedTiles.has(`${c.col},${c.row}`));
      if (freeTile) {
        resolvedPos = freeTile;
      } else {
        duplicateSlot = existingCountAtTile;
      }
    }

    const finalTileKey = `${resolvedPos.col},${resolvedPos.row}`;
    const finalTileCount = occupiedTiles.get(finalTileKey) ?? 0;
    occupiedTiles.set(finalTileKey, finalTileCount + 1);
    if (finalTileCount > 0 && duplicateSlot === 0) {
      duplicateSlot = finalTileCount;
    }

    const baseScreen = gridToScreen(resolvedPos);
    const screenPos = resolveUniqueScreenPos(baseScreen, duplicateSlot, occupiedPixels);

    const scale = node.isSubagent ? 0.88 : node.isCoordinator ? 1.06 : 1.0;
    const hudPill = deriveAgentHudPill(agent, dashState, node, fallbackRuntime.currentState);

    // Ensure overflow stationed agents display their active behavior animation cleanly
    const effectiveRuntime: AgentRuntime =
      ws.isOverflow && (mapping.zone === '_own_desk' || isInsideZone(fallbackRuntime.pos, 'desk_0'))
        ? {
            ...fallbackRuntime,
            pos: resolvedPos,
            screenPos,
            anim: mapping.anim,
            transitioning: false,
          }
        : {
            ...fallbackRuntime,
            pos: resolvedPos,
            screenPos,
          };

    rawChoreographed.push({
      id: agent.id,
      agent,
      runtime: effectiveRuntime,
      behavior,
      pos: resolvedPos,
      screenPos,
      scale,
      workstation: ws,
      hierarchy: node,
      hudPill,
      visible: true,
      dimmed: false,
      isSelected: selectedAgentId === agent.id,
      isHovered: hoveredAgentId === agent.id,
    });
  });

  const filtered = filterChoreographedAgents(rawChoreographed, filterMode, selectedAgentId);
  const visibleAgents = filtered.filter((a) => a.visible);
  const beams = deriveDelegationBeams(filtered, showBeams);

  return {
    agents: filtered,
    visibleAgents,
    beams,
    hierarchy,
    workstations,
    summary: {
      totalCount: agents.length,
      coordinatorCount: Object.values(hierarchy).filter((h) => h.isCoordinator).length,
      subagentCount: Object.values(hierarchy).filter((h) => h.isSubagent).length,
      activeBeamCount: beams.length,
      overflowCount: Object.values(workstations).filter((w) => w.isOverflow).length,
    },
  };
}

// ---------------------------------------------------------------------------
// Canvas Hit-Testing (Click & Hover)
// ---------------------------------------------------------------------------

export function findAgentAtScreenPos(
  choreographedAgents: ChoreographedAgent[],
  canvasX: number,
  canvasY: number,
): ChoreographedAgent | null {
  // Sort foreground-first (highest isometric depth)
  const visible = choreographedAgents
    .filter((a) => a.visible)
    .sort((a, b) => {
      const depthDiff = (b.pos.row + b.pos.col) - (a.pos.row + a.pos.col);
      if (depthDiff !== 0) return depthDiff;
      return b.screenPos.y - a.screenPos.y;
    });

  let bestMatch: ChoreographedAgent | null = null;
  let bestDist = Infinity;

  for (const ca of visible) {
    const halfW = 22 * ca.scale;
    const topY = ca.screenPos.y - 46 * ca.scale;
    const bottomY = ca.screenPos.y + 14;

    if (
      canvasX >= ca.screenPos.x - halfW &&
      canvasX <= ca.screenPos.x + halfW &&
      canvasY >= topY &&
      canvasY <= bottomY
    ) {
      const centerY = ca.screenPos.y - 18 * ca.scale;
      const dist = Math.hypot(canvasX - ca.screenPos.x, canvasY - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        bestMatch = ca;
      }
    }
  }

  return bestMatch;
}
