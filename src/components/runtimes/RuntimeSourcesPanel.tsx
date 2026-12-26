'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GatewaySessionInfo } from '@/lib/gateway-client';
import { formatTokens } from '@/lib/state-mapper';
import type {
  RuntimeHealthStatus,
  RuntimesDiscoveryResponse,
  RuntimeSourceId,
  RuntimeSourceSummary,
} from '@/lib/runtime-adapters/types';

const STORAGE_KEY = 'agent-monitor:runtime-sources-enabled';

export interface RuntimeSourcesPanelProps {
  /** Poll interval in ms (`0` disables background polling). Default: 10000ms. */
  pollIntervalMs?: number;
  /** Whether to request merged `GatewaySessionInfo[]` when polling `/api/runtimes`. */
  includeSessions?: boolean;
  /** Optional preloaded discovery payload (useful for SSR or controlled testing). */
  initialData?: RuntimesDiscoveryResponse | null;
  /** Callback fired whenever normalized multi-runtime sessions update. */
  onSessionsChange?: (
    sessions: GatewaySessionInfo[],
    discovery: RuntimesDiscoveryResponse,
  ) => void;
  /** Callback fired when a runtime source is toggled on or off. */
  onSourceToggle?: (sourceId: RuntimeSourceId, enabled: boolean) => void;
  className?: string;
}

type SnippetTab = 'curl' | 'typescript';

const FALLBACK_SOURCES: RuntimeSourceSummary[] = [
  {
    id: 'openclaw',
    label: 'OpenClaw Gateway',
    emoji: '🦞',
    description: 'Local OpenClaw WebSocket gateway & subagent sessions',
    available: false,
    enabled: true,
    status: 'unavailable',
    sessionCount: 0,
    mainSessionCount: 0,
    subagentCount: 0,
    activeSessionCount: 0,
    totalTokens: 0,
    detectedPath: null,
    lastUpdatedAt: null,
  },
  {
    id: 'claude-code',
    label: 'Claude Code',
    emoji: '🟠',
    description: 'Local ~/.claude/projects transcripts & sidechain subagents (<= 24h)',
    available: false,
    enabled: true,
    status: 'unavailable',
    sessionCount: 0,
    mainSessionCount: 0,
    subagentCount: 0,
    activeSessionCount: 0,
    totalTokens: 0,
    detectedPath: null,
    lastUpdatedAt: null,
  },
  {
    id: 'copilot-cli',
    label: 'GitHub Copilot',
    emoji: '🐙',
    description: 'Local ~/.copilot/session-state events, tools & background agents (<= 24h)',
    available: false,
    enabled: true,
    status: 'unavailable',
    sessionCount: 0,
    mainSessionCount: 0,
    subagentCount: 0,
    activeSessionCount: 0,
    totalTokens: 0,
    detectedPath: null,
    lastUpdatedAt: null,
  },
  {
    id: 'codex',
    label: 'Codex',
    emoji: '🟢',
    description: 'Local ~/.codex/sessions rollouts, shell spans & token usage (<= 24h)',
    available: false,
    enabled: true,
    status: 'unavailable',
    sessionCount: 0,
    mainSessionCount: 0,
    subagentCount: 0,
    activeSessionCount: 0,
    totalTokens: 0,
    detectedPath: null,
    lastUpdatedAt: null,
  },
  {
    id: 'webhook',
    label: 'Webhook Subagent Farm',
    emoji: '📡',
    description: 'Remote HTTP push ingest for LangGraph, CrewAI, AutoGen & worker farms',
    available: true,
    enabled: true,
    status: 'idle',
    sessionCount: 0,
    mainSessionCount: 0,
    subagentCount: 0,
    activeSessionCount: 0,
    totalTokens: 0,
    detectedPath: '/api/telemetry/ingest',
    lastUpdatedAt: null,
  },
];

