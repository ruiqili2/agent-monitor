'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ActivityEvent, AgentConfig, AgentDashboardState } from '@/lib/types';
import {
  evaluateGuardrails,
  formatCooldownSeconds,
  type GuardrailEvaluation,
  type GuardrailPolicy,
} from '@/lib/guardrails';

export interface RateLimitHealthStripProps {
  /** Pre-computed guardrail evaluation; if omitted, computed from agents/agentStates/events */
  evaluation?: GuardrailEvaluation;
  agents?: AgentConfig[];
  agentStates?: Record<string, AgentDashboardState>;
  events?: ActivityEvent[];
  policy?: Partial<GuardrailPolicy>;
  /** Optional set/array of dismissed alert IDs so active pill count matches GuardrailsAlertCenter */
  dismissedAlertIds?: ReadonlySet<string> | string[];
  /** Optional click handler when clicking the alert count pill */
  onOpenAlerts?: () => void;
  className?: string;
}

function toIdSet(input?: ReadonlySet<string> | string[]): Set<string> {
  if (!input) return new Set();
  return input instanceof Set ? new Set(input) : new Set(input);
}

export default function RateLimitHealthStrip({
  evaluation,
  agents = [],
  agentStates = {},
  events = [],
  policy,
  dismissedAlertIds,
  onOpenAlerts,
  className = '',
}: RateLimitHealthStripProps) {
  const [liveNow, setLiveNow] = useState<number>(() => Date.now());

  const report = useMemo(() => {
    if (evaluation) return evaluation;
    return evaluateGuardrails(agents, agentStates, events, { policy });
  }, [evaluation, agents, agentStates, events, policy]);

  // Run a 1s countdown ticker only while a provider 429 cooldown is active
  const cooldownUntil = report.rateLimits.cooldownUntil;
  useEffect(() => {
    if (!cooldownUntil || cooldownUntil <= Date.now()) {
      return;
    }
    const timer = setInterval(() => {
      setLiveNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  const effectiveCooldownMs = useMemo(() => {
    if (!report.rateLimits.cooldownUntil) return 0;
    const referenceNow = evaluation ? Math.max(evaluation.evaluatedAt, liveNow) : liveNow;
    return Math.max(0, report.rateLimits.cooldownUntil - referenceNow);
  }, [evaluation, liveNow, report.rateLimits.cooldownUntil]);

  const isCoolingDown = effectiveCooldownMs > 0;

  const rateLimitLabel = useMemo(() => {
    if (isCoolingDown) {
      return `${report.rateLimits.total429Hits}× 429 · Cooldown ${formatCooldownSeconds(effectiveCooldownMs)}`;
    }
    if (report.rateLimits.total429Hits > 0) {
      return `${report.rateLimits.total429Hits}× 429 · Recent`;
    }
    return '0× 429 · Clear';
  }, [effectiveCooldownMs, isCoolingDown, report.rateLimits.total429Hits]);

  const dismissedSet = useMemo(() => toIdSet(dismissedAlertIds), [dismissedAlertIds]);
  const activeAlerts = useMemo(
    () => report.alerts.filter((alert) => !dismissedSet.has(alert.id)),
    [dismissedSet, report.alerts],
  );
  const activeCriticalCount = activeAlerts.filter((a) => a.severity === 'critical').length;
  const activeWarningCount = activeAlerts.filter((a) => a.severity === 'warning').length;

  const healthColor =
    report.healthStatus === 'critical'
      ? 'var(--accent-danger)'
      : report.healthStatus === 'degraded'
        ? 'var(--accent-warning)'
        : 'var(--accent-success)';

  const concurrencyColor =
    report.concurrencyGauge.level === 'throttled' || report.concurrencyGauge.level === 'saturated'
      ? 'var(--accent-danger)'
      : report.concurrencyGauge.level === 'elevated'
        ? 'var(--accent-warning)'
        : 'var(--accent-primary)';

  const rateLimitColor = isCoolingDown
    ? 'var(--accent-danger)'
    : report.rateLimits.total429Hits > 0
      ? 'var(--accent-warning)'
      : 'var(--accent-success)';

  const contextColor =
    report.contextHealth.criticalAgentIds.length > 0
      ? 'var(--accent-danger)'
      : report.contextHealth.atRiskAgentIds.length > 0
        ? 'var(--accent-warning)'
        : 'var(--accent-success)';

  const coolingProviders = report.rateLimits.providers.filter((p) => p.hitCount > 0);

  return (
    <section
      aria-label="Swarm Guardrails & Rate-Limit Health"
      data-testid="rate-limit-health-strip"
      className={`rounded-xl px-3 py-2.5 transition-colors ${className}`}
      style={{
        backgroundColor: 'var(--bg-card)',
        border: `1px solid ${
          report.healthStatus === 'critical'
            ? 'color-mix(in srgb, var(--accent-danger) 45%, var(--border))'
            : 'var(--border)'
        }`,
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        {/* 1. Swarm Health Score */}
        <div
          data-testid="swarm-health-score"
          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              report.healthStatus !== 'healthy' ? 'animate-pulse' : ''
            }`}
            style={{ backgroundColor: healthColor }}
          />
          <span className="text-[10px] font-mono uppercase tracking-wider" style={{ color: 'var(--text-secondary)' }}>
            Swarm Health
          </span>
          <span className="font-pixel text-xs" style={{ color: healthColor }}>
            {report.swarmHealthScore}/100
          </span>
          <span
            className="rounded px-1.5 py-0.5 text-[9px] font-mono uppercase"
            style={{
              backgroundColor: `color-mix(in srgb, ${healthColor} 16%, transparent)`,
              color: healthColor,
            }}
          >
            {report.healthStatus}
          </span>
        </div>

        {/* 2. Active Parallelism & Saturation */}
        <div
          data-testid="active-parallelism"
          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <span className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
            Parallelism
          </span>
          <span className="text-xs font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>
            {report.concurrencyGauge.activeAgents} active / {report.concurrencyGauge.totalAgents} total
          </span>
          <div
            className="hidden sm:block h-1.5 w-14 rounded-full overflow-hidden"
            style={{ backgroundColor: 'var(--border)' }}
            title={`Subagent saturation: ${report.concurrencyGauge.activeSubagents}/${report.concurrencyGauge.maxSafeConcurrency} (${report.concurrencyGauge.utilizationPercent}%)`}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${report.concurrencyGauge.gaugePercent}%`,
                backgroundColor: concurrencyColor,
              }}
            />
          </div>
          <span
            className="text-[10px] font-mono"
            style={{ color: concurrencyColor }}
            title="Recommended safe additional subagent fan-out"
          >
            +{report.concurrencyGauge.recommendedFanoutHeadroom} headroom
          </span>
        </div>

        {/* 3. Provider 429 Status */}
        <div
          data-testid="provider-429-status"
          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <span className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
            429 Status
          </span>
          <span className="text-xs font-mono font-semibold" style={{ color: rateLimitColor }}>
            {rateLimitLabel}
          </span>
          {coolingProviders.length > 0 && (
            <span
              className="hidden lg:inline text-[10px] font-mono"
              style={{ color: 'var(--text-secondary)' }}
            >
              ({coolingProviders.map((p) => p.provider).join(', ')})
            </span>
          )}
        </div>

        {/* 4. Context Headroom */}
        <div
          data-testid="context-headroom"
          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
          style={{ backgroundColor: 'var(--bg-secondary)', border: '1px solid var(--border)' }}
        >
          <span className="text-[10px] font-mono uppercase" style={{ color: 'var(--text-secondary)' }}>
            Context Headroom
          </span>
          <span className="text-xs font-mono font-semibold" style={{ color: contextColor }}>
            {report.contextHealth.minHeadroomPercent.toFixed(0)}% free
          </span>
          {report.contextHealth.peakAgentName && (
            <span className="hidden xl:inline text-[10px] font-mono" style={{ color: 'var(--text-secondary)' }}>
              · Peak {report.contextHealth.peakUsagePercent.toFixed(0)}% ({report.contextHealth.peakAgentName})
            </span>
          )}
        </div>

        {/* 5. Active Alert Pill Count */}
        <button
          type="button"
          data-testid="active-alert-pill"
          onClick={onOpenAlerts}
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-mono transition-all ${
            onOpenAlerts ? 'cursor-pointer hover:opacity-90' : 'cursor-default'
          }`}
          style={{
            backgroundColor:
              activeCriticalCount > 0
                ? 'color-mix(in srgb, var(--accent-danger) 20%, var(--bg-secondary))'
                : activeWarningCount > 0
                  ? 'color-mix(in srgb, var(--accent-warning) 20%, var(--bg-secondary))'
                  : 'var(--bg-secondary)',
            color:
              activeCriticalCount > 0
                ? 'var(--accent-danger)'
                : activeWarningCount > 0
                  ? 'var(--accent-warning)'
                  : 'var(--accent-success)',
            border: `1px solid ${
              activeCriticalCount > 0
                ? 'var(--accent-danger)'
                : activeWarningCount > 0
                  ? 'var(--accent-warning)'
                  : 'var(--border)'
            }`,
          }}
        >
          <span className="font-semibold">
            {activeAlerts.length} {activeAlerts.length === 1 ? 'Alert' : 'Alerts'}
          </span>
          {activeCriticalCount > 0 && (
            <span className="rounded px-1 text-[10px]" style={{ backgroundColor: 'rgba(0,0,0,0.25)' }}>
              {activeCriticalCount} crit
            </span>
          )}
          {activeWarningCount > 0 && (
            <span className="rounded px-1 text-[10px]" style={{ backgroundColor: 'rgba(0,0,0,0.25)' }}>
              {activeWarningCount} warn
            </span>
          )}
          {activeAlerts.length === 0 && <span className="text-[10px]">· Clear</span>}
        </button>
      </div>
    </section>
  );
}
