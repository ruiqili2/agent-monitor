'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  GLOBAL_SHORTCUTS,
  CATEGORY_ICONS,
  CATEGORY_LABELS,
  getShortcutDisplay,
  type ShortcutCategory,
  type KeyboardShortcut,
} from '@/lib/keyboard-shortcuts';

export interface ShortcutHelpProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called when user wants to customize shortcuts */
  onCustomize?: () => void;
  /** Called when user clicks Ctrl+K Command Palette CTA */
  onOpenCommandPalette?: () => void;
  /** Vim mode enabled state */
  vimModeEnabled?: boolean;
  /** Toggle vim mode */
  onToggleVimMode?: (enabled: boolean) => void;
  /** Optional extra shortcuts to include */
  extraShortcuts?: KeyboardShortcut[];
}

/** Multi-agent & Subtree Inspector operator shortcuts surfaced in ShortcutHelp */
export const MULTI_AGENT_OPERATOR_SHORTCUTS: KeyboardShortcut[] = [
  {
    id: 'command-palette-meta',
    key: 'k',
    modifiers: ['meta'],
    category: 'global',
    description: 'Open Command Palette (macOS)',
    action: 'open-command-palette',
  },
  {
    id: 'inspector-open',
    key: 'i',
    modifiers: [],
    category: 'agent',
    description: 'Inspect selected agent & subtree lineage drawer',
    action: 'inspect-selected-agent',
  },
  {
    id: 'inspector-jump-parent',
    key: '[',
    modifiers: [],
    category: 'agent',
    description: 'Jump to Parent Coordinator in Subtree Inspector',
    action: 'inspector-jump-parent',
  },
  {
    id: 'inspector-jump-child',
    key: ']',
    modifiers: [],
    category: 'agent',
    description: 'Jump to Child Subagent in Subtree Inspector',
    action: 'inspector-jump-child',
  },
  {
    id: 'operator-broadcast',
    key: 'b',
    modifiers: ['ctrl', 'shift'],
    category: 'agent',
    description: 'Broadcast Boss Directive to active agents',
    action: 'operator:broadcast-directive',
  },
  {
    id: 'operator-restart-stuck',
    key: 'x',
    modifiers: ['ctrl', 'shift'],
    category: 'agent',
    description: 'Restart stuck, panicked, or crashed agents',
    action: 'operator:restart-stuck-agents',
  },
  {
    id: 'nav-topology-dag',
    key: 't',
    modifiers: [],
    category: 'vim',
    description: 'Go to Subagent Topology / DAG (press g first)',
    action: 'view:topology',
    sequence: ['g'],
  },
  {
    id: 'nav-execution-trace',
    key: 'e',
    modifiers: [],
    category: 'vim',
    description: 'Go to Execution Trace (press g first)',
    action: 'view:trace',
    sequence: ['g'],
  },
  {
    id: 'nav-economics',
    key: 'u',
    modifiers: [],
    category: 'vim',
    description: 'Go to Usage & Economics (press g first)',
    action: 'view:economics',
    sequence: ['g'],
  },
  {
    id: 'nav-workflows',
    key: 'w',
    modifiers: [],
    category: 'vim',
    description: 'Go to Workflow Playbooks (press g first)',
    action: 'view:workflows',
    sequence: ['g'],
  },
  {
    id: 'nav-council',
    key: 'c',
    modifiers: [],
    category: 'vim',
    description: 'Go to AI Council (press g first)',
    action: 'view:council',
    sequence: ['g'],
  },
];

/** Group shortcuts by category without duplicates */
function groupByCategory(
  shortcuts: KeyboardShortcut[],
): Record<ShortcutCategory, KeyboardShortcut[]> {
  const groups: Record<ShortcutCategory, KeyboardShortcut[]> = {
    global: [],
    navigation: [],
    chat: [],
    agent: [],
    vim: [],
    settings: [],
  };

  const seen = new Set<string>();
  for (const shortcut of shortcuts) {
    if (seen.has(shortcut.id)) continue;
    seen.add(shortcut.id);
    if (groups[shortcut.category]) {
      groups[shortcut.category].push(shortcut);
    }
  }

  return groups;
}

