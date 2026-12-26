"use client";

import React from 'react';
import type {
  Councilor,
  DeliberationPhase,
  Vote,
  VoteChoice,
} from '@/lib/council/types';
import { ROLE_COLORS } from '@/lib/council/config';
import { VOTE_CHOICE_META } from '@/lib/consensus';

export interface VotingMatrixProps {
  councilors: Councilor[];
  votes: Vote[];
  phase: DeliberationPhase;
  vetoPower?: string[];
  onCastVote?: (
    councilorId: string,
    choice: VoteChoice,
    reasoning?: string,
    conditions?: string[]
  ) => void;
}

const ALL_VOTE_CHOICES: VoteChoice[] = [
  'YES',
  'YES_CONDITIONAL',
  'ABSTAIN',
  'NO_CONDITIONAL',
  'NO_HARD',
];

export function VotingMatrix({
  councilors,
  votes,
  phase,
  vetoPower = ['Ethicist', 'Sentinel'],
  onCastVote,
}: VotingMatrixProps) {
  const activeCouncilors = councilors.filter((c) => c.isActive);
  const voteByCouncilor = new Map(votes.map((v) => [v.councilorId, v]));

  const tally: Record<VoteChoice, number> = {
    YES: 0,
    YES_CONDITIONAL: 0,
    ABSTAIN: 0,
    NO_CONDITIONAL: 0,
    NO_HARD: 0,
  };
  for (const v of votes) {
    tally[v.choice] += 1;
  }

  const isVotingOpen =
    phase === 'voting' || phase === 'resolution' || votes.length > 0;

  return (
    <div
      data-testid="voting-matrix"
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-pixel text-xs sm:text-sm text-[var(--text-primary)]">
            🗳️ VOTING MATRIX
          </h3>
          <p className="text-[11px] font-mono text-[var(--text-secondary)]">
            {votes.length}/{activeCouncilors.length} Ballots Cast · Weighted Roll-Call
          </p>
        </div>

        {/* Tally Pills */}
        <div className="flex flex-wrap gap-1.5">
          {ALL_VOTE_CHOICES.map((choice) => {
            const meta = VOTE_CHOICE_META[choice];
            return (
              <span
                key={choice}
                className="px-2 py-0.5 rounded text-[10px] font-mono border"
                style={{
                  borderColor: `${meta.color}45`,
                  backgroundColor: `${meta.color}18`,
                  color: meta.color,
                }}
              >
                {meta.shortLabel}: {tally[choice]}
              </span>
            );
          })}
        </div>
      </div>

      {/* Councilor Roll-Call Rows */}
      <div className="space-y-2.5">
        {activeCouncilors.map((councilor) => {
          const vote = voteByCouncilor.get(councilor.id);
          const roleColor = councilor.color ?? ROLE_COLORS[councilor.role];
          const hasVeto =
            Boolean(councilor.hasVetoPower) ||
            vetoPower.includes(councilor.role) ||
            vetoPower.includes(councilor.id);
          const choiceMeta = vote ? VOTE_CHOICE_META[vote.choice] : undefined;

          return (
            <div
              key={councilor.id}
              data-testid={`vote-row-${councilor.role.toLowerCase()}`}
              className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-base">{councilor.emoji}</span>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-[var(--text-primary)]">
                        {councilor.name}
                      </span>
                      <span
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded"
                        style={{
                          backgroundColor: `${roleColor}22`,
                          color: roleColor,
                        }}
                      >
                        {councilor.role}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                        {(councilor.votingWeight ?? 1).toFixed(1)}x
                      </span>
                      {hasVeto && (
                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 border border-red-500/30">
                          🛡️ VETO
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--text-secondary)]">
                      {councilor.model}
                    </div>
                  </div>
                </div>

                {/* Current Vote or Pending Status */}
                <div>
                  {vote && choiceMeta ? (
                    <span
                      data-testid={`vote-badge-${councilor.role.toLowerCase()}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-mono font-bold border"
                      style={{
                        borderColor: `${choiceMeta.color}60`,
                        backgroundColor: `${choiceMeta.color}22`,
                        color: choiceMeta.color,
                      }}
                    >
                      {choiceMeta.icon} {choiceMeta.shortLabel}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono text-[var(--text-secondary)] bg-white/5">
                      ⏳ {isVotingOpen ? 'Awaiting ballot' : `Stance: ${councilor.stance}`}
                    </span>
                  )}
                </div>
              </div>

              {/* Reasoning & Attached Conditions */}
              {vote && (
                <div className="text-xs text-[var(--text-secondary)] space-y-1 pl-6">
                  <p>{vote.reasoning}</p>
                  {vote.conditions && vote.conditions.length > 0 && (
                    <ul className="space-y-0.5 pt-0.5">
                      {vote.conditions.map((cond, idx) => (
                        <li
                          key={idx}
                          className="text-[11px] font-mono text-sky-300 flex items-start gap-1.5"
                        >
                          <span>↳ Condition:</span>
                          <span>{cond}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Interactive Override / Live Vote Controls */}
              {onCastVote && (
                <div
                  className="flex flex-wrap items-center gap-1 pt-1 pl-6"
                  aria-label={`Override vote for ${councilor.name}`}
                >
                  <span className="text-[10px] font-mono text-[var(--text-secondary)] mr-1">
                    Cast:
                  </span>
                  {ALL_VOTE_CHOICES.map((choice) => {
                    const meta = VOTE_CHOICE_META[choice];
                    const isSelected = vote?.choice === choice;
                    return (
                      <button
                        key={choice}
                        type="button"
                        data-testid={`cast-${councilor.role.toLowerCase()}-${choice}`}
                        onClick={() =>
                          onCastVote(
                            councilor.id,
                            choice,
                            vote?.reasoning,
                            choice === 'YES_CONDITIONAL' &&
                              (!vote?.conditions || vote.conditions.length === 0)
                              ? [
                                  `Require ${councilor.role.toLowerCase()} sign-off telemetry before full rollout`,
                                ]
                              : vote?.conditions
                          )
                        }
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-all cursor-pointer ${
                          isSelected
                            ? 'font-bold'
                            : 'opacity-65 hover:opacity-100'
                        }`}
                        style={{
                          borderColor: isSelected ? meta.color : 'var(--border)',
                          backgroundColor: isSelected
                            ? `${meta.color}28`
                            : 'transparent',
                          color: isSelected
                            ? meta.color
                            : 'var(--text-secondary)',
                        }}
                      >
                        {meta.shortLabel}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default VotingMatrix;
