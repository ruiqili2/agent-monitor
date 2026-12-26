"use client";

import React, { useEffect, useMemo, useState } from 'react';
import type { AgentConfig } from '@/lib/types';
import type {
  Deliberation,
  DeliberationPhase,
  StanceValue,
  VoteChoice,
} from '@/lib/council/types';
import {
  DEFAULT_CONSENSUS_CONFIG,
  DELIBERATION_PHASE_ORDER,
  PHASE_METADATA,
  ROLE_COLORS,
} from '@/lib/council/config';
import {
  evaluateCouncilConsensus,
  extractDissentSummary,
} from '@/lib/consensus';
import {
  advanceDeliberationRound,
  castCouncilVote,
  COUNCIL_PRESETS,
  createCustomDeliberation,
  createPresetDeliberation,
  getNextCouncilPhase,
  jumpToDeliberationPhase,
  submitCouncilArgument,
  toggleSpecialistCouncilor,
} from '@/lib/deliberation';
import RoundTableStage from './RoundTableStage';
import VotingMatrix from './VotingMatrix';
import ConsensusMeter from './ConsensusMeter';

export interface CouncilChamberProps {
  /** Optional live agents from dashboard to display connected swarm count */
  agents?: AgentConfig[];
  /** Layout mode: embedded inside dashboard tab or standalone /council page */
  mode?: 'embedded' | 'standalone';
  /** Initial preset ID ('arch-rfc' | 'release-gate' | 'model-routing') */
  initialPresetId?: string;
  /** Initial deliberation phase (defaults to 'resolution' for full view; use 'opening' for step-by-step) */
  initialPhase?: DeliberationPhase;
  /** Optional externally supplied deliberation state */
  initialDeliberation?: Deliberation;
  /** Optional callback invoked whenever deliberation reaches resolution */
  onResolution?: (deliberation: Deliberation) => void;
  className?: string;
}

type LedgerTab = 'transcript' | 'shifts' | 'tokens' | 'evidence';