function getStatusPillStyle(status: RuntimeHealthStatus): {
  label: string;
  dotColor: string;
  textColor: string;
  borderColor: string;
  pulse: boolean;
} {
  switch (status) {
    case 'online':
      return {
        label: 'ONLINE',
        dotColor: 'var(--accent-success)',
        textColor: 'var(--accent-success)',
        borderColor: 'var(--accent-success)',
        pulse: true,
      };
    case 'idle':
      return {
        label: 'READY',
        dotColor: 'var(--accent-primary)',
        textColor: 'var(--accent-primary)',
        borderColor: 'var(--accent-primary)',
        pulse: false,
      };
    case 'error':
      return {
        label: 'ERROR',
        dotColor: 'var(--accent-danger)',
        textColor: 'var(--accent-danger)',
        borderColor: 'var(--accent-danger)',
        pulse: false,
      };
    case 'disabled':
      return {
        label: 'OFF',
        dotColor: 'var(--text-secondary)',
        textColor: 'var(--text-secondary)',
        borderColor: 'var(--border)',
        pulse: false,
      };
    case 'unavailable':
    default:
      return {
        label: 'NOT FOUND',
        dotColor: 'var(--text-secondary)',
        textColor: 'var(--text-secondary)',
        borderColor: 'var(--border)',
        pulse: false,
      };
  }
}

export function buildCurlIngestSnippet(origin: string): string {
  return `curl -X POST "${origin}/api/telemetry/ingest" \\
  -H "Content-Type: application/json" \\
  -H "Origin: ${origin}" \\
  -d '{
    "events": [
      {
        "sessionId": "farm-coord-01",
        "name": "Lead Orchestrator",
        "framework": "langgraph",
        "workflowName": "nightly-eval",
        "model": "claude-sonnet-4-20250514",
        "behavior": "meeting",
        "inputTokens": 18400,
        "outputTokens": 3200
      },
      {
        "sessionId": "farm-sub-01",
        "parentSessionId": "farm-coord-01",
        "name": "Repo Researcher",
        "framework": "langgraph",
        "workflowName": "nightly-eval",
        "model": "gpt-5.3-codex",
        "eventType": "tool_start",
        "toolName": "web_search",
        "inputTokens": 6200,
        "outputTokens": 950
      }
    ]
  }'`;
}

export function buildTypeScriptSdkSnippet(origin: string): string {
  return `const ORIGIN = "${origin}";

export async function pushSubagentTelemetry(events: Array<{
  sessionId: string;
  parentSessionId?: string;
  name: string;
  framework?: string;
  workflowName?: string;
  model?: string;
  eventType?: "heartbeat" | "tool_start" | "tool_end" | "task_complete";
  toolName?: string | null;
  inputTokens?: number;
  outputTokens?: number;
}>) {
  const res = await fetch(\`\${ORIGIN}/api/telemetry/ingest\`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": ORIGIN,
    },
    body: JSON.stringify({ events }),
  });
  return res.json();
}`;
}

