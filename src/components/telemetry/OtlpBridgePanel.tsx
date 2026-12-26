'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ActivityEvent,
  AgentConfig,
  AgentDashboardState,
  SystemStats,
} from '@/lib/types';
import {
  buildNodeOtlpSnippet,
  buildOtlpExportBundle,
  buildOtlpTraceExport,
  buildPythonOtlpSnippet,
  type NormalizedOtlpSessionSummary,
  type OtlpBufferStats,
  type OtlpExportBundle,
  type OtlpResourceSpans,
} from '@/lib/otel-exporter';

export interface OtlpBridgePanelProps {
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  stats?: SystemStats;
  endpointBaseUrl?: string;
  pollIntervalMs?: number;
  onSessionsIngested?: (sessions: NormalizedOtlpSessionSummary[]) => void;
  onDownloadBundle?: (bundle: OtlpExportBundle) => void;
}

type SnippetLanguage = 'python' | 'node';

const COMPATIBLE_BACKENDS = [
  'Grafana Tempo',
  'Jaeger',
  'Honeycomb',
  'Arize Phoenix',
  'Langfuse',
] as const;

const DEFAULT_BUFFER_STATS: OtlpBufferStats = {
  bufferedSpans: 0,
  maxSpans: 1000,
  evictedSpans: 0,
  totalSpansReceived: 0,
  totalBatchesReceived: 0,
  activeTraces: 0,
  lastIngestedAt: null,
};

