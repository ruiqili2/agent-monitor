"use client";

import React from 'react';
import type {
  DeliberationOutcome,
  DeliberationPhase,
  DissentSummary,
} from '@/lib/council/types';
import {
  DECISION_OUTCOME_META,
  type CouncilConsensusEvaluation,
} from '@/lib/consensus';

export interface ConsensusMeterProps {
  evaluation: CouncilConsensusEvaluation;
  dissentSummary: DissentSummary;
  outcome?: DeliberationOutcome;
  phase: DeliberationPhase;
  provisionalConsensus?: number;
}

export function ConsensusMeter({
  evaluation,
  dissentSummary,
  outcome,
  phase,
  provisionalConsensus = 0,
}: ConsensusMeterProps) {
  const hasBallots = evaluation.votesCast > 0;
  const displayedAgreement = hasBallots
    ? evaluation.consensusPercentage
    : provisionalConsensus;

  const totalBarWeight = Math.max(evaluation.totalCastWeight, 0.001);
  const yesPct = hasBallots ? (evaluation.yesWeight / totalBarWeight) * 100 : 0;
  const yesCondPct = hasBallots
    ? (evaluation.yesConditionalWeight / totalBarWeight) * 100
    : 0;
  const noCondPct = hasBallots
    ? (evaluation.noConditionalWeight / totalBarWeight) * 100
    : 0;
  const noHardPct = hasBallots
    ? (evaluation.noHardWeight / totalBarWeight) * 100
    : 0;
  const abstainPct = hasBallots
    ? (evaluation.abstainWeight / totalBarWeight) * 100
    : 0;

  const thresholdPct = Math.round(evaluation.threshold * 100);
  const activeDecision = outcome?.decision ?? evaluation.decision;
  const decisionMeta = DECISION_OUTCOME_META[activeDecision];

  const allConditions =
    evaluation.conditions.length > 0
      ? evaluation.conditions
      : evaluation.remediationConditions;

  return (
    <div
      data-testid="consensus-meter"
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-4"
    >
      {/* Header & Agreement Readout */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-pixel text-xs sm:text-sm text-[var(--text-primary)]">
            ⚖️ CONSENSUS METER
          </h3>
          <p className="text-[11px] font-mono text-[var(--text-secondary)]">
            Threshold: {thresholdPct}% ·{' '}
            {hasBallots
              ? evaluation.quorumMet
                ? 'Quorum Met ✓'
                : 'Below Quorum ⚠️'
              : 'Provisional Debate Alignment'}
          </p>
        </div>

        <div className="text-right">
          <div
            data-testid="consensus-percentage"
            className="text-2xl font-bold font-mono"
            style={{
              color: evaluation.hasVeto
                ? '#EF4444'
                : displayedAgreement >= thresholdPct
                  ? '#10B981'
                  : '#38BDF8',
            }}
          >
            {displayedAgreement.toFixed(1)}%
          </div>
          <div className="text-[10px] font-mono text-[var(--text-secondary)]">
            {hasBallots
              ? `Nuanced Index ${(evaluation.weightedScore * 100).toFixed(0)}/100`
              : `Phase: ${phase.replace(/_/g, ' ')}`}
          </div>
        </div>
      </div>

      {/* Weighted Stacked Agreement Bar */}
      <div className="space-y-1.5">
        <div className="relative h-5 w-full rounded-full bg-[var(--bg-secondary)] border border-[var(--border)] overflow-hidden flex">
          {hasBallots ? (
            <>
              {yesPct > 0 && (
                <div
                  style={{ width: `${yesPct}%`, backgroundColor: '#10B981' }}
                  title={`YES weight: ${evaluation.yesWeight}`}
                />
              )}
              {yesCondPct > 0 && (
                <div
                  style={{ width: `${yesCondPct}%`, backgroundColor: '#38BDF8' }}
                  title={`YES* (Conditional) weight: ${evaluation.yesConditionalWeight}`}
                />
              )}
              {abstainPct > 0 && (
                <div
                  style={{ width: `${abstainPct}%`, backgroundColor: '#64748B' }}
                  title={`ABSTAIN weight: ${evaluation.abstainWeight}`}
                />
              )}
              {noCondPct > 0 && (
                <div
                  style={{ width: `${noCondPct}%`, backgroundColor: '#F59E0B' }}
                  title={`NO* weight: ${evaluation.noConditionalWeight}`}
                />
              )}
              {noHardPct > 0 && (
                <div
                  style={{ width: `${noHardPct}%`, backgroundColor: '#EF4444' }}
                  title={`NO (HARD) weight: ${evaluation.noHardWeight}`}
                />
              )}
            </>
          ) : (
            <div
              style={{
                width: `${Math.min(100, Math.max(0, provisionalConsensus))}%`,
                backgroundColor: '#38BDF8',
              }}
              className="transition-all duration-300"
            />
          )}

          {/* Threshold Vertical Marker */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-white/80"
            style={{ left: `${thresholdPct}%` }}
            title={`${thresholdPct}% Supermajority Threshold`}
          />
        </div>

        {/* Legend */}
        <div className="flex flex-wrap justify-between gap-2 text-[10px] font-mono text-[var(--text-secondary)]">
          <span>🟢 YES ({evaluation.yesWeight}w)</span>
          <span>🔵 YES* ({evaluation.yesConditionalWeight}w)</span>
          <span>🟡 NO* ({evaluation.noConditionalWeight}w)</span>
          <span>🔴 NO ({evaluation.noHardWeight}w)</span>
          <span>⚪ ABSTAIN ({evaluation.abstainWeight}w)</span>
        </div>
      </div>

      {/* Veto Alert Banner */}
      {evaluation.hasVeto && (
        <div
          data-testid="veto-alert-banner"
          className="p-3 rounded-lg border border-red-500/50 bg-red-500/10 space-y-1"
        >
          <div className="text-xs font-mono font-bold text-red-400">
            🛑 FORMAL VETO TRIGGERED
          </div>
          {evaluation.vetoedBy.map((veto) => (
            <p key={veto.councilorId} className="text-xs text-red-200/90">
              <strong>
                {veto.emoji} {veto.councilorName} ({veto.role}):
              </strong>{' '}
              {veto.reasoning}
            </p>
          ))}
        </div>
      )}

      {/* Conditional-Approval Guardrails / Remediation Conditions */}
      {allConditions.length > 0 && (
        <div
          data-testid="conditions-list"
          className="p-3 rounded-lg border border-sky-500/30 bg-sky-500/10 space-y-1.5"
        >
          <div className="text-xs font-mono font-bold text-sky-300">
            {evaluation.conditions.length > 0
              ? `📋 CONDITIONAL-APPROVAL GUARDRAILS (${allConditions.length})`
              : `🔧 REQUIRED REMEDIATION GATES (${allConditions.length})`}
          </div>
          <ul className="space-y-1">
            {allConditions.map((cond, index) => (
              <li
                key={index}
                className="text-xs text-[var(--text-primary)] flex items-start gap-2"
              >
                <span className="text-sky-400 font-mono">{index + 1}.</span>
                <span>{cond}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Dissent Summary */}
      {hasBallots && (
        <div
          data-testid="dissent-summary"
          className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] space-y-1.5"
        >
          <div className="text-[11px] font-mono font-bold text-[var(--text-primary)]">
            🔎 DISSENT & RESERVATION SUMMARY
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            {dissentSummary.headline}
          </p>
          {dissentSummary.records.slice(0, 3).map((rec) => (
            <div
              key={rec.councilorId}
              className="text-[11px] text-[var(--text-secondary)] pl-2 border-l-2"
              style={{ borderColor: rec.isVeto ? '#EF4444' : '#38BDF8' }}
            >
              <strong className="text-[var(--text-primary)]">
                {rec.emoji} {rec.councilorName} ({rec.role} · {rec.choice}):
              </strong>{' '}
              {rec.coreObjection}
            </div>
          ))}
        </div>
      )}

      {/* Final / Projected Resolution Card */}
      {hasBallots && (
        <div
          data-testid="resolution-card"
          className="p-4 rounded-xl border-2 space-y-2"
          style={{
            borderColor: `${decisionMeta.color}70`,
            backgroundColor: `${decisionMeta.color}14`,
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
              {outcome ? 'Ratified Council Resolution' : 'Projected Floor Resolution'}
            </span>
            <span
              data-testid="resolution-outcome-badge"
              className="px-2.5 py-1 rounded-md text-xs font-mono font-bold"
              style={{
                backgroundColor: `${decisionMeta.color}30`,
                color: decisionMeta.color,
              }}
            >
              {activeDecision}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
            {outcome?.summary ??
              `${decisionMeta.summaryPrefix} (${evaluation.consensusPercentage}% weighted approval across ${evaluation.votesCast} ballots).`}
          </p>

          {outcome?.nextSteps && outcome.nextSteps.length > 0 && (
            <div className="pt-1 space-y-1">
              <div className="text-[10px] font-mono uppercase text-[var(--text-secondary)]">
                Actionable Next Steps:
              </div>
              <ul className="space-y-1">
                {outcome.nextSteps.map((step, idx) => (
                  <li
                    key={idx}
                    className="text-xs text-[var(--text-secondary)] flex items-start gap-1.5"
                  >
                    <span style={{ color: decisionMeta.color }}>→</span>
                    <span>{step}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ConsensusMeter;
