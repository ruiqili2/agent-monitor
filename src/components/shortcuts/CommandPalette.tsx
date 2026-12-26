'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { AgentConfig, AgentDashboardState, ThemeName } from '@/lib/types';
import { BEHAVIOR_INFO, formatTokens } from '@/lib/state-mapper';
import {
  GLOBAL_SHORTCUTS,
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  getShortcutDisplay,
} from '@/lib/keyboard-shortcuts';

// ---------------------------------------------------------------------------
// Public Types & Built-in Presets
// ---------------------------------------------------------------------------

export type PaletteCategory = 'all' | 'agent' | 'view' | 'scenario' | 'action' | 'shortcut';

export interface PaletteViewOption {
  id: string;
  label: string;
  icon: string;
  description?: string;
  keywords?: string[];
  shortcut?: string;
}

export interface PaletteScenarioPreset {
  id: string;
  label: string;
  icon: string;
  description: string;
  agentCount?: number;
  keywords?: string[];
}

export interface CustomCommandInput {
  id: string;
  label: string;
  icon?: string;
  category?: string;
  action: string;
  description?: string;
  keywords?: string[];
}

export interface PaletteAgentMeta {
  agentId: string;
  agentName: string;
  agentEmoji: string;
  isSubagent: boolean;
  lineageLabel: string;
  behaviorEmoji: string;
  behaviorLabel: string;
  behaviorColor: string;
  toolLabel: string | null;
  tokenLabel: string;
}

export interface PaletteCommandItem {
  id: string;
  label: string;
  description?: string;
  icon: string;
  paletteCategory: Exclude<PaletteCategory, 'all'>;
  action: string;
  shortcutDisplay?: string;
  keywords: string[];
  agentMeta?: PaletteAgentMeta;
  viewId?: string;
  scenarioId?: string;
  themeName?: ThemeName;
  operatorAction?:
    | 'broadcast-directive'
    | 'restart-stuck-agents'
    | 'toggle-demo-simulator'
    | 'export-run-report';
}

export interface CommandPaletteProps {
  /** Controlled open state. When omitted, managed internally via Ctrl+K / Cmd+K */
  isOpen?: boolean;
  /** Called when global Ctrl+K / Cmd+K requests opening the palette */
  onOpen?: () => void;
  /** Called when palette closes */
  onClose?: () => void;
  /** Unified action callback invoked for any executed command (backward-compatible) */
  onAction?: (action: string) => void;
  /** All agents & subagents to index for live multi-agent fuzzy search */
  agents?: AgentConfig[];
  /** Live agent states keyed by agent ID */
  agentStates?: Record<string, AgentDashboardState>;
  /** Dashboard views/tabs (defaults to built-in 7 multi-agent views) */
  views?: PaletteViewOption[];
  /** Multi-agent scenario presets (defaults to built-in presets) */
  scenarios?: PaletteScenarioPreset[];
  /** Optional custom commands beyond built-in items */
  customCommands?: CustomCommandInput[];
  /** Current active theme name */
  currentTheme?: ThemeName;
  /** Current demo mode state */
  demoMode?: boolean;
  /** Attach window Ctrl+K / Cmd+K shortcut listener (default: true) */
  enableGlobalShortcut?: boolean;
  /** Rich multi-agent callbacks */
  onSelectAgent?: (agentId: string) => void;
  onSelectView?: (viewId: string) => void;
  onSelectScenario?: (scenarioId: string) => void;
  onBroadcastDirective?: () => void;
  onRestartStuckAgents?: () => void;
  onSwitchTheme?: (theme: ThemeName) => void;
  onToggleDemoMode?: () => void;
  onExportReport?: () => void;
}

