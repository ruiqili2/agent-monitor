'use client';

// ============================================================================
// RunSummaryExporter — Modal / Card Preview & Exporter for Workflow Run Reports
// 1-click Copy Markdown, Download .md, and Download .json for GitHub PRs/Issues.
// ============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  generateWorkflowRunReport,
  type SwarmKeyframe,
  type WorkflowRunReport,
} from '@/lib/flight-recorder';
import type { AgentConfig, AgentDashboardState } from '@/lib/types';
import { formatTokens } from '@/lib/state-mapper';

export interface RunSummaryExporterProps {
  /** Pre-computed report; if omitted, generated from `frames` / `agents` / `agentStates` */
  report?: WorkflowRunReport;
  frames?: SwarmKeyframe[];
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  title?: string;
  /** Controls visibility when rendered as a modal (defaults to `true`) */
  isOpen?: boolean;
  /** Render as overlay modal or inline card (defaults to `'modal'` if `onClose` is set, else `'card'`) */
  mode?: 'modal' | 'card';
  onClose?: () => void;
  filenamePrefix?: string;
  onDownload?: (format: 'md' | 'json', content: string, filename: string) => void;
  className?: string;
}

function triggerFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const hasObjectUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  const url = hasObjectUrl
    ? URL.createObjectURL(blob)
    : `data:${mimeType},${encodeURIComponent(content)}`;

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (hasObjectUrl && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  }
  return false;
}

export function RunSummaryExporter({
  report,
  frames = [],
  agents,
  agentStates,
  title,
  isOpen = true,
  mode,
  onClose,
  filenamePrefix = 'workflow-run-report',
  onDownload,
  className = '',
}: RunSummaryExporterProps) {
  const effectiveMode = mode ?? (onClose ? 'modal' : 'card');
  const [previewTab, setPreviewTab] = useState<'markdown' | 'json'>('markdown');
  const [copiedState, setCopiedState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const activeReport = useMemo<WorkflowRunReport>(() => {
    if (report) return report;
    return generateWorkflowRunReport({
      frames,
      agents,
      agentStates,
      title,
    });
  }, [report, frames, agents, agentStates, title]);

  if (!isOpen) return null;

  const dateStamp = activeReport.generatedAt.slice(0, 19).replace(/[:T]/g, '-');
  const safePrefix =
    filenamePrefix.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') ||
    'workflow-run-report';

  const handleCopyMarkdown = async () => {
    try {
      const ok = await copyTextToClipboard(activeReport.markdown);
      setCopiedState(ok ? 'copied' : 'failed');
    } catch {
      setCopiedState('failed');
    }
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedState('idle');
    }, 2000);
  };

  const handleDownloadMd = () => {
    const filename = `${safePrefix}-${dateStamp}.md`;
    triggerFileDownload(
      activeReport.markdown,
      filename,
      'text/markdown;charset=utf-8',
    );
    onDownload?.('md', activeReport.markdown, filename);
  };

  const handleDownloadJson = () => {
    const filename = `${safePrefix}-${dateStamp}.json`;
    triggerFileDownload(
      activeReport.json,
      filename,
      'application/json;charset=utf-8',
    );
    onDownload?.('json', activeReport.json, filename);
  };

  const cardBody = (
    <div
      data-testid="run-summary-exporter"
      className={`w-full overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg-primary)] shadow-2xl ${
        effectiveMode === 'modal' ? 'max-w-3xl' : ''
      } ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            {activeReport.title}
          </h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Multi-agent workflow run summary — ready to paste into a GitHub PR or Issue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void handleCopyMarkdown();
            }}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all hover:opacity-90"
            style={{
              backgroundColor:
                copiedState === 'copied'
                  ? 'var(--accent-success)'
                  : 'var(--accent-primary)',
              color: '#0a0a0f',
            }}
          >
            {copiedState === 'copied'
              ? 'Copied!'
              : copiedState === 'failed'
                ? 'Copy Failed'
                : 'Copy Markdown'}
          </button>

          <button
            type="button"
            onClick={handleDownloadMd}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)]"
          >
            Download .md
          </button>

          <button
            type="button"
            onClick={handleDownloadJson}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)]"
          >
            Download .json
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close exporter"
              className="rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:bg-white/10 hover:text-[var(--text-primary)]"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 px-6 py-3">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2">
          <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
            Duration
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--text-primary)]">
            {activeReport.timeRange.durationFormatted}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2">
          <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
            Peak Concurrency
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--accent-primary)]">
            {activeReport.concurrency.peakActiveAgents} active (
            {activeReport.concurrency.peakActiveSubagents} sub)
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2">
          <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
            Tasks
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--accent-success)]">
            {activeReport.tasks.completed} ok
            {activeReport.tasks.failed > 0 && (
              <span className="text-[var(--accent-danger)]">
                {' '}
                / {activeReport.tasks.failed} fail
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2">
          <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
            Tokens
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--accent-warning)]">
            {formatTokens(activeReport.tokens.totalTokens)}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] px-3 py-2">
          <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
            Milestones
          </div>
          <div className="text-sm font-semibold font-mono text-[var(--accent-info)]">
            {activeReport.milestones.length}
          </div>
        </div>
      </div>

      {/* Format Tabs */}
      <div className="flex items-center border-b border-[var(--border)] px-6">
        <button
          type="button"
          onClick={() => setPreviewTab('markdown')}
          className={`px-3 py-2.5 text-xs font-medium transition-colors ${
            previewTab === 'markdown'
              ? 'border-b-2 border-[var(--accent-primary)] text-[var(--accent-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          Markdown Preview (.md)
        </button>
        <button
          type="button"
          onClick={() => setPreviewTab('json')}
          className={`px-3 py-2.5 text-xs font-medium transition-colors ${
            previewTab === 'json'
              ? 'border-b-2 border-[var(--accent-primary)] text-[var(--accent-primary)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          JSON Payload (.json)
        </button>
      </div>

      {/* Report Content Preview */}
      <div className="max-h-[55vh] overflow-y-auto p-6">
        <pre
          data-testid="report-preview-content"
          className="overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 text-xs font-mono leading-relaxed text-[var(--text-primary)]"
        >
          {previewTab === 'markdown' ? activeReport.markdown : activeReport.json}
        </pre>
      </div>
    </div>
  );

  if (effectiveMode === 'modal') {
    return (
      <div
        data-testid="run-summary-exporter-backdrop"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4 backdrop-blur-sm"
        onClick={onClose}
      >
        {cardBody}
      </div>
    );
  }

  return cardBody;
}

export default RunSummaryExporter;