export default function OtlpBridgePanel({
  agents = [],
  agentStates = {},
  events = [],
  stats,
  endpointBaseUrl,
  pollIntervalMs = 5000,
  onSessionsIngested,
  onDownloadBundle,
}: OtlpBridgePanelProps) {
  const [snippetLang, setSnippetLang] = useState<SnippetLanguage>('python');
  const [bufferStats, setBufferStats] = useState<OtlpBufferStats>(DEFAULT_BUFFER_STATS);
  const [ingestedSessions, setIngestedSessions] = useState<NormalizedOtlpSessionSummary[]>([]);
  const [copiedTarget, setCopiedTarget] = useState<'endpoint' | 'snippet' | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const resolvedOrigin = useMemo(() => {
    if (endpointBaseUrl && endpointBaseUrl.trim()) {
      return endpointBaseUrl.replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return 'http://localhost:3000';
  }, [endpointBaseUrl]);

  const endpointUrl = `${resolvedOrigin}/api/telemetry/otlp`;

  const snippetCode = useMemo(
    () =>
      snippetLang === 'python'
        ? buildPythonOtlpSnippet(resolvedOrigin)
        : buildNodeOtlpSnippet(resolvedOrigin),
    [resolvedOrigin, snippetLang],
  );

  const localPreviewSummary = useMemo(() => {
    if (agents.length === 0) return { traces: 0, spans: 0 };
    const preview = buildOtlpExportBundle({ agents, agentStates, events, stats });
    return {
      traces: preview.summary.traceCount,
      spans: preview.summary.spanCount,
    };
  }, [agents, agentStates, events, stats]);

  const fetchOtlpStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/telemetry/otlp');
      if (!response.ok) return;
      const data = await response.json();
      if (data?.ok) {
        if (data.buffer) {
          setBufferStats(data.buffer as OtlpBufferStats);
        }
        if (Array.isArray(data.sessions)) {
          const nextSessions = data.sessions as NormalizedOtlpSessionSummary[];
          setIngestedSessions(nextSessions);
          onSessionsIngested?.(nextSessions);
        }
      }
    } catch {
      // Keep existing telemetry state when offline or in static preview mode
    }
  }, [onSessionsIngested]);

  useEffect(() => {
    void fetchOtlpStatus();
    if (pollIntervalMs <= 0) return undefined;
    const timer = setInterval(() => {
      void fetchOtlpStatus();
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [fetchOtlpStatus, pollIntervalMs]);

  const handleCopy = useCallback(async (text: string, target: 'endpoint' | 'snippet') => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget((prev) => (prev === target ? null : prev)), 1800);
    } catch {
      setStatusNotice('Clipboard access unavailable in this browser context');
    }
  }, []);

  const handleSendTestTrace = useCallback(async () => {
    setSendingTest(true);
    setStatusNotice(null);
    try {
      const now = Date.now();
      const sampleAgents: AgentConfig[] =
        agents.length > 0
          ? agents
          : [
              {
                id: 'otlp-coordinator',
                name: 'Coordinator',
                emoji: '🛰️',
                color: '#4FC3F7',
                avatar: 'robot',
                model: 'gpt-4o',
                modelProvider: 'openai',
                sessionKey: 'otlp:sample:coordinator',
              },
              {
                id: 'otlp-subagent-research',
                name: 'ResearchSubagent',
                emoji: '🦜',
                color: '#66BB6A',
                avatar: 'glasses',
                model: 'claude-3-7-sonnet',
                modelProvider: 'anthropic',
                isSubagent: true,
                parentId: 'otlp-coordinator',
                rootId: 'otlp-coordinator',
                depth: 1,
                sessionKey: 'otlp:sample:research',
              },
            ];

      const tracePayload = buildOtlpTraceExport({
        agents: sampleAgents,
        agentStates,
        events,
        serviceName: 'agent-monitor-loopback',
        now,
      });

      const response = await fetch('/api/telemetry/otlp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(tracePayload),
      });

      const data = await response.json();
      if (response.ok && data?.ok) {
        if (data.buffer) setBufferStats(data.buffer as OtlpBufferStats);
        if (Array.isArray(data.sessions)) {
          setIngestedSessions(data.sessions as NormalizedOtlpSessionSummary[]);
          onSessionsIngested?.(data.sessions as NormalizedOtlpSessionSummary[]);
        }
        setStatusNotice(`Ingested ${data.ingestedSpans} W3C OTLP spans`);
      } else {
        setStatusNotice(data?.error || 'Failed to push test trace');
      }
    } catch {
      setStatusNotice('Unable to reach /api/telemetry/otlp');
    } finally {
      setSendingTest(false);
    }
  }, [agents, agentStates, events, onSessionsIngested]);

  const handleDownloadOtlpJson = useCallback(async () => {
    setDownloading(true);
    setStatusNotice(null);
    try {
      let serverResourceSpans: OtlpResourceSpans[] = [];
      try {
        const res = await fetch('/api/telemetry/otlp?format=otlp');
        if (res.ok) {
          const remoteBundle = await res.json();
          if (Array.isArray(remoteBundle?.resourceSpans)) {
            serverResourceSpans = remoteBundle.resourceSpans as OtlpResourceSpans[];
          }
        }
      } catch {
        // Proceed with local agent export if API fetch is unavailable
      }

      const bundle = buildOtlpExportBundle({
        agents,
        agentStates,
        events,
        stats,
        additionalResourceSpans: serverResourceSpans,
      });

      onDownloadBundle?.(bundle);

      const serialized = JSON.stringify(bundle, null, 2);
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([serialized], { type: 'application/json' });
        const blobUrl = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = blobUrl;
        anchor.download = `agent-monitor-otlp-trace-${bundle.exportedAt}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(blobUrl);
        }
      }

      setStatusNotice(
        `Exported ${bundle.summary.spanCount} spans across ${bundle.summary.traceCount} W3C trace(s)`,
      );
    } finally {
      setDownloading(false);
    }
  }, [agents, agentStates, events, onDownloadBundle, stats]);

  const bufferRatio = Math.min(
    100,
    Math.round((bufferStats.bufferedSpans / Math.max(1, bufferStats.maxSpans)) * 100),
  );

  return (
    <section
      aria-label="OpenTelemetry OTLP Bridge"
      className="rounded-xl p-4 space-y-4"
      style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            className="font-pixel text-sm flex items-center gap-2"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>🛰️</span>
            <span>OTLP Trace Bridge</span>
          </h2>
          <p className="text-[11px] font-mono mt-1" style={{ color: 'var(--text-secondary)' }}>
            W3C TraceContext • Bidirectional OTLP/JSON • GenAI Semantic Conventions
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="send-test-otlp"
            onClick={() => void handleSendTestTrace()}
            disabled={sendingTest}
            className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono transition-opacity disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-secondary)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {sendingTest ? 'Sending...' : 'Send Test Trace'}
          </button>

          <button
            type="button"
            data-testid="download-otlp-json"
            onClick={() => void handleDownloadOtlpJson()}
            disabled={downloading}
            className="px-3 py-1.5 rounded-lg text-[11px] font-mono font-semibold transition-opacity disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-primary)', color: '#000' }}
          >
            {downloading ? 'Preparing...' : '⬇ Download OTLP Trace JSON'}
          </button>
        </div>
      </div>

      {/* Live Counters */}
      <div className="grid grid-cols-3 gap-2.5">
        <div
          className="rounded-lg p-2.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            Ingested Spans
          </div>
          <div
            data-testid="otlp-ingested-spans"
            className="text-lg font-mono font-bold mt-0.5"
            style={{ color: 'var(--accent-primary)' }}
          >
            {bufferStats.totalSpansReceived.toLocaleString()}
          </div>
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            Buffer {bufferStats.bufferedSpans}/{bufferStats.maxSpans} ({bufferRatio}%)
          </div>
        </div>

        <div
          className="rounded-lg p-2.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            W3C Traces
          </div>
          <div
            data-testid="otlp-active-traces"
            className="text-lg font-mono font-bold mt-0.5"
            style={{ color: 'var(--accent-success)' }}
          >
            {bufferStats.activeTraces + localPreviewSummary.traces}
          </div>
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            {localPreviewSummary.spans} local spans ready
          </div>
        </div>

        <div
          className="rounded-lg p-2.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            External Sessions
          </div>
          <div
            data-testid="otlp-session-count"
            className="text-lg font-mono font-bold mt-0.5"
            style={{ color: 'var(--accent-warning)' }}
          >
            {ingestedSessions.length}
          </div>
          <div className="text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
            {ingestedSessions.filter((s) => s.isSubagent).length} subagent(s)
          </div>
        </div>
      </div>

      {/* Endpoint Configuration */}
      <div
        className="rounded-lg p-3 space-y-2"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
            Live OTLP/HTTP JSON Ingest Endpoint
          </span>
          <button
            type="button"
            data-testid="copy-otlp-endpoint"
            onClick={() => void handleCopy(endpointUrl, 'endpoint')}
            className="text-[10px] font-mono px-2 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--bg-card)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {copiedTarget === 'endpoint' ? 'Copied!' : 'Copy URL'}
          </button>
        </div>

        <code
          data-testid="otlp-endpoint-url"
          className="block text-xs font-mono break-all select-all"
          style={{ color: 'var(--text-primary)' }}
        >
          POST {endpointUrl}
        </code>

        <div className="flex flex-wrap gap-1.5 pt-1">
          {COMPATIBLE_BACKENDS.map((backend) => (
            <span
              key={backend}
              className="text-[10px] font-mono px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              {backend}
            </span>
          ))}
        </div>
      </div>

      {/* Exporter Code Snippet Switcher */}
      <div
        className="rounded-lg p-3 space-y-2"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <button
              type="button"
              data-testid="snippet-tab-python"
              onClick={() => setSnippetLang('python')}
              className="text-[10px] font-mono px-2.5 py-1 rounded-md transition-colors"
              style={{
                backgroundColor: snippetLang === 'python' ? 'var(--accent-primary)' : 'var(--bg-card)',
                color: snippetLang === 'python' ? '#000' : 'var(--text-secondary)',
              }}
            >
              Python OTel
            </button>
            <button
              type="button"
              data-testid="snippet-tab-node"
              onClick={() => setSnippetLang('node')}
              className="text-[10px] font-mono px-2.5 py-1 rounded-md transition-colors"
              style={{
                backgroundColor: snippetLang === 'node' ? 'var(--accent-primary)' : 'var(--bg-card)',
                color: snippetLang === 'node' ? '#000' : 'var(--text-secondary)',
              }}
            >
              Node / TS OTel
            </button>
          </div>

          <button
            type="button"
            data-testid="copy-otlp-snippet"
            onClick={() => void handleCopy(snippetCode, 'snippet')}
            className="text-[10px] font-mono px-2 py-0.5 rounded"
            style={{
              backgroundColor: 'var(--bg-card)',
              color: 'var(--accent-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {copiedTarget === 'snippet' ? 'Copied!' : 'Copy Snippet'}
          </button>
        </div>

        <pre
          data-testid="otlp-exporter-snippet"
          className="text-[11px] font-mono overflow-x-auto p-2.5 rounded-lg leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-primary)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
          }}
        >
          <code>{snippetCode}</code>
        </pre>
      </div>

      {/* Live Ingested External OTLP Sessions */}
      {ingestedSessions.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
            Streamed OTLP Agent / Subagent Sessions
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {ingestedSessions.slice(0, 6).map((session) => (
              <div
                key={session.sessionKey}
                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="min-w-0 truncate" style={{ color: 'var(--text-primary)' }}>
                  {session.isSubagent ? '↳ ' : ''}
                  {session.emoji} {session.name}{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>
                    [{session.framework} • {session.model}]
                  </span>
                </div>
                <div className="shrink-0 text-[10px]" style={{ color: 'var(--accent-primary)' }}>
                  {session.totalTokens.toLocaleString()} tok • {session.traceId.slice(0, 8)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          data-testid="otlp-status-notice"
          className="text-[11px] font-mono px-2.5 py-1.5 rounded-lg"
          style={{
            backgroundColor: 'var(--bg-secondary)',
            color: 'var(--accent-success)',
            border: '1px solid var(--border)',
          }}
        >
          {statusNotice}
        </div>
      )}
    </section>
  );
}

