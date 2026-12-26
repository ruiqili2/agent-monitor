'use client';

import { useMemo, useState } from 'react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import { formatRelativeTime, formatTokens } from '@/lib/state-mapper';
import {
  DEFAULT_GUARDRAIL_POLICY,
  evaluateGuardrails,
  formatCooldownSeconds,
  loadGuardrailPolicy,
  normalizeGuardrailPolicy,
  resetGuardrailPolicy,
  saveGuardrailPolicy,
  type GuardrailAlert,
  type GuardrailEvaluation,
  type GuardrailPolicy,
  type GuardrailRemediation,
  type GuardrailSeverity,
} from '@/lib/guardrails';

export interface GuardrailsAlertCenterProps {
  /** Pre-computed evaluation; if omitted (or when thresholds are edited with agents supplied), computed live */
  evaluation?: GuardrailEvaluation;
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  /** Optional controlled policy override */
  policy?: Partial<GuardrailPolicy>;
  onPolicyChange?: (nextPolicy: GuardrailPolicy) => void;
  /** Optional controlled acknowledge/dismiss sets */
  acknowledgedIds?: ReadonlySet<string> | string[];
  dismissedIds?: ReadonlySet<string> | string[];
  onAcknowledgeAlert?: (alertId: string) => void;
  onDismissAlert?: (alertId: string) => void;
  onClearDismissed?: () => void;
  /** 1-click remediation callbacks */
  onRestartAgent?: (agentId: string) => void | Promise<void>;
  onFocusAgent?: (agentId: string) => void;
  onChatSteer?: (agentId: string, directive: string, remediation: GuardrailRemediation) => void;
  onPauseAutowork?: () => void | Promise<void>;
  className?: string;
}

type SeverityFilter = 'all' | GuardrailSeverity;

function toSet(value?: ReadonlySet<string> | string[]): Set<string> {
  if (!value) return new Set();
  return value instanceof Set ? new Set(value) : new Set(value);
}

function severityAccent(severity: GuardrailSeverity): string {
  switch (severity) {
    case 'critical':
      return 'var(--accent-danger)';
    case 'warning':
      return 'var(--accent-warning)';
    case 'info':
      return 'var(--accent-primary)';
  }
}

function categoryBadgeLabel(category: GuardrailAlert['category']): string {
  switch (category) {
    case 'rate_limit':
      return '429 / Rate Limit';
    case 'concurrency_saturation':
      return 'Concurrency';
    case 'context_cliff':
      return 'Context Cliff';
    case 'runaway_tokens':
      return 'Runaway Burn';
    case 'zombie_subagent':
      return 'Zombie / Orphan';
    case 'error_cascade':
      return 'Error Cascade';
  }
}