export const DEFAULT_DASHBOARD_VIEWS: PaletteViewOption[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: '📊',
    description: 'Live multi-agent grid, office overview & telemetry',
    keywords: ['dashboard', 'home', 'main', 'grid', 'tab'],
    shortcut: 'Ctrl+1',
  },
  {
    id: 'topology',
    label: 'Subagent Topology / DAG',
    icon: '🕸️',
    description: 'Parent-child delegation tree & subagent execution DAG',
    keywords: ['dag', 'graph', 'tree', 'hierarchy', 'subagent', 'lineage', 'flow'],
  },
  {
    id: 'trace',
    label: 'Execution Trace',
    icon: '🔬',
    description: 'Live tool calls, stream phases & reasoning spans',
    keywords: ['spans', 'timeline', 'tools', 'debug', 'logs', 'events'],
  },
  {
    id: 'economics',
    label: 'Usage & Economics',
    icon: '💰',
    description: 'Token burn rate, input/output split & cost breakdown',
    keywords: ['tokens', 'cost', 'spend', 'budget', 'metrics', 'burn'],
  },
  {
    id: 'workflows',
    label: 'Workflow Playbooks',
    icon: '📋',
    description: 'Multi-agent orchestration playbooks & autowork schedules',
    keywords: ['playbooks', 'autowork', 'automation', 'pipelines', 'templates'],
  },
  {
    id: 'council',
    label: 'AI Council',
    icon: '🏛️',
    description: 'Multi-agent deliberation, debate & consensus voting',
    keywords: ['debate', 'consensus', 'meeting', 'voting', 'deliberation'],
  },
  {
    id: 'office',
    label: 'Pixel Office',
    icon: '🏢',
    description: 'Isometric pixel-art office floor & live zone transitions',
    keywords: ['isometric', 'canvas', 'map', 'zones', 'sprites'],
  },
];

export const DEFAULT_SCENARIO_PRESETS: PaletteScenarioPreset[] = [
  {
    id: 'parallel-swarm',
    label: 'Scenario: Parallel Subagent Swarm',
    icon: '🐝',
    description: 'Root coordinator delegates 4 specialist subagents in parallel',
    agentCount: 5,
    keywords: ['swarm', 'parallel', 'fanout', 'subagents', 'preset'],
  },
  {
    id: 'incident-war-room',
    label: 'Scenario: Incident War Room',
    icon: '🚨',
    description: 'SRE, Debugger & Comms agents triaging a live outage',
    agentCount: 4,
    keywords: ['incident', 'outage', 'triage', 'oncall', 'debug', 'preset'],
  },
  {
    id: 'deep-research-dag',
    label: 'Scenario: Deep Research Pipeline',
    icon: '🔭',
    description: 'Planner → Researcher → Verifier → Synthesizer DAG flow',
    agentCount: 4,
    keywords: ['research', 'pipeline', 'dag', 'synthesis', 'preset'],
  },
  {
    id: 'code-review-council',
    label: 'Scenario: Code Review Council',
    icon: '🛡️',
    description: 'Security, Performance & Architecture reviewers auditing changes',
    agentCount: 3,
    keywords: ['review', 'security', 'audit', 'council', 'preset'],
  },
  {
    id: 'context-pressure',
    label: 'Scenario: Context Saturation & Recovery',
    icon: '🔥',
    description: 'Near-limit context windows, stuck tool calls & session recovery',
    agentCount: 4,
    keywords: ['context', 'overload', 'stuck', 'recovery', 'stress', 'preset'],
  },
];

const PALETTE_CATEGORY_META: { id: PaletteCategory; label: string; icon: string }[] = [
  { id: 'all', label: 'All', icon: '✨' },
  { id: 'agent', label: 'Agents', icon: '🤖' },
  { id: 'view', label: 'Views', icon: '🧭' },
  { id: 'action', label: 'Actions', icon: '⚡' },
  { id: 'scenario', label: 'Scenarios', icon: '🎬' },
  { id: 'shortcut', label: 'Shortcuts', icon: '⌨️' },
];

// ---------------------------------------------------------------------------
// Pure Fuzzy Search & Item Builder Helpers
// ---------------------------------------------------------------------------

/**
 * Score a single query token against a target string using exact, prefix,
 * word-boundary, substring, and character-subsequence fuzzy matching.
 */