export function ShortcutHelp({
  isOpen,
  onClose,
  onCustomize,
  onOpenCommandPalette,
  vimModeEnabled = true,
  onToggleVimMode,
  extraShortcuts = [],
}: ShortcutHelpProps) {
  const [activeTab, setActiveTab] = useState<'all' | 'global' | 'agent' | 'vim'>('all');
  const [filterQuery, setFilterQuery] = useState('');

  // Merge built-in, multi-agent operator, and custom shortcuts
  const mergedShortcuts = useMemo(() => {
    const combined = [...GLOBAL_SHORTCUTS, ...MULTI_AGENT_OPERATOR_SHORTCUTS, ...extraShortcuts];
    if (!filterQuery.trim()) return combined;
    const q = filterQuery.trim().toLowerCase();
    return combined.filter(
      (s) =>
        s.description.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.key.toLowerCase().includes(q) ||
        getShortcutDisplay(s.key, s.modifiers).toLowerCase().includes(q),
    );
  }, [extraShortcuts, filterQuery]);

  const groupedShortcuts = useMemo(() => groupByCategory(mergedShortcuts), [mergedShortcuts]);

  // Handle Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const categories: ShortcutCategory[] = [
    'global',
    'navigation',
    'agent',
    'chat',
    'vim',
    'settings',
  ];

  const visibleCategories: ShortcutCategory[] =
    activeTab === 'vim'
      ? ['vim']
      : activeTab === 'global'
        ? ['global']
        : activeTab === 'agent'
          ? ['agent', 'navigation']
          : categories;

  const totalVisibleCount = visibleCategories.reduce(
    (sum, cat) => sum + groupedShortcuts[cat].length,
    0,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts Help"
    >
      {/* Backdrop */}
      <div
        data-testid="shortcut-help-backdrop"
        className="absolute inset-0 bg-black/55 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Modal */}
      <div className="relative w-full max-w-3xl bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-2xl overflow-hidden max-h-[85vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <span className="text-2xl">⌨️</span>
            <div>
              <h2 className="text-xl font-bold text-[var(--text-primary)]">
                Keyboard Shortcuts &amp; Operator Controls
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                Press{' '}
                <kbd className="px-1.5 py-0.5 bg-[var(--bg-secondary)] rounded text-xs font-mono">
                  ?
                </kbd>{' '}
                or{' '}
                <kbd className="px-1.5 py-0.5 bg-[var(--bg-secondary)] rounded text-xs font-mono">
                  F1
                </kbd>{' '}
                for help ·{' '}
                <kbd className="px-1.5 py-0.5 bg-[var(--bg-secondary)] rounded text-xs font-mono">
                  Ctrl+K
                </kbd>{' '}
                for Command Palette
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts help"
            className="p-2 hover:bg-[var(--bg-secondary)] rounded-lg transition-colors text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Tabs & Search Filter */}
        <div className="flex flex-wrap items-center gap-2 p-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'all'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)]'
            }`}
          >
            All Shortcuts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('global')}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'global'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)]'
            }`}
          >
            Global
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agent')}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
              activeTab === 'agent'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)]'
            }`}
          >
            <span>🤖</span> Multi-Agent &amp; Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vim')}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 ${
              activeTab === 'vim'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-card)]'
            }`}
          >
            <span>⌨️</span> Vim Mode
          </button>

          <div className="flex-1 min-w-[160px]">
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              aria-label="Filter shortcuts"
              placeholder="Filter shortcuts..."
              className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-primary)] placeholder-[var(--text-secondary)] outline-none"
            />
          </div>

          {onToggleVimMode && (
            <label className="flex items-center gap-2 text-sm text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={vimModeEnabled}
                onChange={(e) => onToggleVimMode(e.target.checked)}
                className="rounded border-[var(--border)] bg-[var(--bg-card)] text-[var(--accent-primary)]"
              />
              Enable Vim Mode
            </label>
          )}

          {onCustomize && (
            <button
              type="button"
              onClick={onCustomize}
              className="px-3 py-1.5 text-sm rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              Customize
            </button>
          )}
        </div>

        {/* Shortcuts Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {totalVisibleCount === 0 ? (
            <div className="p-8 text-center text-[var(--text-secondary)] text-sm">
              No shortcuts match &ldquo;{filterQuery}&rdquo;
            </div>
          ) : (
            visibleCategories.map((category) => {
              const shortcuts = groupedShortcuts[category];
              if (shortcuts.length === 0) return null;

              return (
                <div key={category} className="mb-6 last:mb-0">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--text-secondary)] uppercase tracking-wider mb-3">
                    <span>{CATEGORY_ICONS[category]}</span>
                    <span>{CATEGORY_LABELS[category]}</span>
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {shortcuts.map((shortcut) => (
                      <div
                        key={shortcut.id}
                        className="flex items-center justify-between gap-2 p-3 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-secondary)]/80 transition-colors"
                      >
                        <span className="text-sm text-[var(--text-primary)]">
                          {shortcut.description}
                          {shortcut.sequence && shortcut.sequence.length > 0 && (
                            <span className="ml-2 text-xs text-[var(--accent-primary)] font-mono">
                              ({shortcut.sequence.join(' → ')} → {shortcut.key})
                            </span>
                          )}
                        </span>
                        <kbd className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-xs font-mono text-[var(--accent-primary)] whitespace-nowrap">
                          {getShortcutDisplay(shortcut.key, shortcut.modifiers)}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}

          {activeTab === 'vim' && (
            <div className="mt-4 p-4 rounded-lg bg-[var(--accent-primary)]/10 border border-[var(--accent-primary)]/20">
              <h4 className="font-bold text-[var(--text-primary)] mb-2">💡 Vim Multi-Agent Navigation</h4>
              <ul className="text-sm text-[var(--text-secondary)] space-y-1">
                <li>
                  • Press <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">g</kbd> then{' '}
                  <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">t</kbd> = Subagent Topology / DAG
                </li>
                <li>
                  • Press <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">g</kbd> then{' '}
                  <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">e</kbd> = Execution Trace
                </li>
                <li>
                  • Press <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">g</kbd> then{' '}
                  <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">u</kbd> = Usage &amp; Economics
                </li>
                <li>
                  • Press <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">g</kbd> then{' '}
                  <kbd className="px-1.5 py-0.5 bg-[var(--bg-card)] rounded text-xs font-mono">Escape</kbd> = Cancel sequence
                </li>
              </ul>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[var(--border)] bg-[var(--bg-secondary)] flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--text-secondary)]">
            Tip: Press{' '}
            <kbd className="px-2 py-1 rounded bg-[var(--bg-card)] border border-[var(--border)] text-xs font-mono">
              Ctrl+K
            </kbd>{' '}
            or{' '}
            <kbd className="px-2 py-1 rounded bg-[var(--bg-card)] border border-[var(--border)] text-xs font-mono">
              ⌘+K
            </kbd>{' '}
            to fuzzy-search agents, subagents, views, scenarios &amp; quick actions
          </p>
          {onOpenCommandPalette && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCommandPalette();
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-mono bg-[var(--accent-primary)] text-white hover:opacity-90 transition-opacity"
            >
              Open Command Palette
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default ShortcutHelp;