export default function GuardrailsAlertCenter({
  evaluation,
  agents = [],
  agentStates = {},
  events = [],
  policy: controlledPolicy,
  onPolicyChange,
  acknowledgedIds,
  dismissedIds,
  onAcknowledgeAlert,
  onDismissAlert,
  onClearDismissed,
  onRestartAgent,
  onFocusAgent,
  onChatSteer,
  onPauseAutowork,
  className = '',
}: GuardrailsAlertCenterProps) {
  const [localPolicy, setLocalPolicy] = useState<GuardrailPolicy>(() =>
    controlledPolicy ? normalizeGuardrailPolicy(controlledPolicy) : loadGuardrailPolicy(),
  );
  const [hasEditedThresholds, setHasEditedThresholds] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [showThresholds, setShowThresholds] = useState(true);
  const [localAckIds, setLocalAckIds] = useState<Set<string>>(() => new Set());
  const [localDismissedIds, setLocalDismissedIds] = useState<Set<string>>(() => new Set());
  const [actionFeedback, setActionFeedback] = useState<Record<string, string>>({});

  const effectivePolicy = useMemo(() => {
    if (controlledPolicy && !hasEditedThresholds) {
      return normalizeGuardrailPolicy(controlledPolicy);
    }
    return localPolicy;
  }, [controlledPolicy, hasEditedThresholds, localPolicy]);

  const report = useMemo(() => {
    if (evaluation && (!hasEditedThresholds || agents.length === 0)) {
      return evaluation;
    }
    return evaluateGuardrails(agents, agentStates, events, { policy: effectivePolicy });
  }, [evaluation, hasEditedThresholds, agents, agentStates, events, effectivePolicy]);

  const agentLookup = useMemo(() => {
    const map = new Map<string, AgentConfig>();
    for (const agent of agents) {
      map.set(agent.id, agent);
    }
    return map;
  }, [agents]);

  const ackSet = useMemo(
    () => (acknowledgedIds ? toSet(acknowledgedIds) : localAckIds),
    [acknowledgedIds, localAckIds],
  );
  const dismissedSet = useMemo(
    () => (dismissedIds ? toSet(dismissedIds) : localDismissedIds),
    [dismissedIds, localDismissedIds],
  );

  const updateThreshold = (patch: Partial<GuardrailPolicy>) => {
    setHasEditedThresholds(true);
    const next = saveGuardrailPolicy({
      ...effectivePolicy,
      ...patch,
    });
    setLocalPolicy(next);
    onPolicyChange?.(next);
  };

  const handleResetPolicy = () => {
    setHasEditedThresholds(true);
    const defaults = resetGuardrailPolicy();
    setLocalPolicy(defaults);
    onPolicyChange?.(defaults);
  };

  const handleAcknowledge = (alertId: string) => {
    setLocalAckIds((prev) => {
      const next = new Set(prev);
      if (next.has(alertId)) {
        next.delete(alertId);
      } else {
        next.add(alertId);
      }
      return next;
    });
    onAcknowledgeAlert?.(alertId);
  };

  const handleDismiss = (alertId: string) => {
    setLocalDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(alertId);
      return next;
    });
    onDismissAlert?.(alertId);
  };

  const handleRestoreDismissed = () => {
    setLocalDismissedIds(new Set());
    onClearDismissed?.();
  };

  const recordFeedback = (alertId: string, label: string) => {
    setActionFeedback((prev) => ({ ...prev, [alertId]: label }));
  };

  const handlePrimaryRemediation = (alert: GuardrailAlert) => {
    const primaryAgentId = alert.affectedAgentIds[0];

    switch (alert.remediation) {
      case 'compact': {
        const prompt =
          alert.steerPrompt ??
          '/compact Summarize completed findings, prune verbose tool logs, and continue cleanly.';
        if (primaryAgentId && onChatSteer) {
          onChatSteer(primaryAgentId, prompt, 'compact');
          recordFeedback(alert.id, 'Compaction sent');
        } else if (primaryAgentId && onFocusAgent) {
          onFocusAgent(primaryAgentId);
          recordFeedback(alert.id, 'Focused agent');
        }
        break;
      }
      case 'restart': {
        if (primaryAgentId && onRestartAgent) {
          void onRestartAgent(primaryAgentId);
          recordFeedback(alert.id, 'Restarting...');
        } else if (primaryAgentId && onFocusAgent) {
          onFocusAgent(primaryAgentId);
          recordFeedback(alert.id, 'Focused agent');
        }
        break;
      }
      case 'pause_autowork': {
        if (onPauseAutowork) {
          void onPauseAutowork();
        }
        if (primaryAgentId && onChatSteer) {
          onChatSteer(
            primaryAgentId,
            alert.steerPrompt ??
              'Pause autonomous subagent work and summarize current status before continuing.',
            'pause_autowork',
          );
        }
        recordFeedback(alert.id, 'Autowork paused');
        break;
      }
      case 'throttle_fanout': {
        if (primaryAgentId && onChatSteer) {
          onChatSteer(
            primaryAgentId,
            alert.steerPrompt ??
              'Provider rate limit or concurrency ceiling reached. Hold new subagent spawns and finish in-flight tasks sequentially.',
            'throttle_fanout',
          );
          recordFeedback(alert.id, 'Throttle directive sent');
        } else if (primaryAgentId && onFocusAgent) {
          onFocusAgent(primaryAgentId);
          recordFeedback(alert.id, 'Focused agent');
        }
        break;
      }
      case 'inspect': {
        if (primaryAgentId && onFocusAgent) {
          onFocusAgent(primaryAgentId);
          recordFeedback(alert.id, 'Inspecting');
        }
        break;
      }
    }
  };

  const undismissedAlerts = useMemo(
    () => report.alerts.filter((alert) => !dismissedSet.has(alert.id)),
    [dismissedSet, report.alerts],
  );

  const dismissedCount = report.alerts.length - undismissedAlerts.length;

  const filterCounts = useMemo(
    () => ({
      all: undismissedAlerts.length,
      critical: undismissedAlerts.filter((a) => a.severity === 'critical').length,
      warning: undismissedAlerts.filter((a) => a.severity === 'warning').length,
      info: undismissedAlerts.filter((a) => a.severity === 'info').length,
    }),
    [undismissedAlerts],
  );

  const visibleAlerts = useMemo(
    () =>
      severityFilter === 'all'
        ? undismissedAlerts
        : undismissedAlerts.filter((a) => a.severity === severityFilter),
    [severityFilter, undismissedAlerts],
  );

  const isCustomPolicy =
    effectivePolicy.maxSafeConcurrency !== DEFAULT_GUARDRAIL_POLICY.maxSafeConcurrency ||
    effectivePolicy.tokenAlertCap !== DEFAULT_GUARDRAIL_POLICY.tokenAlertCap ||
    effectivePolicy.contextWarningPercent !== DEFAULT_GUARDRAIL_POLICY.contextWarningPercent;

  return (
    <section
      aria-label="Guardrails & Incident Center"
      data-testid="guardrails-alert-center"
      className={`rounded-xl p-4 space-y-4 ${className}`}
      style={{ backgroundColor: 'var(--bg-card)', border: '1px solid var(--border)' }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-pixel text-sm" style={{ color: 'var(--text-primary)' }}>
            Guardrails &amp; 429 Monitor
          </h2>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-mono font-semibold"
            style={{
              backgroundColor:
                report.healthStatus === 'critical'
                  ? 'color-mix(in srgb, var(--accent-danger) 20%, transparent)'
                  : report.healthStatus === 'degraded'
                    ? 'color-mix(in srgb, var(--accent-warning) 20%, transparent)'
                    : 'color-mix(in srgb, var(--accent-success) 20%, transparent)',
              color:
                report.healthStatus === 'critical'
                  ? 'var(--accent-danger)'
                  : report.healthStatus === 'degraded'
                    ? 'var(--accent-warning)'
                    : 'var(--accent-success)',
            }}
          >
            Score {report.swarmHealthScore}/100
          </span>
        </div>

        <div className="flex items-center gap-2">
          {dismissedCount > 0 && (
            <button
              type="button"
              onClick={handleRestoreDismissed}
              className="rounded-lg px-2.5 py-1 text-[10px] font-mono transition-colors hover:bg-white/10"
              style={{ color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            >
              Restore dismissed ({dismissedCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowThresholds((prev) => !prev)}
            aria-expanded={showThresholds}
            className="rounded-lg px-2.5 py-1 text-[10px] font-mono transition-colors hover:bg-white/10"
            style={{
              backgroundColor: showThresholds ? 'var(--bg-secondary)' : 'transparent',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
          >
            {showThresholds ? 'Hide Thresholds' : 'Thresholds'}
          </button>
        </div>
      </div>

      {/* Concurrency Saturation Gauge & Provider Rate-Limit Overview */}
      <div
        className="rounded-xl p-3 space-y-2"
        style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
          <span style={{ color: 'var(--text-secondary)' }}>
            Subagent Saturation:{' '}
            <strong style={{ color: 'var(--text-primary)' }}>
              {report.concurrencyGauge.activeSubagents}/{report.concurrencyGauge.maxSafeConcurrency}
            </strong>{' '}
            ({report.concurrencyGauge.utilizationPercent}%)
          </span>
          <span
            style={{
              color:
                report.concurrencyGauge.recommendedFanoutHeadroom === 0
                  ? 'var(--accent-warning)'
                  : 'var(--accent-success)',
            }}
          >
            Safe fan-out headroom: +{report.concurrencyGauge.recommendedFanoutHeadroom}
          </span>
        </div>

        <div
          className="h-2 w-full rounded-full overflow-hidden"
          style={{ backgroundColor: 'var(--border)' }}
        >
          <div
            data-testid="concurrency-saturation-bar"
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${report.concurrencyGauge.gaugePercent}%`,
              backgroundColor:
                report.concurrencyGauge.level === 'throttled' ||
                report.concurrencyGauge.level === 'saturated'
                  ? 'var(--accent-danger)'
                  : report.concurrencyGauge.level === 'elevated'
                    ? 'var(--accent-warning)'
                    : 'var(--accent-primary)',
            }}
          />
        </div>

        {report.rateLimits.providers.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {report.rateLimits.providers.map((prov) => (
              <span
                key={prov.provider}
                className="rounded-md px-2 py-0.5 text-[10px] font-mono"
                style={{
                  backgroundColor: prov.isCoolingDown
                    ? 'color-mix(in srgb, var(--accent-danger) 18%, transparent)'
                    : 'var(--bg-card)',
                  color: prov.isCoolingDown
                    ? 'var(--accent-danger)'
                    : prov.hitCount > 0
                      ? 'var(--accent-warning)'
                      : 'var(--text-secondary)',
                  border: '1px solid var(--border)',
                }}
              >
                {prov.provider}:{' '}
                {prov.isCoolingDown
                  ? `${prov.hitCount}× 429 (${formatCooldownSeconds(prov.cooldownRemainingMs)})`
                  : prov.hitCount > 0
                    ? `${prov.hitCount}× 429 · +${prov.recommendedFanout} safe`
                    : `${prov.activeSubagents}/${prov.maxSafeConcurrency} clear`}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Configurable Operational Thresholds */}
      {showThresholds && (
        <div
          data-testid="guardrail-thresholds-panel"
          className="rounded-xl p-3 space-y-2.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
              Operational Thresholds
            </span>
            {isCustomPolicy && (
              <button
                type="button"
                onClick={handleResetPolicy}
                className="text-[10px] font-mono underline hover:opacity-80"
                style={{ color: 'var(--accent-primary)' }}
              >
                Reset defaults
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label
                htmlFor="guardrail-max-concurrency"
                className="block text-[10px] font-mono mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Max Concurrency
              </label>
              <input
                id="guardrail-max-concurrency"
                aria-label="Max Concurrency"
                type="number"
                min={1}
                max={64}
                value={effectivePolicy.maxSafeConcurrency}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 1) {
                    updateThreshold({ maxSafeConcurrency: val });
                  }
                }}
                className="w-full rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>

            <div>
              <label
                htmlFor="guardrail-token-alert-cap"
                className="block text-[10px] font-mono mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Token Alert Cap ({formatTokens(effectivePolicy.tokenAlertCap)})
              </label>
              <input
                id="guardrail-token-alert-cap"
                aria-label="Token Alert Cap"
                type="number"
                min={1000}
                step={10000}
                value={effectivePolicy.tokenAlertCap}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 1000) {
                    updateThreshold({ tokenAlertCap: val });
                  }
                }}
                className="w-full rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>

            <div>
              <label
                htmlFor="guardrail-context-warning"
                className="block text-[10px] font-mono mb-1"
                style={{ color: 'var(--text-secondary)' }}
              >
                Context Warning %
              </label>
              <input
                id="guardrail-context-warning"
                aria-label="Context Warning %"
                type="number"
                min={25}
                max={98}
                value={effectivePolicy.contextWarningPercent}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val) && val >= 25 && val <= 98) {
                    updateThreshold({
                      contextWarningPercent: val,
                      contextCriticalPercent: Math.max(effectivePolicy.contextCriticalPercent, val + 5),
                    });
                  }
                }}
                className="w-full rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border)',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Severity Filter Tabs */}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter alerts by severity">
        {(
          [
            { key: 'all', label: 'All', count: filterCounts.all },
            { key: 'critical', label: 'Critical', count: filterCounts.critical },
            { key: 'warning', label: 'Warning', count: filterCounts.warning },
            { key: 'info', label: 'Info', count: filterCounts.info },
          ] as const
        ).map((tab) => {
          const active = severityFilter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSeverityFilter(tab.key)}
              className="rounded-lg px-2.5 py-1 text-xs font-mono transition-colors"
              style={{
                backgroundColor: active
                  ? 'color-mix(in srgb, var(--accent-primary) 20%, transparent)'
                  : 'var(--bg-secondary)',
                color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                border: `1px solid ${active ? 'var(--accent-primary)' : 'var(--border)'}`,
              }}
            >
              {tab.label} ({tab.count})
            </button>
          );
        })}
      </div>

      {/* Alert Incident List */}
      <div className="space-y-2.5">
        {visibleAlerts.length === 0 ? (
          <div
            data-testid="guardrails-empty-state"
            className="rounded-xl p-4 text-center text-xs font-mono"
            style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}
          >
            {undismissedAlerts.length === 0
              ? 'All guardrails nominal — zero active 429s, context cliffs, or zombie subagents.'
              : `No ${severityFilter} alerts active.`}
          </div>
        ) : (
          visibleAlerts.map((alert) => {
            const accent = severityAccent(alert.severity);
            const acknowledged = ackSet.has(alert.id);
            const primaryAgentId = alert.affectedAgentIds[0];
            const feedback = actionFeedback[alert.id];

            return (
              <article
                key={alert.id}
                data-testid={`guardrail-alert-${alert.id}`}
                className="rounded-xl p-3 space-y-2.5 transition-opacity"
                style={{
                  backgroundColor: 'var(--bg-secondary)',
                  border: `1px solid ${
                    acknowledged
                      ? 'var(--border)'
                      : `color-mix(in srgb, ${accent} 45%, var(--border))`
                  }`,
                  opacity: acknowledged ? 0.78 : 1,
                }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-mono uppercase font-semibold"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${accent} 20%, transparent)`,
                          color: accent,
                        }}
                      >
                        {alert.severity}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[9px] font-mono"
                        style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                      >
                        {categoryBadgeLabel(alert.category)}
                      </span>
                      {alert.metric && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-mono"
                          style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-primary)' }}
                        >
                          {alert.metric}
                        </span>
                      )}
                      {acknowledged && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[9px] font-mono uppercase"
                          style={{
                            backgroundColor: 'color-mix(in srgb, var(--accent-success) 18%, transparent)',
                            color: 'var(--accent-success)',
                          }}
                        >
                          ACK
                        </span>
                      )}
                    </div>

                    <h3 className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {alert.title}
                    </h3>
                  </div>

                  <span className="text-[10px] font-mono shrink-0" style={{ color: 'var(--text-secondary)' }}>
                    {formatRelativeTime(alert.timestamp)}
                  </span>
                </div>

                <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {alert.message}
                </p>

                {/* Affected Agent Chips */}
                {alert.affectedAgentIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {alert.affectedAgentIds.map((agentId) => {
                      const ag = agentLookup.get(agentId);
                      const label = ag ? `${ag.emoji} ${ag.name}` : agentId;
                      return (
                        <button
                          key={agentId}
                          type="button"
                          onClick={() => onFocusAgent?.(agentId)}
                          disabled={!onFocusAgent}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-mono ${
                            onFocusAgent ? 'cursor-pointer hover:opacity-85' : 'cursor-default'
                          }`}
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border)',
                          }}
                          title={onFocusAgent ? `Focus ${label}` : label}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 1-Click Actions + Acknowledge/Dismiss */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handlePrimaryRemediation(alert)}
                      className="rounded-lg px-2.5 py-1 text-[11px] font-mono font-semibold transition-opacity hover:opacity-90"
                      style={{
                        backgroundColor: accent,
                        color: '#000',
                      }}
                    >
                      {alert.remediationLabel}
                    </button>

                    {primaryAgentId && onFocusAgent && alert.remediation !== 'inspect' && (
                      <button
                        type="button"
                        onClick={() => {
                          onFocusAgent(primaryAgentId);
                          recordFeedback(alert.id, 'Focused agent');
                        }}
                        className="rounded-lg px-2 py-1 text-[10px] font-mono hover:bg-white/10"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        Focus
                      </button>
                    )}

                    {primaryAgentId &&
                      onChatSteer &&
                      alert.remediation !== 'compact' &&
                      alert.remediation !== 'throttle_fanout' &&
                      alert.remediation !== 'pause_autowork' && (
                        <button
                          type="button"
                          onClick={() => {
                            onChatSteer(
                              primaryAgentId,
                              alert.steerPrompt ?? `Investigate guardrail alert: ${alert.title}`,
                              alert.remediation,
                            );
                            recordFeedback(alert.id, 'Steer sent');
                          }}
                          className="rounded-lg px-2 py-1 text-[10px] font-mono hover:bg-white/10"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          Steer
                        </button>
                      )}

                    {primaryAgentId && onRestartAgent && alert.remediation !== 'restart' && (
                      <button
                        type="button"
                        onClick={() => {
                          void onRestartAgent(primaryAgentId);
                          recordFeedback(alert.id, 'Restarting...');
                        }}
                        className="rounded-lg px-2 py-1 text-[10px] font-mono hover:bg-white/10"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        Restart
                      </button>
                    )}

                    {feedback && (
                      <span className="text-[10px] font-mono" style={{ color: 'var(--accent-success)' }}>
                        ✓ {feedback}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAcknowledge(alert.id)}
                      className="rounded-lg px-2 py-1 text-[10px] font-mono hover:bg-white/10"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: acknowledged ? 'var(--accent-success)' : 'var(--text-secondary)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {acknowledged ? 'Acknowledged' : 'Acknowledge'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDismiss(alert.id)}
                      className="rounded-lg px-2 py-1 text-[10px] font-mono hover:bg-white/10"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-secondary)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
