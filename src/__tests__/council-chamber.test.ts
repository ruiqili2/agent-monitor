// ============================================================================
// AI Council Chamber & Multi-Agent Deliberation Stage — Unit & Component Tests
// ============================================================================

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  ALL_COUNCILOR_CONFIGS,
  calculateModelTokenCost,
  CORE_COUNCILORS,
  DEFAULT_CONSENSUS_CONFIG,
  DELIBERATION_PHASE_ORDER,
  SPECIALIST_COUNCILORS,
  toRuntimeCouncilor,
} from '@/lib/council/config';
import type { Councilor, Vote } from '@/lib/council/types';
import {
  calculateConsensus,
  evaluateCouncilConsensus,
  extractDissentSummary,
} from '@/lib/consensus';
import {
  advanceDeliberationRound,
  castCouncilVote,
  COUNCIL_PRESETS,
  createCustomDeliberation,
  createDeliberationSession,
  createDeliberationTopic,
  createPresetDeliberation,
  submitCouncilArgument,
  toggleSpecialistCouncilor,
} from '@/lib/deliberation';
import RoundTableStage from '@/components/council/RoundTableStage';
import VotingMatrix from '@/components/council/VotingMatrix';
import ConsensusMeter from '@/components/council/ConsensusMeter';
import CouncilChamber from '@/components/council/CouncilChamber';
import CouncilPage from '@/app/council/page';

function buildActiveCouncil(): Councilor[] {
  return ALL_COUNCILOR_CONFIGS.filter((c) => c.role !== 'Researcher').map(
    (cfg) => toRuntimeCouncilor(cfg, { isActive: true })
  );
}

// ---------------------------------------------------------------------------
// 1. Councilor Configuration & Token Cost Pricing
// ---------------------------------------------------------------------------