function readStoredToggles(): Partial<Record<RuntimeSourceId, boolean>> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Partial<Record<RuntimeSourceId, boolean>>;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeStoredToggles(sources: RuntimeSourceSummary[]): void {
  if (typeof window === 'undefined') return;
  try {
    const map: Record<string, boolean> = {};
    for (const s of sources) {
      map[s.id] = s.enabled;
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export default function RuntimeSourcesPanel({
  pollIntervalMs = 10000,
  includeSessions = false,
  initialData = null,
  onSessionsChange,
  onSourceToggle,
  className = '',
}: RuntimeSourcesPanelProps) {
  const [discovery, setDiscovery] = useState<RuntimesDiscoveryResponse | null>(initialData);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [togglingSource, setTogglingSource] = useState<RuntimeSourceId | null>(null);
  const [showSdkDrawer, setShowSdkDrawer] = useState<boolean>(false);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('curl');
  const [copied, setCopied] = useState<boolean>(false);
  const [pingSending, setPingSending] = useState<boolean>(false);
  const syncedInitialStorageRef = useRef<boolean>(false);

  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const applyDiscovery = useCallback(
    (data: RuntimesDiscoveryResponse) => {
      setDiscovery(data);
      writeStoredToggles(data.sources);
      if (data.sessions && onSessionsChange) {
        onSessionsChange(data.sessions, data);
      }
    },
    [onSessionsChange],
  );

  const fetchRuntimes = useCallback(async () => {
    try {
      const qs = includeSessions ? '?includeSessions=1' : '';
      const resp = await fetch(`/api/runtimes${qs}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as RuntimesDiscoveryResponse;
      if (data?.ok) {
        applyDiscovery(data);
      }
    } catch {
      // Keep last known snapshot on transient poll errors
    } finally {
      setLoading(false);
    }
  }, [applyDiscovery, includeSessions]);

  useEffect(() => {
    if (initialData) {
      setLoading(false);
    } else {
      const stored = readStoredToggles();
      if (stored && !syncedInitialStorageRef.current) {
        syncedInitialStorageRef.current = true;
        void fetch('/api/runtimes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabledSources: stored,
            includeSessions,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data: RuntimesDiscoveryResponse | null) => {
            if (data?.ok) {
              applyDiscovery(data);
              setLoading(false);
            } else {
              void fetchRuntimes();
            }
          })
          .catch(() => {
            void fetchRuntimes();
          });
      } else {
        void fetchRuntimes();
      }
    }

    if (pollIntervalMs <= 0) return;
    const timer = setInterval(() => {
      void fetchRuntimes();
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [applyDiscovery, fetchRuntimes, includeSessions, initialData, pollIntervalMs]);

  const handleToggle = useCallback(
    async (sourceId: RuntimeSourceId, nextEnabled: boolean) => {
      setTogglingSource(sourceId);

      // Optimistic UI update
      setDiscovery((prev) => {
        if (!prev) return prev;
        const nextSources = prev.sources.map((s) =>
          s.id === sourceId
            ? {
                ...s,
                enabled: nextEnabled,
                status: (nextEnabled
                  ? s.available
                    ? s.sessionCount > 0
                      ? 'online'
                      : 'idle'
                    : 'unavailable'
                  : 'disabled') as RuntimeHealthStatus,
              }
            : s,
        );
        writeStoredToggles(nextSources);
        return { ...prev, sources: nextSources };
      });

      onSourceToggle?.(sourceId, nextEnabled);

      try {
        const resp = await fetch('/api/runtimes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: sourceId,
            enabled: nextEnabled,
            includeSessions,
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as RuntimesDiscoveryResponse;
          if (data?.ok) {
            applyDiscovery(data);
          }
        }
      } catch {
        // Keep optimistic state locally if server request fails
      } finally {
        setTogglingSource(null);
      }
    },
    [applyDiscovery, includeSessions, onSourceToggle],
  );

  const activeSnippet = useMemo(
    () =>
      snippetTab === 'curl'
        ? buildCurlIngestSnippet(origin)
        : buildTypeScriptSdkSnippet(origin),
    [origin, snippetTab],
  );

  const handleCopySnippet = useCallback(async () => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(activeSnippet);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      setCopied(false);
    }
  }, [activeSnippet]);

  const handleSendTestPing = useCallback(async () => {
    setPingSending(true);
    try {
      const resp = await fetch('/api/telemetry/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              sessionId: 'demo-farm-lead',
              name: 'Farm Orchestrator',
              framework: 'langgraph',
              workflowName: 'live-check',
              model: 'claude-sonnet-4-20250514',
              behavior: 'meeting',
              inputTokens: 4200,
              outputTokens: 860,
            },
            {
              sessionId: 'demo-farm-sub-1',
              parentSessionId: 'demo-farm-lead',
              name: 'Search Subagent',
              framework: 'langgraph',
              workflowName: 'live-check',
              model: 'gpt-5.3-codex',
              eventType: 'tool_start',
              toolName: 'web_search',
              inputTokens: 1900,
              outputTokens: 410,
            },
          ],
        }),
      });
      if (resp.ok) {
        await fetchRuntimes();
      }
    } catch {
      // Ignore network errors in test ping
    } finally {
      setPingSending(false);
    }
  }, [fetchRuntimes]);

  const sources = discovery?.sources ?? FALLBACK_SOURCES;
  const totals = discovery?.totals ?? {
    availableSources: sources.filter((s) => s.available).length,
    enabledSources: sources.filter((s) => s.enabled).length,
    totalSessions: 0,
    mainSessions: 0,
    subagentSessions: 0,
    activeSessions: 0,
    totalTokens: 0,
  };

  return (
    <section className={className} aria-label="Multi-Runtime Sources">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2
          className="font-pixel text-sm flex items-center gap-2"
          style={{ color: 'var(--text-primary)' }}
        >
          <span>🔌</span>
          <span>Runtime Sources</span>
        </h2>
        <div className="flex items-center gap-2">
          <span
            className="text-[10px] font-mono px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            {totals.totalSessions} sess • {totals.subagentSessions} sub
          </span>
          <button
            type="button"
            onClick={() => void fetchRuntimes()}
            className="text-[10px] font-mono px-2 py-1 rounded-md transition-colors"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
            title="Refresh runtime discovery"
          >
            {loading ? '...' : 'Refresh'}
          </button>
        </div>
      </div>

      <div
        className="rounded-xl p-3 space-y-2.5"
        style={{
          backgroundColor: 'var(--bg-card)',
          border: '1px solid var(--border)',
        }}
      >
        {/* Top Live Health Pills Strip */}
        <div className="flex flex-wrap gap-1.5 pb-1">
          {sources.map((src) => {
            const pill = getStatusPillStyle(src.status);
            return (
              <span
                key={`pill-${src.id}`}
                data-testid={`health-pill-${src.id}`}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  color: pill.textColor,
                  border: `1px solid ${pill.borderColor}`,
                }}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${pill.pulse ? 'animate-pulse-glow' : ''}`}
                  style={{ backgroundColor: pill.dotColor }}
                />
                <span>{src.label}</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  ({src.sessionCount})
                </span>
              </span>
            );
          })}
        </div>

        {/* Per-Source Rows with Enable Toggles & Subagent Breakdown */}
        <div className="space-y-2">
          {sources.map((src) => {
            const pill = getStatusPillStyle(src.status);
            const busy = togglingSource === src.id;
            return (
              <div
                key={src.id}
                data-testid={`runtime-row-${src.id}`}
                className="rounded-xl p-2.5 flex items-center justify-between gap-3 transition-colors"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                  opacity: src.enabled ? 1 : 0.65,
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm" aria-hidden="true">
                      {src.emoji}
                    </span>
                    <span
                      className="text-xs font-semibold truncate"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {src.label}
                    </span>
                    <span
                      className="text-[9px] font-mono px-1.5 py-0.5 rounded uppercase"
                      style={{
                        color: pill.textColor,
                        border: `1px solid ${pill.borderColor}`,
                      }}
                    >
                      {pill.label}
                    </span>
                  </div>

                  <div
                    className="text-[10px] font-mono mt-1 truncate"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {src.mainSessionCount} main • {src.subagentCount} subagent
                    {src.subagentCount === 1 ? '' : 's'}
                    {src.activeSessionCount > 0 ? ` • ${src.activeSessionCount} active` : ''}
                    {src.totalTokens > 0 ? ` • ${formatTokens(src.totalTokens)} tok` : ''}
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={src.enabled}
                  aria-label={`Enable ${src.label}`}
                  disabled={busy}
                  onClick={() => void handleToggle(src.id, !src.enabled)}
                  className={`w-10 h-5 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
                    src.enabled ? 'bg-[var(--accent-success)]' : 'bg-[var(--border)]'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                      src.enabled ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Remote Subagent Farm Webhook Ingest Snippet Drawer */}
        <div
          className="rounded-xl p-2.5 space-y-2.5"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowSdkDrawer((prev) => !prev)}
              aria-expanded={showSdkDrawer}
              className="text-left text-xs font-mono flex items-center gap-1.5"
              style={{ color: 'var(--accent-primary)' }}
            >
              <span>{showSdkDrawer ? '▾' : '▸'}</span>
              <span>Remote Subagent Farm Ingest SDK</span>
            </button>

            <button
              type="button"
              disabled={pingSending}
              onClick={() => void handleSendTestPing()}
              className="text-[10px] font-mono px-2 py-1 rounded-md disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border)',
              }}
            >
              {pingSending ? 'Pinging...' : 'Test Ping'}
            </button>
          </div>

          {showSdkDrawer && (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSnippetTab('curl');
                      setCopied(false);
                    }}
                    className="text-[10px] font-mono px-2 py-1 rounded-md"
                    style={{
                      backgroundColor:
                        snippetTab === 'curl' ? 'var(--accent-primary)' : 'transparent',
                      color: snippetTab === 'curl' ? '#000' : 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    curl
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSnippetTab('typescript');
                      setCopied(false);
                    }}
                    className="text-[10px] font-mono px-2 py-1 rounded-md"
                    style={{
                      backgroundColor:
                        snippetTab === 'typescript'
                          ? 'var(--accent-primary)'
                          : 'transparent',
                      color:
                        snippetTab === 'typescript' ? '#000' : 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    TypeScript SDK
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopySnippet()}
                  data-testid="copy-ingest-snippet"
                  className="text-[10px] font-mono px-2.5 py-1 rounded-md"
                  style={{
                    backgroundColor: copied
                      ? 'var(--accent-success)'
                      : 'var(--accent-primary)',
                    color: '#000',
                  }}
                >
                  {copied ? 'Copied!' : 'Copy snippet'}
                </button>
              </div>

              <pre
                data-testid="ingest-snippet-code"
                className="text-[10px] font-mono p-2.5 rounded-lg overflow-x-auto leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              >
                <code>{activeSnippet}</code>
              </pre>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