export function CouncilChamber({
  agents = [],
  mode = 'embedded',
  initialPresetId = 'arch-rfc',
  initialPhase = 'resolution',
  initialDeliberation,
  onResolution,
  className = '',
}: CouncilChamberProps) {
  const [deliberation, setDeliberation] = useState<Deliberation>(() =>
    initialDeliberation ??
    createPresetDeliberation(initialPresetId, { initialPhase })
  );
  const [selectedCouncilorId, setSelectedCouncilorId] = useState<
    string | undefined
  >(undefined);
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>('transcript');
  const [isAutoPlaying, setIsAutoPlaying] = useState(false);

  // Custom topic drawer state
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customTopic, setCustomTopic] = useState('');
  const [customContext, setCustomContext] = useState('');

  // Live floor argument composer state
  const [composerSpeakerId, setComposerSpeakerId] = useState('technocrat-001');
  const [composerTargetId, setComposerTargetId] = useState('');
  const [composerStance, setComposerStance] = useState<StanceValue>('support');
  const [composerText, setComposerText] = useState('');

  const consensusConfig =
    deliberation.consensusConfig ?? DEFAULT_CONSENSUS_CONFIG;

  const evaluation = useMemo(
    () =>
      evaluateCouncilConsensus(
        deliberation.votes,
        deliberation.councilors,
        consensusConfig
      ),
    [deliberation.votes, deliberation.councilors, consensusConfig]
  );

  const dissentSummary = useMemo(
    () =>
      extractDissentSummary(
        deliberation.votes,
        deliberation.councilors,
        deliberation.arguments,
        consensusConfig
      ),
    [
      deliberation.votes,
      deliberation.councilors,
      deliberation.arguments,
      consensusConfig,
    ]
  );

  const nextPhase = getNextCouncilPhase(deliberation.phase);

  // Auto-run timer across deliberation rounds
  useEffect(() => {
    if (!isAutoPlaying) return;
    const next = getNextCouncilPhase(deliberation.phase);
    if (!next) {
      setIsAutoPlaying(false);
      return;
    }

    const timer = setTimeout(() => {
      setDeliberation((prev) => {
        const updated = advanceDeliberationRound(prev);
        if (updated.phase === 'resolution') {
          onResolution?.(updated);
        }
        return updated;
      });
    }, 1250);

    return () => clearTimeout(timer);
  }, [isAutoPlaying, deliberation.phase, onResolution]);

  const handleSelectPreset = (presetId: string) => {
    setIsAutoPlaying(false);
    setSelectedCouncilorId(undefined);
    setShowCustomForm(false);
    const next = createPresetDeliberation(presetId, {
      initialPhase: 'resolution',
    });
    setDeliberation(next);
  };

  const handleAdvanceRound = () => {
    setSelectedCouncilorId(undefined);
    setDeliberation((prev) => {
      const updated = advanceDeliberationRound(prev);
      if (updated.phase === 'resolution') {
        onResolution?.(updated);
      }
      return updated;
    });
  };

  const handleJumpPhase = (phase: DeliberationPhase) => {
    setIsAutoPlaying(false);
    setSelectedCouncilorId(undefined);
    setDeliberation((prev) => jumpToDeliberationPhase(prev, phase));
  };

  const handleToggleAutoPlay = () => {
    if (isAutoPlaying) {
      setIsAutoPlaying(false);
      return;
    }
    if (!nextPhase) {
      setDeliberation((prev) => jumpToDeliberationPhase(prev, 'opening'));
    }
    setIsAutoPlaying(true);
  };

  const handleConveneCustomTopic = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customTopic.trim()) return;
    setIsAutoPlaying(false);
    setSelectedCouncilorId(undefined);
    const activeIds = deliberation.councilors
      .filter((c) => c.isActive)
      .map((c) => c.id);
    const created = createCustomDeliberation({
      topic: customTopic.trim(),
      context: customContext.trim() || undefined,
      activeCouncilorIds: activeIds,
      initialPhase: 'opening',
      consensusConfig,
    });
    setDeliberation(created);
    setCustomTopic('');
    setCustomContext('');
    setShowCustomForm(false);
    setLedgerTab('transcript');
  };

  const handleCastVote = (
    councilorId: string,
    choice: VoteChoice,
    reasoning?: string,
    conditions?: string[]
  ) => {
    setDeliberation((prev) =>
      castCouncilVote(prev, {
        councilorId,
        choice,
        reasoning,
        conditions,
      })
    );
  };

  const handleToggleSpecialist = (councilorId: string) => {
    setDeliberation((prev) => toggleSpecialistCouncilor(prev, councilorId));
  };

  const handleSubmitFloorArgument = (e: React.FormEvent) => {
    e.preventDefault();
    if (!composerText.trim()) return;
    setDeliberation((prev) =>
      submitCouncilArgument(prev, {
        councilorId: composerSpeakerId,
        content: composerText.trim(),
        targetCouncilorId: composerTargetId || undefined,
        stance: composerStance,
        type: composerTargetId ? 'rebuttal' : 'opening',
      })
    );
    setComposerText('');
  };

  const activeCouncilors = deliberation.councilors.filter((c) => c.isActive);
  const stanceShifts = deliberation.stanceShifts ?? [];
  const telemetry = deliberation.telemetry;

  return (
    <section
      data-testid="council-chamber"
      className={`space-y-5 ${className}`}
      aria-label="AI Council Chamber"
    >
      {/* Top Banner: Presets + Custom Motion + Telemetry Summary */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] border border-[var(--accent-primary)]/30">
                {mode === 'standalone' ? 'Council Chamber' : 'Embedded Stage'}
              </span>
              {agents.length > 0 && (
                <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                  · {agents.length} Connected Swarm Agent{agents.length === 1 ? '' : 's'}
                </span>
              )}
              {telemetry && (
                <span
                  data-testid="total-token-cost-badge"
                  className="text-[11px] font-mono text-emerald-400"
                >
                  · {telemetry.totalTokens.toLocaleString()} tok ($
                  {telemetry.totalCostUsd.toFixed(4)})
                </span>
              )}
            </div>
            <h2
              data-testid="deliberation-topic-heading"
              className="text-base sm:text-xl font-bold text-[var(--text-primary)]"
            >
              {deliberation.topic}
            </h2>
            {deliberation.context && (
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                {deliberation.context}
              </p>
            )}
          </div>

          <button
            type="button"
            data-testid="open-custom-topic-btn"
            onClick={() => setShowCustomForm((v) => !v)}
            className="px-3.5 py-2 rounded-lg text-xs font-mono font-semibold bg-[var(--accent-primary)] text-slate-950 hover:opacity-90 transition-opacity cursor-pointer"
          >
            {showCustomForm ? '✕ Cancel Motion' : '✨ + Custom Topic'}
          </button>
        </div>

        {/* Built-in Presets Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-[11px] font-mono text-[var(--text-secondary)]">
            Presets:
          </span>
          {COUNCIL_PRESETS.map((preset) => {
            const isSelected = deliberation.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`preset-btn-${preset.id}`}
                onClick={() => handleSelectPreset(preset.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-all cursor-pointer ${
                  isSelected
                    ? 'text-white font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                style={{
                  borderColor: isSelected
                    ? 'var(--accent-primary)'
                    : 'var(--border)',
                  backgroundColor: isSelected
                    ? 'rgba(79, 195, 247, 0.18)'
                    : 'var(--bg-secondary)',
                }}
              >
                {preset.badge}: {preset.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Expandable Custom Deliberation Form */}
        {showCustomForm && (
          <form
            data-testid="custom-topic-form"
            onSubmit={handleConveneCustomTopic}
            className="p-4 rounded-xl border border-[var(--accent-primary)]/40 bg-[var(--bg-secondary)] space-y-3"
          >
            <div className="text-xs font-mono font-bold text-[var(--accent-primary)]">
              🏛️ CONVENE NEW MULTI-AGENT DELIBERATION
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label
                  htmlFor="council-custom-topic"
                  className="block text-[11px] font-mono text-[var(--text-secondary)]"
                >
                  Motion / Proposal Title *
                </label>
                <input
                  id="council-custom-topic"
                  data-testid="custom-topic-input"
                  type="text"
                  required
                  value={customTopic}
                  onChange={(e) => setCustomTopic(e.target.value)}
                  placeholder="e.g., Sandbox untrusted MCP tools in WebAssembly"
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="council-custom-context"
                  className="block text-[11px] font-mono text-[var(--text-secondary)]"
                >
                  Context & Constraints (optional)
                </label>
                <input
                  id="council-custom-context"
                  data-testid="custom-context-input"
                  type="text"
                  value={customContext}
                  onChange={(e) => setCustomContext(e.target.value)}
                  placeholder="Latency budget <25ms, zero breaking plugin changes..."
                  className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--bg-primary)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="submit"
                data-testid="submit-custom-topic-btn"
                className="px-4 py-1.5 rounded-lg text-xs font-mono font-bold bg-emerald-500 text-slate-950 hover:opacity-90 cursor-pointer"
              >
                ▶ Convene at Opening Round
              </button>
            </div>
          </form>
        )}

        {/* Phase Stepper & Live Round Controls */}
        <div className="pt-2 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="tablist"
            aria-label="Deliberation Rounds"
          >
            {DELIBERATION_PHASE_ORDER.map((phaseKey, idx) => {
              const meta = PHASE_METADATA[phaseKey];
              const currentIdx = DELIBERATION_PHASE_ORDER.indexOf(
                deliberation.phase
              );
              const isCurrent = deliberation.phase === phaseKey;
              const isCompleted = idx < currentIdx;

              return (
                <button
                  key={phaseKey}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  data-testid={`phase-step-${phaseKey}`}
                  onClick={() => handleJumpPhase(phaseKey)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-all cursor-pointer ${
                    isCurrent
                      ? 'font-bold text-white'
                      : isCompleted
                        ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
                        : 'text-[var(--text-secondary)] border-[var(--border)] bg-[var(--bg-secondary)]'
                  }`}
                  style={
                    isCurrent
                      ? {
                          borderColor: 'var(--accent-primary)',
                          backgroundColor: 'rgba(79, 195, 247, 0.24)',
                        }
                      : undefined
                  }
                >
                  {idx + 1}. {meta.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Step / Replay / Auto-Run Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="reset-to-opening-btn"
              onClick={() => handleJumpPhase('opening')}
              className="px-2.5 py-1.5 rounded-lg text-xs font-mono border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              ⏮ Opening
            </button>
            <button
              type="button"
              data-testid="advance-round-btn"
              disabled={!nextPhase}
              onClick={handleAdvanceRound}
              className="px-3 py-1.5 rounded-lg text-xs font-mono font-bold bg-[var(--accent-primary)] text-slate-950 disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90 cursor-pointer"
            >
              {nextPhase
                ? `▶ Advance (${PHASE_METADATA[nextPhase].shortLabel})`
                : '✓ Resolved'}
            </button>
            <button
              type="button"
              data-testid="auto-deliberate-btn"
              onClick={handleToggleAutoPlay}
              className="px-3 py-1.5 rounded-lg text-xs font-mono border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] hover:bg-white/10 cursor-pointer"
            >
              {isAutoPlaying ? '⏸ Pause' : '⏯ Auto-Run'}
            </button>
          </div>
        </div>
      </div>

      {/* Main Chamber Grid: Left (Stage + Ledger) / Right (Consensus + Voting Matrix) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left 7 Columns: Round Table Stage + Deliberation Ledger */}
        <div className="xl:col-span-7 space-y-5">
          <RoundTableStage
            councilors={deliberation.councilors}
            argumentsList={deliberation.arguments}
            activePhase={deliberation.phase}
            topic={deliberation.topic}
            consensus={
              evaluation.votesCast > 0
                ? evaluation.consensusPercentage
                : deliberation.consensus
            }
            selectedCouncilorId={selectedCouncilorId}
            onSelectCouncilor={setSelectedCouncilorId}
            onToggleSpecialist={handleToggleSpecialist}
          />

          {/* Deliberation Ledger: Transcript | Stance Shifts | Token Cost | Evidence */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  data-testid="ledger-tab-transcript"
                  onClick={() => setLedgerTab('transcript')}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                    ledgerTab === 'transcript'
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  💬 Floor Transcript ({deliberation.arguments.length})
                </button>
                <button
                  type="button"
                  data-testid="ledger-tab-shifts"
                  onClick={() => setLedgerTab('shifts')}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                    ledgerTab === 'shifts'
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  🔄 Stance Shifts ({stanceShifts.length})
                </button>
                <button
                  type="button"
                  data-testid="ledger-tab-tokens"
                  onClick={() => setLedgerTab('tokens')}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                    ledgerTab === 'tokens'
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  🪙 Round Token Cost ({telemetry?.rounds.length ?? 0})
                </button>
                <button
                  type="button"
                  data-testid="ledger-tab-evidence"
                  onClick={() => setLedgerTab('evidence')}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono cursor-pointer ${
                    ledgerTab === 'evidence'
                      ? 'bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  📎 Evidence ({deliberation.evidence.length})
                </button>
              </div>
            </div>

            {/* Tab 1: Transcript + Live Argument Composer */}
            {ledgerTab === 'transcript' && (
              <div className="space-y-4">
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                  {deliberation.arguments.map((arg) => {
                    const speaker = deliberation.councilors.find(
                      (c) => c.id === arg.councilorId
                    );
                    const target = arg.targetCouncilorId
                      ? deliberation.councilors.find(
                          (c) => c.id === arg.targetCouncilorId
                        )
                      : undefined;
                    const roleColor = speaker
                      ? speaker.color ?? ROLE_COLORS[speaker.role]
                      : '#60A5FA';

                    return (
                      <div
                        key={arg.id}
                        onClick={() => setSelectedCouncilorId(arg.councilorId)}
                        className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] hover:border-white/25 transition-colors cursor-pointer space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{speaker?.emoji ?? '🤖'}</span>
                            <strong className="text-[var(--text-primary)]">
                              {speaker?.name ?? arg.councilorId}
                            </strong>
                            {speaker && (
                              <span style={{ color: roleColor }}>
                                ({speaker.role})
                              </span>
                            )}
                            <span className="px-1.5 py-0.5 rounded bg-white/5 text-[var(--text-secondary)]">
                              {PHASE_METADATA[arg.phase]?.shortLabel ??
                                arg.phase}
                            </span>
                            <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300">
                              {arg.type}
                            </span>
                            {target && (
                              <span className="text-orange-300">
                                → {target.emoji} {target.name}
                              </span>
                            )}
                          </div>
                          {arg.tokens && (
                            <span className="text-[var(--text-secondary)]">
                              {arg.tokens.input + arg.tokens.output} tok · $
                              {arg.tokens.costUsd.toFixed(4)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs sm:text-sm text-[var(--text-primary)] leading-relaxed">
                          {arg.content}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {/* Live Floor Argument / Rebuttal Injection Form */}
                <form
                  onSubmit={handleSubmitFloorArgument}
                  className="pt-3 border-t border-[var(--border)] space-y-2"
                >
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    Inject Live Floor Remark / Rebuttal:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label="Speaking Councilor"
                      value={composerSpeakerId}
                      onChange={(e) => setComposerSpeakerId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)]"
                    >
                      {activeCouncilors.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.emoji} {c.name} ({c.role})
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Target Councilor (Optional Rebuttal)"
                      value={composerTargetId}
                      onChange={(e) => setComposerTargetId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)]"
                    >
                      <option value="">No target (Floor statement)</option>
                      {activeCouncilors
                        .filter((c) => c.id !== composerSpeakerId)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            ↳ Rebut {c.emoji} {c.name} ({c.role})
                          </option>
                        ))}
                    </select>

                    <select
                      aria-label="Stance"
                      value={composerStance}
                      onChange={(e) =>
                        setComposerStance(e.target.value as StanceValue)
                      }
                      className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)]"
                    >
                      <option value="support">Support</option>
                      <option value="conditional">Conditional</option>
                      <option value="neutral">Neutral</option>
                      <option value="oppose">Oppose</option>
                    </select>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      placeholder="Enter councilor argument or cross-examination..."
                      className="flex-1 px-3 py-1.5 rounded-lg text-xs bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    />
                    <button
                      type="submit"
                      disabled={!composerText.trim()}
                      className="px-3.5 py-1.5 rounded-lg text-xs font-mono font-bold bg-[var(--accent-primary)] text-slate-950 disabled:opacity-40 cursor-pointer"
                    >
                      Speak
                    </button>
                  </div>
                </form>
              </div>
            )}

            {/* Tab 2: Stance Shift Tracker */}
            {ledgerTab === 'shifts' && (
              <div data-testid="stance-shifts-panel" className="space-y-2.5">
                {stanceShifts.length === 0 ? (
                  <p className="text-xs font-mono text-[var(--text-secondary)] py-4 text-center">
                    No stance shifts recorded yet in the reached rounds. Advance into Refinement & Voting to observe position convergence!
                  </p>
                ) : (
                  stanceShifts.map((shift, idx) => (
                    <div
                      key={`${shift.councilorId}-${shift.toPhase}-${idx}`}
                      className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                        <span>
                          {shift.emoji}{' '}
                          <strong className="text-[var(--text-primary)]">
                            {shift.councilorName}
                          </strong>{' '}
                          <span className="text-[var(--text-secondary)]">
                            ({shift.role})
                          </span>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                          {shift.fromStance.toUpperCase()} →{' '}
                          {shift.toStance.toUpperCase()} (
                          {shift.confidenceDelta >= 0 ? '+' : ''}
                          {Math.round(shift.confidenceDelta * 100)}% conf)
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                        {PHASE_METADATA[shift.fromPhase]?.shortLabel ??
                          shift.fromPhase}{' '}
                        →{' '}
                        {PHASE_METADATA[shift.toPhase]?.shortLabel ??
                          shift.toPhase}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {shift.summary}
                      </p>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Tab 3: Token Cost per Deliberation Round */}
            {ledgerTab === 'tokens' && telemetry && (
              <div data-testid="round-token-table" className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                      Total Tokens
                    </div>
                    <div className="text-sm font-bold font-mono text-[var(--text-primary)]">
                      {telemetry.totalTokens.toLocaleString()}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                      Input / Output
                    </div>
                    <div className="text-xs font-bold font-mono text-[var(--text-primary)]">
                      {telemetry.totalInputTokens.toLocaleString()} /{' '}
                      {telemetry.totalOutputTokens.toLocaleString()}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                      Deliberation Cost
                    </div>
                    <div className="text-sm font-bold font-mono text-emerald-400">
                      ${telemetry.totalCostUsd.toFixed(4)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                      Avg Round Latency
                    </div>
                    <div className="text-sm font-bold font-mono text-sky-300">
                      {(telemetry.avgRoundLatencyMs / 1000).toFixed(2)}s
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                        <th className="py-2 pr-3">Round</th>
                        <th className="py-2 pr-3">Turns</th>
                        <th className="py-2 pr-3">Input</th>
                        <th className="py-2 pr-3">Output</th>
                        <th className="py-2 pr-3">Latency</th>
                        <th className="py-2 text-right">Est. USD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {telemetry.rounds.map((r) => (
                        <tr
                          key={r.phase}
                          className="border-b border-[var(--border)]/50 text-[var(--text-primary)]"
                        >
                          <td className="py-2 pr-3">
                            {PHASE_METADATA[r.phase]?.label ?? r.phase}
                          </td>
                          <td className="py-2 pr-3">{r.turnCount}</td>
                          <td className="py-2 pr-3">
                            {r.inputTokens.toLocaleString()}
                          </td>
                          <td className="py-2 pr-3">
                            {r.outputTokens.toLocaleString()}
                          </td>
                          <td className="py-2 pr-3">
                            {(r.latencyMs / 1000).toFixed(2)}s
                          </td>
                          <td className="py-2 text-right text-emerald-400">
                            ${r.estimatedCostUsd.toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tab 4: Evidence Board */}
            {ledgerTab === 'evidence' && (
              <div data-testid="evidence-board" className="space-y-2.5">
                {deliberation.evidence.map((ev) => {
                  const submitter = deliberation.councilors.find(
                    (c) => c.id === ev.submittedBy
                  );
                  return (
                    <div
                      key={ev.id}
                      className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[var(--text-primary)]">
                          📄 {ev.title}
                        </span>
                        {ev.metricBadge && (
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-purple-500/20 text-purple-300 border border-purple-500/30">
                            {ev.metricBadge}
                          </span>
                        )}
                      </div>
                      {ev.content && (
                        <p className="text-xs text-[var(--text-secondary)]">
                          {ev.content}
                        </p>
                      )}
                      {submitter && (
                        <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                          Submitted by {submitter.emoji} {submitter.name} (
                          {submitter.role})
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right 5 Columns: Consensus Meter + Voting Matrix */}
        <div className="xl:col-span-5 space-y-5">
          <ConsensusMeter
            evaluation={evaluation}
            dissentSummary={dissentSummary}
            outcome={deliberation.outcome}
            phase={deliberation.phase}
            provisionalConsensus={deliberation.consensus}
          />

          <VotingMatrix
            councilors={deliberation.councilors}
            votes={deliberation.votes}
            phase={deliberation.phase}
            vetoPower={consensusConfig.vetoPower}
            onCastVote={handleCastVote}
          />
        </div>
      </div>
    </section>
  );
}

export default CouncilChamber;