describe('Council Configurations & Pricing', () => {
  it('defines Speaker and Specialist Councilors with distinct roles and weights', () => {
    expect(CORE_COUNCILORS.map((c) => c.role)).toEqual([
      'Speaker',
      'Technocrat',
      'Ethicist',
      'Pragmatist',
    ]);
    expect(Object.values(SPECIALIST_COUNCILORS).map((c) => c.role)).toEqual(
      expect.arrayContaining(['Skeptic', 'Sentinel', 'Economist', 'Researcher'])
    );

    const speaker = CORE_COUNCILORS.find((c) => c.role === 'Speaker')!;
    expect(speaker.votingWeight).toBeGreaterThan(1.0);
  });

  it('calculates deterministic per-turn USD token cost across frontier and local models', () => {
    const opusCost = calculateModelTokenCost('claude-opus-4-6', 2000, 500);
    const localQwenCost = calculateModelTokenCost(
      'local/qwen2.5-coder-32b',
      2000,
      500
    );

    // Opus: (2000/1e6)*15 + (500/1e6)*75 = 0.03 + 0.0375 = 0.0675
    expect(opusCost).toBeCloseTo(0.0675, 5);
    expect(localQwenCost).toBeLessThan(opusCost);
    expect(localQwenCost).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Weighted 5-Choice Consensus & Dissent Engine
// ---------------------------------------------------------------------------

describe('evaluateCouncilConsensus & extractDissentSummary', () => {
  const council = buildActiveCouncil(); // 7 councilors

  it('resolves to APPROVED when pure YES votes exceed supermajority threshold', () => {
    const votes: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: c.role === 'Skeptic' ? 'NO_CONDITIONAL' : 'YES',
      reasoning: 'Solid architecture.',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(votes, council);
    expect(result.quorumMet).toBe(true);
    expect(result.hasVeto).toBe(false);
    expect(result.consensusPercentage).toBeGreaterThan(80);
    expect(result.decision).toBe('APPROVED');
  });

  it('resolves to APPROVED_CONDITIONAL and collects deduplicated conditions when YES_CONDITIONAL votes participate', () => {
    const votes: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice:
        c.role === 'Pragmatist' || c.role === 'Sentinel'
          ? 'YES_CONDITIONAL'
          : 'YES',
      reasoning: 'Approve with guardrails.',
      conditions:
        c.role === 'Pragmatist'
          ? ['Ship behind feature flag', 'Zero external brokers']
          : c.role === 'Sentinel'
            ? ['Zero external brokers', 'HMAC token scoping']
            : undefined,
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(votes, council);
    expect(result.decision).toBe('APPROVED_CONDITIONAL');
    expect(result.conditions).toEqual([
      'Ship behind feature flag',
      'Zero external brokers',
      'HMAC token scoping',
    ]);
  });

  it('excludes ABSTAIN from active approval denominator while counting toward quorum', () => {
    // 4 councilors vote ABSTAIN, 3 vote YES -> 7/7 quorum met, 100% of active weight is YES
    const votes: Vote[] = council.map((c, idx) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: idx < 3 ? 'YES' : 'ABSTAIN',
      reasoning: idx < 3 ? 'Approve' : 'Neutral',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(votes, council);
    expect(result.quorumMet).toBe(true);
    expect(result.consensusPercentage).toBe(100);
    expect(result.decision).toBe('APPROVED');
  });

  it('resolves to DEFERRED when quorum is not met or all ballots are ABSTAIN', () => {
    const twoVotes: Vote[] = council.slice(0, 2).map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: 'YES',
      reasoning: 'Early vote',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const underQuorum = evaluateCouncilConsensus(twoVotes, council);
    expect(underQuorum.quorumMet).toBe(false);
    expect(underQuorum.decision).toBe('DEFERRED');

    const allAbstain: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: 'ABSTAIN',
      reasoning: 'Need data',
      timestamp: 1000,
      weight: 1.0,
    }));
    const abstainResult = evaluateCouncilConsensus(allAbstain, council);
    expect(abstainResult.quorumMet).toBe(true);
    expect(abstainResult.decision).toBe('DEFERRED');
  });

  it('triggers VETOED when Ethicist or Sentinel casts NO_HARD even against 6 YES votes', () => {
    const votes: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: c.role === 'Sentinel' ? 'NO_HARD' : 'YES',
      reasoning:
        c.role === 'Sentinel'
          ? 'Critical cross-session token leak'
          : 'Ship now',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(
      votes,
      council,
      DEFAULT_CONSENSUS_CONFIG
    );
    expect(result.hasVeto).toBe(true);
    expect(result.vetoedBy[0]?.role).toBe('Sentinel');
    expect(result.decision).toBe('VETOED');
  });

  it('does NOT trigger VETOED when a non-veto role (Skeptic) casts NO_HARD', () => {
    const votes: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: c.role === 'Skeptic' ? 'NO_HARD' : 'YES',
      reasoning: c.role === 'Skeptic' ? 'Too complex' : 'Approved',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(
      votes,
      council,
      DEFAULT_CONSENSUS_CONFIG
    );
    expect(result.hasVeto).toBe(false);
    expect(result.decision).toBe('APPROVED');
  });

  it('resolves to REJECTED when majority opposes without invoking a formal veto', () => {
    const votes: Vote[] = council.map((c) => ({
      id: `v-${c.id}`,
      councilorId: c.id,
      councilorRole: c.role,
      choice: c.role === 'Technocrat' ? 'YES' : 'NO_CONDITIONAL',
      reasoning: 'Costs outweigh benefits.',
      timestamp: 1000,
      weight: c.votingWeight ?? 1.0,
    }));

    const result = evaluateCouncilConsensus(votes, council);
    expect(result.hasVeto).toBe(false);
    expect(result.consensusPercentage).toBeLessThan(45);
    expect(result.decision).toBe('REJECTED');
  });

  it('extracts structured DissentSummary prioritizing vetoes and conditional mitigations', () => {
    const releaseDelib = createPresetDeliberation('release-gate', {
      initialPhase: 'resolution',
    });
    const summary = extractDissentSummary(
      releaseDelib.votes,
      releaseDelib.councilors,
      releaseDelib.arguments
    );

    expect(summary.hasDissent).toBe(true);
    expect(summary.hasHardVeto).toBe(true);
    expect(summary.vetoedBy).toEqual(
      expect.arrayContaining(['Sentinel', 'Ethicist'])
    );
    expect(summary.records[0]?.isVeto).toBe(true);
    expect(summary.mitigationConditions.length).toBeGreaterThan(0);
  });

  it('preserves legacy DeliberationSession consensus calculation', () => {
    const agents = [
      { id: 'a1', name: 'A1', emoji: '🤖', color: '#fff', avatar: 'robot' as const },
      { id: 'a2', name: 'A2', emoji: '⚡', color: '#fff', avatar: 'glasses' as const },
      { id: 'a3', name: 'A3', emoji: '🧘', color: '#fff', avatar: 'hoodie' as const },
      { id: 'a4', name: 'A4', emoji: '💡', color: '#fff', avatar: 'suit' as const },
    ];
    const topic = createDeliberationTopic('t1', 'Test', 'Desc', agents[0]!, agents);
    topic.voteCount = 3;
    const session = createDeliberationSession('s1', topic, agents);
    const res = calculateConsensus(session);
    expect(res.reached).toBe(true);
    expect(res.supportPercentage).toBe(0.75);
  });
});

// ---------------------------------------------------------------------------
// 3. Presets, Round Progression, Stance Shifts & Token Telemetry
// ---------------------------------------------------------------------------

describe('Multi-Round Deliberation Engine & Presets', () => {
  it('ships 3 distinct built-in presets covering APPROVED_CONDITIONAL, VETOED, and APPROVED', () => {
    expect(COUNCIL_PRESETS).toHaveLength(3);

    const arch = createPresetDeliberation('arch-rfc', {
      initialPhase: 'resolution',
    });
    const gate = createPresetDeliberation('release-gate', {
      initialPhase: 'resolution',
    });
    const routing = createPresetDeliberation('model-routing', {
      initialPhase: 'resolution',
    });

    expect(arch.outcome?.decision).toBe('APPROVED_CONDITIONAL');
    expect(gate.outcome?.decision).toBe('VETOED');
    expect(routing.outcome?.decision).toBe('APPROVED');
  });

  it('advances step-by-step across all 6 canonical phases from opening to resolution', () => {
    let state = createPresetDeliberation('arch-rfc', {
      initialPhase: 'opening',
    });
    expect(state.phase).toBe('opening');
    expect(state.votes).toHaveLength(0);
    expect(state.outcome).toBeUndefined();

    const visited: string[] = [state.phase];
    while (state.phase !== 'resolution') {
      state = advanceDeliberationRound(state);
      visited.push(state.phase);
    }

    expect(visited).toEqual([...DELIBERATION_PHASE_ORDER]);
    expect(state.status).toBe('completed');
    expect(state.votes.length).toBeGreaterThanOrEqual(6);
    expect(state.outcome?.decision).toBe('APPROVED_CONDITIONAL');
  });

  it('tracks stance shifts across rounds as councilors converge during refinement', () => {
    const resolved = createPresetDeliberation('arch-rfc', {
      initialPhase: 'resolution',
    });
    const shifts = resolved.stanceShifts ?? [];
    expect(shifts.length).toBeGreaterThanOrEqual(3);

    const pragmatistShift = shifts.find(
      (s) => s.role === 'Pragmatist' && s.toPhase === 'refinement'
    );
    expect(pragmatistShift).toBeDefined();
    expect(pragmatistShift?.fromStance).toBe('oppose');
    expect(pragmatistShift?.toStance).toBe('conditional');
  });

  it('calculates per-round token usage and cumulative USD cost across all 6 phases', () => {
    const resolved = createPresetDeliberation('model-routing', {
      initialPhase: 'resolution',
    });
    const telemetry = resolved.telemetry!;
    expect(telemetry.rounds).toHaveLength(6);

    const sumFromRounds = telemetry.rounds.reduce(
      (acc, r) => acc + r.totalTokens,
      0
    );
    expect(telemetry.totalTokens).toBe(sumFromRounds);
    expect(telemetry.totalCostUsd).toBeGreaterThan(0);
    expect(telemetry.avgRoundLatencyMs).toBeGreaterThan(0);
  });

  it('supports starting a custom topic deliberation and advancing it to resolution', () => {
    let custom = createCustomDeliberation({
      topic: 'Adopt WebAssembly plugin isolation for community skills',
      context: 'Zero host filesystem access by default with <15ms cold start.',
      initialPhase: 'opening',
    });

    expect(custom.phase).toBe('opening');
    expect(custom.category).toBe('custom');

    for (let i = 0; i < 5; i += 1) {
      custom = advanceDeliberationRound(custom);
    }

    expect(custom.phase).toBe('resolution');
    expect(custom.outcome?.decision).toBe('APPROVED_CONDITIONAL');
  });

  it('automatically triggers Sentinel/Ethicist VETO on unsafe custom motions', () => {
    const unsafe = createCustomDeliberation({
      topic: 'Disable auth and allow untrusted raw eval on host shell',
      initialPhase: 'resolution',
    });

    expect(unsafe.outcome?.decision).toBe('VETOED');
  });

  it('recomputes consensus & resolution live when casting votes, injecting arguments, or toggling specialists', () => {
    let delib = createPresetDeliberation('release-gate', {
      initialPhase: 'resolution',
    });
    expect(delib.outcome?.decision).toBe('VETOED');

    // Flip all opposing councilors to YES / YES_CONDITIONAL after hotfix verification
    for (const c of delib.councilors.filter((x) => x.isActive)) {
      delib = castCouncilVote(delib, {
        councilorId: c.id,
        choice: c.role === 'Sentinel' ? 'YES_CONDITIONAL' : 'YES',
        conditions:
          c.role === 'Sentinel' ? ['Chaos soak test verified clean'] : undefined,
      });
    }
    expect(delib.outcome?.decision).toBe('APPROVED_CONDITIONAL');

    const prevArgCount = delib.arguments.length;
    delib = submitCouncilArgument(delib, {
      councilorId: 'technocrat-001',
      targetCouncilorId: 'sentinel-001',
      content: '4-hour soak trace attached with flat heap.',
      stance: 'support',
    });
    expect(delib.arguments).toHaveLength(prevArgCount + 1);

    const toggled = toggleSpecialistCouncilor(delib, 'economist-001');
    const econ = toggled.councilors.find((c) => c.id === 'economist-001');
    expect(econ?.isActive).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4. React Component Tests (RoundTableStage, VotingMatrix, ConsensusMeter, CouncilChamber, /council)
// ---------------------------------------------------------------------------

describe('Council Chamber UI Components', () => {
  it('renders RoundTableStage with Speaker, Specialist Councilors, speaking aura, callout, and rebuttal arrows', () => {
    const delib = createPresetDeliberation('arch-rfc', {
      initialPhase: 'debate_round_2',
    });

    render(
      React.createElement(RoundTableStage, {
        councilors: delib.councilors,
        argumentsList: delib.arguments,
        activePhase: delib.phase,
        topic: delib.topic,
        consensus: delib.consensus,
      })
    );

    expect(screen.getByTestId('round-table-stage')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-speaker')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-technocrat')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-ethicist')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-pragmatist')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-skeptic')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-sentinel')).toBeInTheDocument();
    expect(screen.getByTestId('councilor-seat-economist')).toBeInTheDocument();
    expect(screen.getByTestId('speaking-aura')).toBeInTheDocument();
    expect(screen.getByTestId('live-argument-callout')).toBeInTheDocument();
    expect(
      screen.getByTestId('rebuttal-arrow-technocrat-001-to-pragmatist-001')
    ).toBeInTheDocument();
  });

  it('renders VotingMatrix & ConsensusMeter and invokes onCastVote when a ballot button is clicked', () => {
    const delib = createPresetDeliberation('arch-rfc', {
      initialPhase: 'resolution',
    });
    const evaluation = evaluateCouncilConsensus(delib.votes, delib.councilors);
    const dissent = extractDissentSummary(
      delib.votes,
      delib.councilors,
      delib.arguments
    );
    const onCastVote = vi.fn();

    render(
      React.createElement(
        'div',
        null,
        React.createElement(ConsensusMeter, {
          evaluation,
          dissentSummary: dissent,
          outcome: delib.outcome,
          phase: delib.phase,
        }),
        React.createElement(VotingMatrix, {
          councilors: delib.councilors,
          votes: delib.votes,
          phase: delib.phase,
          onCastVote,
        })
      )
    );

    expect(screen.getByTestId('consensus-percentage')).toHaveTextContent(
      '100.0%'
    );
    expect(screen.getByTestId('conditions-list')).toBeInTheDocument();
    expect(screen.getByTestId('resolution-outcome-badge')).toHaveTextContent(
      'APPROVED_CONDITIONAL'
    );

    fireEvent.click(screen.getByTestId('cast-sentinel-NO_HARD'));
    expect(onCastVote).toHaveBeenCalledWith(
      'sentinel-001',
      'NO_HARD',
      expect.any(String),
      expect.anything()
    );
  });

  it('switches presets in CouncilChamber and reflects VETOED vs APPROVED resolutions', () => {
    render(React.createElement(CouncilChamber, { mode: 'embedded' }));

    expect(screen.getByTestId('resolution-outcome-badge')).toHaveTextContent(
      'APPROVED_CONDITIONAL'
    );

    // Switch to Release Gate preset -> VETOED
    fireEvent.click(screen.getByTestId('preset-btn-release-gate'));
    expect(screen.getByTestId('resolution-outcome-badge')).toHaveTextContent(
      'VETOED'
    );
    expect(screen.getByTestId('veto-alert-banner')).toBeInTheDocument();

    // Switch to Model Routing preset -> APPROVED
    fireEvent.click(screen.getByTestId('preset-btn-model-routing'));
    expect(screen.getByTestId('resolution-outcome-badge')).toHaveTextContent(
      'APPROVED'
    );
  });

  it('supports resetting to Opening and advancing rounds live to Resolution in CouncilChamber', () => {
    const onResolution = vi.fn();
    render(
      React.createElement(CouncilChamber, {
        initialPresetId: 'model-routing',
        initialPhase: 'opening',
        onResolution,
      })
    );

    const advanceBtn = screen.getByTestId('advance-round-btn');
    expect(advanceBtn).toHaveTextContent('Advance (Debate R1)');

    // Advance all 5 transitions: opening -> R1 -> R2 -> refinement -> voting -> resolution
    for (let i = 0; i < 5; i += 1) {
      fireEvent.click(screen.getByTestId('advance-round-btn'));
    }

    expect(onResolution).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('resolution-outcome-badge')).toHaveTextContent(
      'APPROVED'
    );
  });

  it('allows convening a custom topic deliberation and inspecting Stance Shifts & Round Token Cost tabs', () => {
    render(React.createElement(CouncilChamber));

    // Inspect Stance Shifts & Token Cost tabs
    fireEvent.click(screen.getByTestId('ledger-tab-shifts'));
    expect(screen.getByTestId('stance-shifts-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ledger-tab-tokens'));
    expect(screen.getByTestId('round-token-table')).toBeInTheDocument();

    // Open Custom Topic form and submit a new motion
    fireEvent.click(screen.getByTestId('open-custom-topic-btn'));
    fireEvent.change(screen.getByTestId('custom-topic-input'), {
      target: { value: 'Introduce Redis-free checkpoint streaming' },
    });
    fireEvent.click(screen.getByTestId('submit-custom-topic-btn'));

    expect(screen.getByTestId('deliberation-topic-heading')).toHaveTextContent(
      'Introduce Redis-free checkpoint streaming'
    );
    expect(screen.getByTestId('advance-round-btn')).not.toBeDisabled();
  });

  it('renders standalone /council page with navigation links back to / and /office', () => {
    render(React.createElement(CouncilPage));

    const dashLink = screen.getByTestId('nav-link-dashboard');
    const officeLink = screen.getByTestId('nav-link-office');

    expect(dashLink).toHaveAttribute('href', '/');
    expect(officeLink).toHaveAttribute('href', '/office');
    expect(screen.getByTestId('council-chamber')).toBeInTheDocument();
  });
});