export function singleTokenFuzzyScore(token: string, target: string): number {
  const q = token.trim().toLowerCase();
  if (!q) return 1;
  const s = target.toLowerCase();
  if (!s) return 0;

  if (s === q) return 220;
  if (s.startsWith(q)) return 170;

  // Word-boundary prefix match (e.g. "dag" in "Subagent Topology / DAG")
  const boundaryIdx = s.search(
    new RegExp(`(?:^|[\\s\\-_/:→()])${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
  );
  if (boundaryIdx >= 0) return 145 - Math.min(boundaryIdx, 25);

  const subIdx = s.indexOf(q);
  if (subIdx >= 0) return 110 - Math.min(subIdx, 30);

  // Ordered subsequence match with consecutive & word-start bonuses
  let qIdx = 0;
  let score = 0;
  let consecutive = 0;
  let firstMatchIdx = -1;
  let lastMatchIdx = -1;

  for (let i = 0; i < s.length && qIdx < q.length; i++) {
    if (s[i] === q[qIdx]) {
      if (firstMatchIdx === -1) firstMatchIdx = i;
      const isWordStart = i === 0 || /[\s\-_/:→()]/.test(s[i - 1]);
      if (lastMatchIdx === i - 1) {
        consecutive += 1;
        score += 12 + consecutive * 4;
      } else {
        consecutive = 0;
        score += isWordStart ? 14 : 6;
      }
      lastMatchIdx = i;
      qIdx += 1;
    }
  }

  if (qIdx < q.length) return 0;

  const span = lastMatchIdx - firstMatchIdx + 1;
  const compactnessBonus = Math.max(0, 20 - (span - q.length) * 2);
  return Math.max(10, score + compactnessBonus);
}

/**
 * Compute fuzzy match score for a multi-token query across a command item's fields.
 * Every whitespace-separated query token must fuzzy-match at least one field.
 */
export function scorePaletteItem(item: PaletteCommandItem, query: string): number {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return 1;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 1;

  const weightedFields: { text: string; weight: number }[] = [
    { text: item.label, weight: 1.8 },
    { text: item.agentMeta?.lineageLabel ?? '', weight: 1.5 },
    { text: item.agentMeta?.toolLabel ?? '', weight: 1.4 },
    { text: item.agentMeta?.behaviorLabel ?? '', weight: 1.3 },
    { text: item.description ?? '', weight: 1.1 },
    { text: item.id, weight: 1.0 },
    ...item.keywords.map((kw) => ({ text: kw, weight: 1.2 })),
  ];

  let totalScore = 0;
  for (const tok of tokens) {
    let bestForToken = 0;
    for (const field of weightedFields) {
      if (!field.text) continue;
      const raw = singleTokenFuzzyScore(tok, field.text);
      if (raw > 0) {
        bestForToken = Math.max(bestForToken, raw * field.weight);
      }
    }
    if (bestForToken <= 0) {
      return 0;
    }
    totalScore += bestForToken;
  }

  // Whole-phrase bonus when full query appears directly in label
  if (item.label.toLowerCase().includes(trimmed)) {
    totalScore += 60;
  }

  return Math.round(totalScore);
}

/**
 * Filter and rank palette items by query and category.
 */
export function filterPaletteItems(
  items: PaletteCommandItem[],
  query: string,
  category: PaletteCategory = 'all',
): PaletteCommandItem[] {
  const categoryFiltered =
    category === 'all' ? items : items.filter((item) => item.paletteCategory === category);

  if (!query.trim()) {
    return categoryFiltered.slice(0, 60);
  }

  return categoryFiltered
    .map((item) => ({ item, score: scorePaletteItem(item, query) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item)
    .slice(0, 50);
}

/**
 * Build lineage badge text for an agent in the command palette.
 */
export function formatAgentLineageBadge(agent: AgentConfig, allAgents: AgentConfig[]): string {
  const byId = new Map(allAgents.map((a) => [a.id, a]));
  const inferredParent =
    (agent.parentId ? byId.get(agent.parentId) : undefined) ??
    allAgents.find((candidate) => candidate.subagentIds?.includes(agent.id));

  if (inferredParent) {
    return `${inferredParent.name} → ${agent.name}`;
  }
  if (agent.isSubagent && agent.parentId) {
    return `${agent.parentId} → ${agent.name}`;
  }
  if (agent.isSubagent) {
    return `Subagent → ${agent.name}`;
  }

  const childCount =
    new Set([
      ...(agent.subagentIds ?? []),
      ...allAgents.filter((a) => a.parentId === agent.id).map((a) => a.id),
    ]).size;

  return childCount > 0 ? `Coordinator · ${childCount} subagent${childCount === 1 ? '' : 's'}` : 'Primary Agent';
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function CommandPalette({
  isOpen,
  onOpen,
  onClose,
  onAction,
  agents = [],
  agentStates = {},
  views = DEFAULT_DASHBOARD_VIEWS,
  scenarios = DEFAULT_SCENARIO_PRESETS,
  customCommands = [],
  currentTheme,
  demoMode,
  enableGlobalShortcut = true,
  onSelectAgent,
  onSelectView,
  onSelectScenario,
  onBroadcastDirective,
  onRestartStuckAgents,
  onSwitchTheme,
  onToggleDemoMode,
  onExportReport,
}: CommandPaletteProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<PaletteCategory>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const effectiveOpen = isOpen !== undefined ? isOpen : internalOpen;

  const handleClose = useCallback(() => {
    if (isOpen === undefined) {
      setInternalOpen(false);
    }
    onClose?.();
  }, [isOpen, onClose]);

  const handleOpen = useCallback(() => {
    if (isOpen === undefined) {
      setInternalOpen(true);
    }
    onOpen?.();
  }, [isOpen, onOpen]);

  // Global Ctrl+K / Cmd+K listener
  useEffect(() => {
    if (!enableGlobalShortcut) return;

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (effectiveOpen) {
          handleClose();
        } else {
          handleOpen();
        }
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [enableGlobalShortcut, effectiveOpen, handleClose, handleOpen]);

  // Build unified multi-agent command index
  const allCommands = useMemo<PaletteCommandItem[]>(() => {
    // 1. Live Agents & Subagents
    const agentItems: PaletteCommandItem[] = agents.map((agent) => {
      const state = agentStates[agent.id];
      const behavior = state?.behavior ?? 'idle';
      const behaviorInfo = BEHAVIOR_INFO[behavior] ?? BEHAVIOR_INFO.idle;
      const lineageLabel = formatAgentLineageBadge(agent, agents);
      const toolLabel = state?.toolName
        ? `${state.toolName}${state.toolPhase ? ` (${state.toolPhase})` : ''}`
        : null;
      const tokenLabel =
        state?.usageKnown === false ? 'unknown' : formatTokens(state?.totalTokens ?? 0);

      return {
        id: `agent-${agent.id}`,
        label: agent.name,
        description: state?.statusSummary ?? `${behaviorInfo.label} · ${lineageLabel}`,
        icon: agent.emoji || '🤖',
        paletteCategory: 'agent',
        action: `inspect-agent:${agent.id}`,
        keywords: [
          agent.id,
          agent.name,
          lineageLabel,
          behavior,
          behaviorInfo.label,
          state?.toolName ?? '',
          state?.toolPhase ?? '',
          agent.model ?? '',
          agent.isSubagent ? 'subagent child' : 'primary root coordinator',
          tokenLabel,
        ].filter(Boolean),
        agentMeta: {
          agentId: agent.id,
          agentName: agent.name,
          agentEmoji: agent.emoji || '🤖',
          isSubagent: Boolean(agent.isSubagent || agent.parentId),
          lineageLabel,
          behaviorEmoji: behaviorInfo.emoji,
          behaviorLabel: behaviorInfo.label,
          behaviorColor: behaviorInfo.neonColor,
          toolLabel,
          tokenLabel,
        },
      };
    });

    // 2. Dashboard Views / Tabs
    const viewItems: PaletteCommandItem[] = views.map((view) => ({
      id: `view-${view.id}`,
      label: view.label,
      description: view.description ?? `Switch to ${view.label} view`,
      icon: view.icon,
      paletteCategory: 'view',
      action: `view:${view.id}`,
      shortcutDisplay: view.shortcut,
      keywords: ['view', 'tab', 'navigate', view.id, ...(view.keywords ?? [])],
      viewId: view.id,
    }));

    // 3. Quick Operator Actions (Broadcast, Restart Stuck, Themes, Demo Simulator, Export)
    const themeOptions: { theme: ThemeName; title: string; icon: string; desc: string }[] = [
      { theme: 'default', title: 'Default', icon: '🌙', desc: 'Midnight blue operator theme' },
      { theme: 'dark', title: 'Dark', icon: '🌑', desc: 'Pure void high-contrast dark theme' },
      { theme: 'cozy', title: 'Cozy', icon: '☕', desc: 'Warm amber late-night coding theme' },
      { theme: 'cyberpunk', title: 'Cyberpunk', icon: '⚡', desc: 'Neon magenta & cyan synthwave theme' },
    ];

    const operatorItems: PaletteCommandItem[] = [
      {
        id: 'operator-broadcast-directive',
        label: 'Broadcast Boss Directive',
        description: 'Dispatch a high-priority instruction to all active agents & coordinators',
        icon: '📢',
        paletteCategory: 'action',
        action: 'operator:broadcast-directive',
        keywords: ['broadcast', 'boss', 'directive', 'global', 'announce', 'team', 'all'],
        operatorAction: 'broadcast-directive',
      },
      {
        id: 'operator-restart-stuck',
        label: 'Restart Stuck Agents',
        description: 'Automatically reset crashed, panicked, or overloaded agent sessions',
        icon: '🔄',
        paletteCategory: 'action',
        action: 'operator:restart-stuck-agents',
        keywords: ['restart', 'stuck', 'dead', 'panicking', 'overloaded', 'recover', 'reset'],
        operatorAction: 'restart-stuck-agents',
      },
      ...themeOptions.map((opt) => ({
        id: `operator-theme-${opt.theme}`,
        label: `Switch Theme: ${opt.title}`,
        description:
          currentTheme === opt.theme ? `${opt.desc} (Active)` : opt.desc,
        icon: opt.icon,
        paletteCategory: 'action' as const,
        action: `theme:${opt.theme}`,
        keywords: ['theme', 'appearance', 'color', 'switch', opt.theme, opt.title.toLowerCase()],
        themeName: opt.theme,
      })),
      {
        id: 'operator-toggle-demo',
        label: 'Toggle Demo Simulator',
        description:
          demoMode !== undefined
            ? `Currently ${demoMode ? 'running simulator' : 'connected to live gateway'} — toggle mode`
            : 'Switch between live OpenClaw gateway and multi-agent demo simulator',
        icon: '🎮',
        paletteCategory: 'action',
        action: 'operator:toggle-demo-simulator',
        shortcutDisplay: 'Ctrl+D',
        keywords: ['demo', 'simulator', 'mock', 'live', 'toggle', 'simulation'],
        operatorAction: 'toggle-demo-simulator',
      },
      {
        id: 'operator-export-report',
        label: 'Export Run Report',
        description: 'Download multi-agent run telemetry, token economics & trace snapshot',
        icon: '📤',
        paletteCategory: 'action',
        action: 'operator:export-run-report',
        keywords: ['export', 'download', 'report', 'json', 'markdown', 'telemetry', 'run'],
        operatorAction: 'export-run-report',
      },
    ];

    // 4. Scenario Presets
    const scenarioItems: PaletteCommandItem[] = scenarios.map((sc) => ({
      id: `scenario-${sc.id}`,
      label: sc.label,
      description: sc.agentCount ? `${sc.description} (${sc.agentCount} agents)` : sc.description,
      icon: sc.icon,
      paletteCategory: 'scenario',
      action: `scenario:${sc.id}`,
      keywords: ['scenario', 'preset', 'simulate', sc.id, ...(sc.keywords ?? [])],
      scenarioId: sc.id,
    }));

    // 5. Custom Commands (backward-compatible)
    const customItems: PaletteCommandItem[] = customCommands.map((c) => ({
      id: c.id,
      label: c.label,
      description: c.description,
      icon: c.icon || '⚡',
      paletteCategory: 'action',
      action: c.action,
      keywords: [c.id, c.label, c.category ?? '', ...(c.keywords ?? [])].filter(Boolean),
    }));

    // 6. Global Keyboard Shortcuts
    const shortcutItems: PaletteCommandItem[] = GLOBAL_SHORTCUTS.map((s) => ({
      id: `shortcut-${s.id}`,
      label: s.description,
      description: `${CATEGORY_LABELS[s.category]}${s.sequence ? ` (${s.sequence.join(' → ')} → ${s.key})` : ''}`,
      icon: CATEGORY_ICONS[s.category],
      paletteCategory: 'shortcut',
      action: s.action,
      shortcutDisplay: s.key ? getShortcutDisplay(s.key, s.modifiers) : undefined,
      keywords: [s.id, s.description, s.category, CATEGORY_LABELS[s.category]],
    }));

    return [
      ...customItems,
      ...agentItems,
      ...viewItems,
      ...operatorItems,
      ...scenarioItems,
      ...shortcutItems,
    ];
  }, [agents, agentStates, views, scenarios, customCommands, currentTheme, demoMode]);

  const filteredCommands = useMemo(
    () => filterPaletteItems(allCommands, query, activeCategory),
    [allCommands, query, activeCategory],
  );

  // Keep selected index valid when query or category changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [query, activeCategory]);

  // Reset state and focus search input when opened
  useEffect(() => {
    if (effectiveOpen) {
      setQuery('');
      setActiveCategory('all');
      setSelectedIndex(0);
      const timer = setTimeout(() => inputRef.current?.focus(), 20);
      return () => clearTimeout(timer);
    }
  }, [effectiveOpen]);

  const executeItem = useCallback(
    (item: PaletteCommandItem) => {
      if (item.agentMeta) {
        onSelectAgent?.(item.agentMeta.agentId);
      } else if (item.viewId) {
        onSelectView?.(item.viewId);
      } else if (item.scenarioId) {
        onSelectScenario?.(item.scenarioId);
      } else if (item.themeName) {
        onSwitchTheme?.(item.themeName);
      } else if (item.operatorAction === 'broadcast-directive') {
        onBroadcastDirective?.();
      } else if (item.operatorAction === 'restart-stuck-agents') {
        onRestartStuckAgents?.();
      } else if (item.operatorAction === 'toggle-demo-simulator') {
        onToggleDemoMode?.();
      } else if (item.operatorAction === 'export-run-report') {
        onExportReport?.();
      }

      onAction?.(item.action);
      handleClose();
    },
    [
      onSelectAgent,
      onSelectView,
      onSelectScenario,
      onSwitchTheme,
      onBroadcastDirective,
      onRestartStuckAgents,
      onToggleDemoMode,
      onExportReport,
      onAction,
      handleClose,
    ],
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault();
          setSelectedIndex((prev) =>
            filteredCommands.length === 0 ? 0 : Math.min(prev + 1, filteredCommands.length - 1),
          );
          break;
        case 'ArrowUp':
          e.preventDefault();
          setSelectedIndex((prev) => Math.max(prev - 1, 0));
          break;
        case 'Enter':
          e.preventDefault();
          if (filteredCommands[selectedIndex]) {
            executeItem(filteredCommands[selectedIndex]);
          }
          break;
        case 'Escape':
          e.preventDefault();
          handleClose();
          break;
      }
    },
    [filteredCommands, selectedIndex, executeItem, handleClose],
  );

  // Scroll highlighted option into view safely (JSDOM-safe)
  useEffect(() => {
    const selectedEl = listRef.current?.children[selectedIndex] as HTMLElement | undefined;
    selectedEl?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIndex]);

  if (!effectiveOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onKeyDown={handleKeyDown}
    >
      {/* Backdrop */}
      <div
        data-testid="command-palette-backdrop"
        className="absolute inset-0 bg-black/65 backdrop-blur-sm"
        onClick={handleClose}
      />

      {/* Palette Modal */}
      <div className="relative w-full max-w-2xl bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-2xl overflow-hidden">
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[var(--border)]">
          <span className="text-xl" aria-hidden="true">
            🔍
          </span>
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-label="Command palette search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search agents, subagent trees, views, scenarios, or operator actions..."
            className="flex-1 bg-transparent text-[var(--text-primary)] text-base placeholder-[var(--text-secondary)] outline-none"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search query"
              className="px-2 py-0.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Clear
            </button>
          )}
          <kbd className="px-2 py-1 text-xs font-mono bg-[var(--bg-secondary)] text-[var(--text-secondary)] rounded border border-[var(--border)]">
            ESC
          </kbd>
        </div>

        {/* Category Filter Bar */}
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[var(--border)] bg-[var(--bg-secondary)] overflow-x-auto">
          {PALETTE_CATEGORY_META.map((cat) => {
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActiveCategory(cat.id);
                  inputRef.current?.focus();
                }}
                className={`px-2.5 py-1 rounded-md text-xs font-mono flex items-center gap-1 transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{cat.icon}</span>
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        {/* Results List */}
        <div
          id="command-palette-results"
          ref={listRef}
          role="listbox"
          className="max-h-[54vh] overflow-y-auto p-2 space-y-1"
        >
          {filteredCommands.length === 0 ? (
            <div className="p-8 text-center text-[var(--text-secondary)]">
              <p className="text-base font-medium mb-1">No matching commands or agents</p>
              <p className="text-xs font-mono">
                Try fuzzy terms like &ldquo;subdag&rdquo;, &ldquo;cyberpunk&rdquo;, tool names, or an agent name
              </p>
            </div>
          ) : (
            filteredCommands.map((cmd, index) => {
              const isSelected = index === selectedIndex;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-testid={`palette-item-${cmd.id}`}
                  onClick={() => executeItem(cmd)}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-left transition-colors ${
                    isSelected
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--text-primary)] border border-[var(--accent-primary)]/40'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] border border-transparent'
                  }`}
                >
                  <span className="text-lg flex-shrink-0">{cmd.icon}</span>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-sm text-[var(--text-primary)] truncate">
                        {cmd.label}
                      </span>

                      {cmd.agentMeta && (
                        <>
                          {/* Parent → Child Lineage Badge */}
                          <span
                            data-testid={`palette-lineage-${cmd.agentMeta.agentId}`}
                            className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)]"
                          >
                            {cmd.agentMeta.lineageLabel}
                          </span>

                          {/* Live Behavior Badge */}
                          <span
                            className="text-[10px] font-mono px-1.5 py-0.5 rounded"
                            style={{
                              backgroundColor: `${cmd.agentMeta.behaviorColor}20`,
                              color: cmd.agentMeta.behaviorColor,
                            }}
                          >
                            {cmd.agentMeta.behaviorEmoji} {cmd.agentMeta.behaviorLabel}
                          </span>

                          {/* Current Tool Badge */}
                          {cmd.agentMeta.toolLabel && (
                            <span
                              data-testid={`palette-tool-${cmd.agentMeta.agentId}`}
                              className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-info)]/15 text-[var(--accent-info)]"
                            >
                              🔧 {cmd.agentMeta.toolLabel}
                            </span>
                          )}
                        </>
                      )}
                    </div>

                    {cmd.description && (
                      <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                        {cmd.description}
                      </p>
                    )}
                  </div>

                  {/* Right-side Metadata: Agent Tokens or Shortcut Keycap */}
                  {cmd.agentMeta ? (
                    <span
                      data-testid={`palette-tokens-${cmd.agentMeta.agentId}`}
                      className="px-2 py-1 text-xs font-mono rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--accent-warning)] whitespace-nowrap"
                    >
                      🪙 {cmd.agentMeta.tokenLabel}
                    </span>
                  ) : cmd.shortcutDisplay ? (
                    <kbd className="px-2 py-1 text-xs font-mono bg-[var(--bg-card)] text-[var(--text-secondary)] rounded border border-[var(--border)] whitespace-nowrap">
                      {cmd.shortcutDisplay}
                    </kbd>
                  ) : (
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--text-secondary)]">
                      {cmd.paletteCategory}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-[var(--border)] bg-[var(--bg-secondary)] text-xs text-[var(--text-secondary)]">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded border border-[var(--border)] font-mono">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded border border-[var(--border)] font-mono">
                ↵
              </kbd>
              Execute
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded border border-[var(--border)] font-mono">
                Ctrl+K
              </kbd>
              Toggle
            </span>
          </div>
          <span className="font-mono">{filteredCommands.length} results</span>
        </div>
      </div>
    </div>
  );
}

export default CommandPalette;
