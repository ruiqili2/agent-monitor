// ============================================================================
// AI Council Chamber — Built-in Presets & Custom Deliberation Script Generator
// ============================================================================

import type {
  ArgumentKind,
  Councilor,
  DeliberationPhase,
  DeliberationPreset,
  EvidenceItem,
  StanceValue,
  VoteChoice,
} from './types';

export interface ScriptedArgumentSeed {
  councilorId: string;
  type: ArgumentKind;
  content: string;
  targetCouncilorId?: string;
  stance: StanceValue;
  confidence: number;
  inputTokens: number;
  outputTokens: number;
  references?: string[];
}

export interface ScriptedVoteSeed {
  councilorId: string;
  choice: VoteChoice;
  reasoning: string;
  conditions?: string[];
}

export interface ScriptedDeliberationBlueprint {
  preset: DeliberationPreset;
  evidence: Omit<EvidenceItem, 'timestamp'>[];
  rounds: Partial<Record<DeliberationPhase, ScriptedArgumentSeed[]>>;
  votes: ScriptedVoteSeed[];
  nextSteps: string[];
  roundLatencyMs: Partial<Record<DeliberationPhase, number>>;
}

export const COUNCIL_PRESET_BLUEPRINTS: ScriptedDeliberationBlueprint[] = [
  // -------------------------------------------------------------------------
  // Preset 1: Architecture RFC (APPROVED_CONDITIONAL)
  // -------------------------------------------------------------------------
  {
    preset: {
      id: 'arch-rfc',
      shortLabel: 'Architecture RFC',
      title: 'Architecture RFC: Monolith vs Event-Driven Subagents',
      category: 'architecture',
      badge: '🏗️ Architecture',
      context:
        'Proposal to refactor OpenClaw’s single-process orchestrator loop into an event-driven pub/sub bus with isolated worker subagents, backpressure queues, and replayable state journals.',
      activeCouncilorIds: [
        'speaker-001',
        'technocrat-001',
        'ethicist-001',
        'pragmatist-001',
        'skeptic-001',
        'sentinel-001',
        'economist-001',
      ],
      expectedOutcome: 'APPROVED_CONDITIONAL',
    },
    evidence: [
      {
        id: 'ev-arch-1',
        title: 'Orchestrator Event-Loop Flamegraph (16 Subagents)',
        type: 'data',
        metricBadge: 'p99 stall: 1,420ms',
        content:
          'Single-process state serialization blocks WebSocket heartbeats for 1.4s whenever >12 subagents stream tool output simultaneously.',
        submittedBy: 'technocrat-001',
      },
      {
        id: 'ev-arch-2',
        title: 'In-Process RingBuffer vs Redis Streams Spike',
        type: 'code',
        metricBadge: '0 external deps',
        content:
          'Typed SharedArrayBuffer/EventEmitter bus handles 48k events/sec in-memory with append-only JSONL replay log.',
        submittedBy: 'pragmatist-001',
      },
      {
        id: 'ev-arch-3',
        title: 'Subagent Capability Token Boundary Spec',
        type: 'document',
        metricBadge: 'HMAC-scoped',
        content:
          'Each spawned subagent receives a worktree-scoped capability envelope preventing cross-branch file mutation.',
        submittedBy: 'sentinel-001',
      },
    ],
    rounds: {
      opening: [
        {
          councilorId: 'speaker-001',
          type: 'opening',
          content:
            'We are convening on RFC-042: migrating from our monolithic orchestrator loop to an event-driven subagent bus. Success requires eliminating 1.4s heartbeat stalls above 12 concurrent agents without introducing distributed-systems operational drag.',
          stance: 'neutral',
          confidence: 0.86,
          inputTokens: 920,
          outputTokens: 210,
        },
      ],
      debate_round_1: [
        {
          councilorId: 'technocrat-001',
          type: 'evidence',
          content:
            'Flamegraphs prove our monolithic reducer stalls at 1,420ms p99 when 16 subagents stream diffs. Decoupling subagent execution onto an event bus with bounded backpressure drops p99 dispatch latency under 35ms.',
          stance: 'support',
          confidence: 0.91,
          inputTokens: 1280,
          outputTokens: 265,
          references: ['ev-arch-1'],
        },
        {
          councilorId: 'pragmatist-001',
          type: 'opening',
          content:
            'I oppose jumping straight to an external broker like Redis or NATS. Self-hosted OpenClaw users run `npx openclaw` on a laptop—forcing Docker sidecars will break zero-config onboarding and cost 3 weeks of migration.',
          stance: 'oppose',
          confidence: 0.78,
          inputTokens: 1340,
          outputTokens: 240,
        },
        {
          councilorId: 'skeptic-001',
          type: 'opening',
          content:
            'Async pub/sub introduces out-of-order tool completions and duplicate retries. Without monotonic sequence IDs and deterministic replay tests, race conditions will corrupt parent-child handoff state.',
          stance: 'oppose',
          confidence: 0.82,
          inputTokens: 1410,
          outputTokens: 255,
        },
        {
          councilorId: 'sentinel-001',
          type: 'opening',
          content:
            'If subagents publish events onto a shared bus, a prompt-injected worker could spoof `task_complete` or `tool_approval` events for sibling agents unless every envelope carries a scoped capability signature.',
          stance: 'conditional',
          confidence: 0.85,
          inputTokens: 1460,
          outputTokens: 230,
          references: ['ev-arch-3'],
        },
        {
          councilorId: 'economist-001',
          type: 'opening',
          content:
            'Event-driven isolation lets idle subagents hibernate context windows instead of polling full transcripts, cutting redundant prompt-cache reads by ~31% per multi-agent wave.',
          stance: 'support',
          confidence: 0.79,
          inputTokens: 1390,
          outputTokens: 195,
        },
        {
          councilorId: 'ethicist-001',
          type: 'question',
          content:
            'How do we guarantee human-in-the-loop pause/kill authority if subagents run asynchronously? An append-only audit journal must make autonomous chains more transparent, not harder to halt.',
          stance: 'neutral',
          confidence: 0.74,
          inputTokens: 1420,
          outputTokens: 205,
        },
      ],
      debate_round_2: [
        {
          councilorId: 'technocrat-001',
          type: 'rebuttal',
          targetCouncilorId: 'pragmatist-001',
          content:
            'Franklin raises a fair ops point—we do NOT need an external broker in Phase 1. An in-process typed EventBus backed by SQLite/JSONL WAL keeps `npx` zero-dependency while giving us clean pub/sub boundaries.',
          stance: 'support',
          confidence: 0.93,
          inputTokens: 1840,
          outputTokens: 270,
          references: ['ev-arch-2'],
        },
        {
          councilorId: 'skeptic-001',
          type: 'rebuttal',
          targetCouncilorId: 'technocrat-001',
          content:
            'Even in-process queues reorder across async worker Promises! Tesla, commit to Lamport/monotonic `seqId` per session plus property-based replay tests before flipping the default flag.',
          stance: 'oppose',
          confidence: 0.8,
          inputTokens: 1920,
          outputTokens: 245,
        },
        {
          councilorId: 'sentinel-001',
          type: 'rebuttal',
          targetCouncilorId: 'technocrat-001',
          content:
            'Agreed with Descartes on strict envelopes: each worker channel must bind `sessionId + worktreePath` via host-minted HMAC tokens, and Speaker kill-switch signals must preempt worker queues in <50ms.',
          stance: 'conditional',
          confidence: 0.88,
          inputTokens: 1980,
          outputTokens: 250,
          references: ['ev-arch-3'],
        },
      ],
      refinement: [
        {
          councilorId: 'pragmatist-001',
          type: 'compromise',
          targetCouncilorId: 'technocrat-001',
          content:
            'With Phase 1 scoped strictly to an embedded zero-dependency EventBus + JSONL journal, onboarding stays instant and migration drops to 5 days. Moving my stance from oppose to conditional support.',
          stance: 'conditional',
          confidence: 0.86,
          inputTokens: 2150,
          outputTokens: 235,
          references: ['ev-arch-2'],
        },
        {
          councilorId: 'skeptic-001',
          type: 'compromise',
          targetCouncilorId: 'speaker-001',
          content:
            'Adding monotonic `seqId` ordering and deterministic replay fuzz tests addresses my state-corruption concern. Shifting from oppose to conditional approval.',
          stance: 'conditional',
          confidence: 0.84,
          inputTokens: 2210,
          outputTokens: 210,
        },
        {
          councilorId: 'ethicist-001',
          type: 'compromise',
          targetCouncilorId: 'sentinel-001',
          content:
            'Preemptive circuit-breaker propagation (<50ms halt) plus immutable JSONL event provenance actually strengthens human oversight over our current monolith. Shifting from neutral to full support.',
          stance: 'support',
          confidence: 0.89,
          inputTokens: 2260,
          outputTokens: 225,
        },
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'Synthesis reached: we adopt the Event-Driven Subagent Bus as an embedded in-process engine first, gated by three binding engineering guardrails on zero external brokers, monotonic replay, and capability-scoped envelopes.',
          stance: 'support',
          confidence: 0.94,
          inputTokens: 2450,
          outputTokens: 260,
        },
      ],
      resolution: [
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'Resolution ratified: RFC-042 is APPROVED WITH CONDITIONS (100% weighted approval across 7 councilors). Engineering may proceed with Phase 1 embedded EventBus implementation subject to the three ratified guardrails.',
          stance: 'support',
          confidence: 0.96,
          inputTokens: 1620,
          outputTokens: 195,
        },
      ],
    },
    votes: [
      {
        councilorId: 'speaker-001',
        choice: 'YES',
        reasoning: 'Embedded event bus resolves concurrency stalls while preserving zero-config DX and auditability.',
      },
      {
        councilorId: 'technocrat-001',
        choice: 'YES',
        reasoning: 'Eliminates 1.4s main-loop head-of-line blocking and unlocks clean backpressure control.',
      },
      {
        councilorId: 'ethicist-001',
        choice: 'YES',
        reasoning: 'Append-only event provenance and <50ms preemptive halt improve human-in-the-loop safety.',
      },
      {
        councilorId: 'economist-001',
        choice: 'YES',
        reasoning: 'Reduces redundant context polling by ~31% with zero additional infrastructure spend.',
      },
      {
        councilorId: 'pragmatist-001',
        choice: 'YES_CONDITIONAL',
        reasoning: 'Supportive provided Phase 1 ships strictly in-process without external broker dependencies.',
        conditions: ['Ship Phase 1 with embedded in-process EventBus (zero external Redis/NATS dependency)'],
      },
      {
        councilorId: 'skeptic-001',
        choice: 'YES_CONDITIONAL',
        reasoning: 'Approve once strict event ordering and replay determinism are enforced in CI.',
        conditions: ['Enforce monotonic per-session sequence IDs and deterministic journal replay tests in CI'],
      },
      {
        councilorId: 'sentinel-001',
        choice: 'YES_CONDITIONAL',
        reasoning: 'Approve with cryptographic subagent identity binding and preemptive kill-switch routing.',
        conditions: ['Bind subagent bus envelopes to worktree-scoped HMAC tokens with <50ms halt preemption'],
      },
    ],
    nextSteps: [
      'Implement `SubagentEventBus` with bounded ring buffer and monotonic `seqId` in `src/lib/agent-protocol.ts`.',
      'Add HMAC capability envelope verification for child session events.',
      'Run 32-subagent concurrent stream benchmark and verify p99 heartbeat latency < 50ms.',
    ],
    roundLatencyMs: {
      opening: 1180,
      debate_round_1: 3840,
      debate_round_2: 2910,
      refinement: 3120,
      voting: 1640,
      resolution: 980,
    },
  },

  // -------------------------------------------------------------------------
  // Preset 2: Release Gate (VETOED)
  // -------------------------------------------------------------------------
  {
    preset: {
      id: 'release-gate',
      shortLabel: 'Release Gate v2.0',
      title: 'Release Gate: Ship v2.0 Friday vs Hold for Load Test',
      category: 'release',
      badge: '🚦 Release Gate',
      context:
        'whether to tag and announce AgentMonitor v2.0 this Friday at 17:00, despite a 50-agent soak test uncovering WebSocket backpressure memory growth and an unpatched reconnect session-token race at minute 42.',
      activeCouncilorIds: [
        'speaker-001',
        'technocrat-001',
        'ethicist-001',
        'pragmatist-001',
        'skeptic-001',
        'sentinel-001',
        'economist-001',
      ],
      expectedOutcome: 'VETOED',
    },
    evidence: [
      {
        id: 'ev-rel-1',
        title: '50-Agent Soak Test Trace (Minute 42)',
        type: 'data',
        metricBadge: 'RSS +1.9GB leak',
        content:
          'Unbounded WS broadcast queue retained detached socket buffers during burst reconnects, climbing to 2.4GB RSS.',
        submittedBy: 'technocrat-001',
      },
      {
        id: 'ev-rel-2',
        title: 'CVE-Candidate: Reconnect Session Frame Bleed',
        type: 'code',
        metricBadge: 'CVSS 8.1 High',
        content:
          'Stale multiplexer listener reuses recycled connection slot on rapid 101-Switching-Protocols retry, leaking 1-2 frames across sessions.',
        submittedBy: 'sentinel-001',
      },
    ],
    rounds: {
      opening: [
        {
          councilorId: 'speaker-001',
          type: 'opening',
          content:
            'Emergency Release Gate review for v2.0: community launch livestreams are scheduled for Friday, but soak testing surfaced memory growth and a reconnect race at minute 42. Shall we ship Friday with guardrails or hold until Tuesday?',
          stance: 'neutral',
          confidence: 0.84,
          inputTokens: 890,
          outputTokens: 195,
        },
      ],
      debate_round_1: [
        {
          councilorId: 'pragmatist-001',
          type: 'opening',
          content:
            '95% of users run ≤8 agents locally where minute-42 soak pressure never triggers. Can we cap concurrent agents at 16 behind an experimental flag and still hit Friday’s launch momentum?',
          stance: 'support',
          confidence: 0.72,
          inputTokens: 1190,
          outputTokens: 215,
        },
        {
          councilorId: 'economist-001',
          type: 'opening',
          content:
            'Slipping 4 days to Tuesday costs minor marketing rescheduling, whereas a Friday evening OOM crash loop on launch weekend will burn contributor support hours at 4x the cost.',
          stance: 'oppose',
          confidence: 0.77,
          inputTokens: 1240,
          outputTokens: 200,
        },
        {
          councilorId: 'sentinel-001',
          type: 'evidence',
          content:
            'Hard blocker: the minute-42 anomaly is NOT just memory pressure. Rapid WebSocket reconnects reuse an uncleaned multiplexer slot and leak live agent frames across sessions. Shipping a known cross-session bleed is unacceptable.',
          stance: 'oppose',
          confidence: 0.96,
          inputTokens: 1360,
          outputTokens: 260,
          references: ['ev-rel-2'],
        },
        {
          councilorId: 'technocrat-001',
          type: 'evidence',
          content:
            'Confirmed in heap snapshots: detached `ws` listeners accumulate 1.9GB RSS under reconnect storms. Even with a 16-agent cap, flaky Wi-Fi triggers the exact same listener leak.',
          stance: 'oppose',
          confidence: 0.89,
          inputTokens: 1380,
          outputTokens: 225,
          references: ['ev-rel-1'],
        },
        {
          councilorId: 'skeptic-001',
          type: 'opening',
          content:
            'Friday afternoon deploys with known concurrency races violate every reliability lesson we have. Nobody runs just 8 agents once they see our 50-agent demo headline.',
          stance: 'oppose',
          confidence: 0.91,
          inputTokens: 1310,
          outputTokens: 190,
        },
        {
          councilorId: 'ethicist-001',
          type: 'opening',
          content:
            'Users trust AgentMonitor with live workspace paths and prompt streams. Knowingly shipping a session-bleed defect breaches user safety and transparency.',
          stance: 'oppose',
          confidence: 0.93,
          inputTokens: 1330,
          outputTokens: 185,
        },
      ],
      debate_round_2: [
        {
          councilorId: 'skeptic-001',
          type: 'rebuttal',
          targetCouncilorId: 'pragmatist-001',
          content:
            'Franklin, a 16-agent UI cap cannot mask a transport-layer multiplexer bug—any browser tab sleep/wake cycle triggers reconnect storms even with 2 agents.',
          stance: 'oppose',
          confidence: 0.92,
          inputTokens: 1740,
          outputTokens: 210,
        },
        {
          councilorId: 'sentinel-001',
          type: 'rebuttal',
          targetCouncilorId: 'pragmatist-001',
          content:
            'I am invoking Sentinel security notice: CVE-grade session bleed (`ev-rel-2`) cannot be feature-flagged away. Until connection teardown zeroes the slot map and passes a chaos reconnect test, I will veto Friday release.',
          stance: 'oppose',
          confidence: 0.98,
          inputTokens: 1810,
          outputTokens: 235,
          references: ['ev-rel-2'],
        },
      ],
      refinement: [
        {
          councilorId: 'pragmatist-001',
          type: 'compromise',
          targetCouncilorId: 'sentinel-001',
          content:
            'Seeing that tab sleep/wake reproduces the slot bleed even at 2 agents completely changes the picture. Withdrawing Friday push—shifting from support to oppose, let’s cut `v2.0.0-rc.1` only after the fix lands and ship GA Tuesday.',
          stance: 'oppose',
          confidence: 0.88,
          inputTokens: 2040,
          outputTokens: 230,
        },
        {
          councilorId: 'technocrat-001',
          type: 'compromise',
          targetCouncilorId: 'speaker-001',
          content:
            'Patching connection-slot disposal + bounded 256-frame ring buffer takes ~6 hours, followed by a clean 4-hour 50-agent chaos soak test over the weekend.',
          stance: 'oppose',
          confidence: 0.9,
          inputTokens: 2110,
          outputTokens: 205,
        },
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'The chamber has converged against shipping Friday. Proceeding to formal roll-call to record Sentinel’s security hold and ratify Tuesday’s soak-test gate.',
          stance: 'oppose',
          confidence: 0.94,
          inputTokens: 2180,
          outputTokens: 190,
        },
      ],
      resolution: [
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'Resolution recorded: Friday v2.0 release is VETOED (0% approval; formal security & ethics vetoes by Argus and Sage). GA tag is rescheduled to Tuesday 10:00 UTC contingent on patching WS slot bleed and passing a 4-hour 50-agent chaos soak test.',
          stance: 'oppose',
          confidence: 0.97,
          inputTokens: 1540,
          outputTokens: 210,
        },
      ],
    },
    votes: [
      {
        councilorId: 'sentinel-001',
        choice: 'NO_HARD',
        reasoning: 'Security Veto: unpatched WebSocket reconnect slot reuse leaks session frames across connections.',
        conditions: ['Patch WS slot teardown and pass 1,000-cycle reconnect chaos test with zero cross-session frames'],
      },
      {
        councilorId: 'ethicist-001',
        choice: 'NO_HARD',
        reasoning: 'Ethics Veto: shipping a known session-data bleed on Friday evening violates user trust.',
        conditions: ['Publish transparent RC release notes and verify isolation before GA tag'],
      },
      {
        councilorId: 'skeptic-001',
        choice: 'NO_HARD',
        reasoning: 'Reproducible 1.9GB RSS leak + reconnect race guarantees launch-weekend incidents.',
        conditions: ['Complete 4-hour 50-agent soak test with flat heap profile (<15% RSS drift)'],
      },
      {
        councilorId: 'technocrat-001',
        choice: 'NO_CONDITIONAL',
        reasoning: 'Hold Friday GA; ready to flip to YES as soon as bounded WS ring buffer and slot fix pass soak.',
        conditions: ['Bound per-client WS send queue to 256 frames and dispose stale socket listeners'],
      },
      {
        councilorId: 'pragmatist-001',
        choice: 'NO_CONDITIONAL',
        reasoning: 'Concur on holding Friday GA once shown tab sleep/wake triggers the bug at low agent counts.',
        conditions: ['Tag v2.0.0-rc.1 Monday after fix and ship GA Tuesday morning'],
      },
      {
        councilorId: 'economist-001',
        choice: 'NO_CONDITIONAL',
        reasoning: '4-day slip is far cheaper than emergency hotfixes and reputational churn.',
        conditions: ['Keep launch demo assets warm for Tuesday announcement'],
      },
      {
        councilorId: 'speaker-001',
        choice: 'NO_CONDITIONAL',
        reasoning: 'Ratifying hold until Sentinel and Technocrat sign off on clean 4-hour soak telemetry.',
        conditions: ['Reconvene 15-minute Council verification check Monday 16:00 UTC'],
      },
    ],
    nextSteps: [
      'Hotfix WebSocket connection-slot disposal and add regression test in `gateway-connection`.',
      'Run 4-hour 50-subagent + reconnect-storm soak test; verify zero frame bleed and stable RSS.',
      'Reconvene Council Monday 16:00 UTC for Tuesday v2.0 GA sign-off.',
    ],
    roundLatencyMs: {
      opening: 1090,
      debate_round_1: 3620,
      debate_round_2: 2440,
      refinement: 2680,
      voting: 1520,
      resolution: 920,
    },
  },

  // -------------------------------------------------------------------------
  // Preset 3: Model Routing (APPROVED)
  // -------------------------------------------------------------------------
  {
    preset: {
      id: 'model-routing',
      shortLabel: 'Model Routing',
      title: 'Model Routing: Opus Coordinator + Local Qwen Workers',
      category: 'routing',
      badge: '🧠 Model Routing',
      context:
        'Adopt tiered multi-agent model routing: frontier `claude-opus-4-6` for root architecture planning, decomposition, and final review, paired with local quantized `qwen2.5-coder-32b` workers for parallel leaf edits and test generation.',
      activeCouncilorIds: [
        'speaker-001',
        'technocrat-001',
        'ethicist-001',
        'pragmatist-001',
        'skeptic-001',
        'sentinel-001',
        'economist-001',
      ],
      expectedOutcome: 'APPROVED',
    },
    evidence: [
      {
        id: 'ev-route-1',
        title: '50-Round Swarm Cost & Latency Benchmark',
        type: 'data',
        metricBadge: '-68% USD / 1.8x tok/s',
        content:
          'Tiered Opus + Local Qwen-32B completed 50-wave refactor at $1.34 vs $4.20 all-frontier, with 96.4% first-pass test pass rate.',
        submittedBy: 'economist-001',
      },
      {
        id: 'ev-route-2',
        title: 'Local Worker Data-Residency Audit',
        type: 'document',
        metricBadge: '82% local tokens',
        content:
          '82% of raw file-read and test-iteration tokens stay strictly on local loopback (`127.0.0.1:1234`), minimizing external API exposure.',
        submittedBy: 'sentinel-001',
      },
    ],
    rounds: {
      opening: [
        {
          councilorId: 'speaker-001',
          type: 'opening',
          content:
            'We are evaluating Tiered Swarm Routing: pairing an Opus-class root coordinator with local `qwen2.5-coder-32b` worker subagents for parallel implementation waves. Key criteria: code quality parity, latency, cost, and privacy.',
          stance: 'support',
          confidence: 0.85,
          inputTokens: 905,
          outputTokens: 205,
        },
      ],
      debate_round_1: [
        {
          councilorId: 'economist-001',
          type: 'evidence',
          content:
            'Across 50 parallel waves, worker leaf tasks consume 82% of total tokens. Offloading bounded file edits and Vitest generation to local Qwen-32B slashes swarm run cost by 68% ($4.20 → $1.34) with zero rate-limit throttling.',
          stance: 'support',
          confidence: 0.95,
          inputTokens: 1250,
          outputTokens: 245,
          references: ['ev-route-1'],
        },
        {
          councilorId: 'technocrat-001',
          type: 'opening',
          content:
            'Local 32B models excel when file ownership and type contracts are pre-sliced by an Opus coordinator. Local KV-cache prefix reuse also yields 1.8x faster token generation on repetitive test files.',
          stance: 'support',
          confidence: 0.89,
          inputTokens: 1310,
          outputTokens: 220,
        },
        {
          councilorId: 'skeptic-001',
          type: 'question',
          content:
            'What happens when a 32B worker hits subtle cross-module TypeScript generics or security-sensitive auth logic and loops 5 times? Retry loops could erase the savings and inject subtle bugs.',
          stance: 'neutral',
          confidence: 0.76,
          inputTokens: 1360,
          outputTokens: 215,
        },
        {
          councilorId: 'sentinel-001',
          type: 'evidence',
          content:
            'Keeping 82% of source-code context tokens on local loopback is a major data-minimization win, provided auth/crypto diffs still receive frontier security review.',
          stance: 'neutral',
          confidence: 0.81,
          inputTokens: 1390,
          outputTokens: 200,
          references: ['ev-route-2'],
        },
        {
          councilorId: 'pragmatist-001',
          type: 'opening',
          content:
            'Developers without 24GB VRAM need graceful fallback to cloud fast-tier models so routing profiles never fail out of the box.',
          stance: 'support',
          confidence: 0.84,
          inputTokens: 1320,
          outputTokens: 185,
        },
        {
          councilorId: 'ethicist-001',
          type: 'opening',
          content:
            'Local worker execution lowers cloud energy/bandwidth overhead and empowers open-source contributors without large API budgets.',
          stance: 'support',
          confidence: 0.87,
          inputTokens: 1300,
          outputTokens: 180,
        },
      ],
      debate_round_2: [
        {
          councilorId: 'technocrat-001',
          type: 'rebuttal',
          targetCouncilorId: 'skeptic-001',
          content:
            'Descartes, our router already includes a circuit-breaker: if a local Qwen worker fails `tsc` or Vitest once, the task auto-escalates to Opus with the compiler diff attached—capping retries at 1.',
          stance: 'support',
          confidence: 0.92,
          inputTokens: 1790,
          outputTokens: 235,
        },
        {
          councilorId: 'economist-001',
          type: 'rebuttal',
          targetCouncilorId: 'pragmatist-001',
          content:
            'And on machines without local Ollama/LM Studio reachable, health-probe fallback routes workers to `qwen3.5-plus` automatically in 120ms.',
          stance: 'support',
          confidence: 0.93,
          inputTokens: 1830,
          outputTokens: 195,
        },
      ],
      refinement: [
        {
          councilorId: 'sentinel-001',
          type: 'compromise',
          targetCouncilorId: 'technocrat-001',
          content:
            'With Opus retaining mandatory code-review gatekeeping on all worker diffs plus 82% local token residency, security posture is strictly improved. Shifting from neutral to full support.',
          stance: 'support',
          confidence: 0.9,
          inputTokens: 2060,
          outputTokens: 210,
          references: ['ev-route-2'],
        },
        {
          councilorId: 'skeptic-001',
          type: 'compromise',
          targetCouncilorId: 'technocrat-001',
          content:
            '1-strike compiler escalation helps, though I still prefer keeping auth/crypto files routed directly to frontier models rather than waiting for a test failure.',
          stance: 'oppose',
          confidence: 0.71,
          inputTokens: 2120,
          outputTokens: 200,
        },
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'Strong supermajority formed around Opus Coordinator + Local Qwen Workers with 1-strike escalation and cloud health-probe fallback. Calling the formal vote.',
          stance: 'support',
          confidence: 0.95,
          inputTokens: 2190,
          outputTokens: 190,
        },
      ],
      resolution: [
        {
          councilorId: 'speaker-001',
          type: 'synthesis',
          content:
            'Resolution ratified: Tiered Opus + Local Qwen Routing is APPROVED by 87.2% weighted supermajority (6 YES, 1 NO*). Skeptic’s path-based crypto/auth routing note is logged as an optional fast-follow enhancement.',
          stance: 'support',
          confidence: 0.96,
          inputTokens: 1490,
          outputTokens: 190,
        },
      ],
    },
    votes: [
      {
        councilorId: 'speaker-001',
        choice: 'YES',
        reasoning: 'Delivers frontier architectural coherence with 68% lower swarm cost and zero rate-limit bottlenecks.',
      },
      {
        councilorId: 'technocrat-001',
        choice: 'YES',
        reasoning: 'Pre-sliced file ownership + 1-strike compiler escalation achieves 96.4% pass rate at 1.8x speed.',
      },
      {
        councilorId: 'economist-001',
        choice: 'YES',
        reasoning: 'Cuts 50-wave swarm cost from $4.20 to $1.34 with immediate ROI.',
      },
      {
        councilorId: 'pragmatist-001',
        choice: 'YES',
        reasoning: '120ms automatic fallback when local inference is offline keeps developer setup effortless.',
      },
      {
        councilorId: 'sentinel-001',
        choice: 'YES',
        reasoning: '82% local loopback token residency + Opus final diff review strengthens code privacy.',
      },
      {
        councilorId: 'ethicist-001',
        choice: 'YES',
        reasoning: 'Broadens accessibility of multi-agent workflows for open-source developers.',
      },
      {
        councilorId: 'skeptic-001',
        choice: 'NO_CONDITIONAL',
        reasoning: 'Prefer explicit glob denylist so auth/crypto paths never touch quantized 32B workers.',
        conditions: ['Route `**/auth/**` and `**/csrf*` directly to frontier tier without 32B first attempt'],
      },
    ],
    nextSteps: [
      'Enable `opus-coordinator + local-qwen-worker` routing profile as recommended multi-agent preset.',
      'Track escalation rate and per-round USD savings in the Council & Dashboard telemetry widgets.',
      'Evaluate path-based frontier pinning for security-critical globs in v2.1.',
    ],
    roundLatencyMs: {
      opening: 1050,
      debate_round_1: 3410,
      debate_round_2: 2180,
      refinement: 2590,
      voting: 1480,
      resolution: 890,
    },
  },
];

/**
 * Deterministically synthesize a domain-grounded 6-round deliberation blueprint
 * for any custom user-supplied topic & context!
 */
export function buildCustomTopicBlueprint(
  topic: string,
  context: string | undefined,
  councilors: Councilor[]
): ScriptedDeliberationBlueprint {
  const cleanTopic = topic.trim() || 'Untitled Multi-Agent Proposal';
  const cleanContext =
    context?.trim() ||
    `Live multi-agent council evaluation of "${cleanTopic}" across architecture, security, cost, and operational readiness.`;
  const textBlob = `${cleanTopic} ${cleanContext}`.toLowerCase();

  const isHighRiskSecurity =
    /(force[- ]?push|bypass|disable auth|untrusted|root|sudo|drop table|raw eval|skip test|friday night)/i.test(
      textBlob
    );
  const isCostHeavy = /(gpu|token|budget|pricing|opus|cluster|100 agents|50 rounds)/i.test(textBlob);

  const activeIds = councilors.filter((c) => c.isActive).map((c) => c.id);
  const hasId = (id: string) => activeIds.includes(id);

  const speakerId = hasId('speaker-001') ? 'speaker-001' : activeIds[0] ?? 'speaker-001';
  const techId = hasId('technocrat-001') ? 'technocrat-001' : speakerId;
  const pragId = hasId('pragmatist-001') ? 'pragmatist-001' : speakerId;
  const skepId = hasId('skeptic-001') ? 'skeptic-001' : pragId;
  const sentId = hasId('sentinel-001') ? 'sentinel-001' : speakerId;
  const ethId = hasId('ethicist-001') ? 'ethicist-001' : speakerId;
  const econId = hasId('economist-001') ? 'economist-001' : pragId;

  const debateR1: ScriptedArgumentSeed[] = [];
  if (hasId('technocrat-001')) {
    debateR1.push({
      councilorId: 'technocrat-001',
      type: 'evidence',
      content: `Technical assessment for "${cleanTopic}": clean module boundaries and typed contracts make this feasible, provided we instrument latency and failure telemetry from day one.`,
      stance: isHighRiskSecurity ? 'conditional' : 'support',
      confidence: 0.85,
      inputTokens: 1120,
      outputTokens: 210,
    });
  }
  if (hasId('pragmatist-001')) {
    debateR1.push({
      councilorId: 'pragmatist-001',
      type: 'opening',
      content: `Let’s avoid big-bang scope creep on "${cleanTopic}". I recommend a thin vertical slice behind a toggle so existing workflows never regress.`,
      stance: 'conditional',
      confidence: 0.79,
      inputTokens: 1180,
      outputTokens: 195,
    });
  }
  if (hasId('skeptic-001')) {
    debateR1.push({
      councilorId: 'skeptic-001',
      type: 'opening',
      content: `What is our rollback trigger if "${cleanTopic}" degrades under concurrent subagent load? Right now edge-case recovery is underspecified.`,
      stance: 'oppose',
      confidence: 0.8,
      inputTokens: 1210,
      outputTokens: 190,
    });
  }
  if (hasId('sentinel-001')) {
    debateR1.push({
      councilorId: 'sentinel-001',
      type: isHighRiskSecurity ? 'evidence' : 'opening',
      content: isHighRiskSecurity
        ? `Security alert: "${cleanTopic}" expands execution privileges without sandbox isolation or explicit user approval gates. I cannot clear unguarded execution.`
        : `Security review for "${cleanTopic}": enforce least-privilege session scopes and audit-log every state mutation.`,
      stance: isHighRiskSecurity ? 'oppose' : 'conditional',
      confidence: isHighRiskSecurity ? 0.95 : 0.83,
      inputTokens: 1260,
      outputTokens: 215,
    });
  }
  if (hasId('economist-001')) {
    debateR1.push({
      councilorId: 'economist-001',
      type: 'opening',
      content: isCostHeavy
        ? `Token-economics check: "${cleanTopic}" needs per-round token budgets and cache-hit tracking so multi-agent fan-out stays under predictable USD ceilings.`
        : `Resource impact for "${cleanTopic}" is modest; incremental observability value outweighs implementation cost.`,
      stance: isCostHeavy ? 'conditional' : 'support',
      confidence: 0.81,
      inputTokens: 1190,
      outputTokens: 185,
    });
  }
  if (hasId('ethicist-001')) {
    debateR1.push({
      councilorId: 'ethicist-001',
      type: 'question',
      content: `We must ensure human operators retain one-click override and transparent rationale logs throughout "${cleanTopic}".`,
      stance: isHighRiskSecurity ? 'oppose' : 'neutral',
      confidence: 0.78,
      inputTokens: 1200,
      outputTokens: 180,
    });
  }

  const debateR2: ScriptedArgumentSeed[] = [];
  if (hasId('technocrat-001') && skepId !== techId) {
    debateR2.push({
      councilorId: techId,
      type: 'rebuttal',
      targetCouncilorId: skepId,
      content: `Addressing Skeptic’s rollback concern: we can gate "${cleanTopic}" with automated health assertions and instant fallback to baseline behavior on error spikes.`,
      stance: isHighRiskSecurity ? 'conditional' : 'support',
      confidence: 0.89,
      inputTokens: 1640,
      outputTokens: 215,
    });
  }
  if (hasId('sentinel-001') && pragId !== sentId) {
    debateR2.push({
      councilorId: sentId,
      type: 'rebuttal',
      targetCouncilorId: pragId,
      content: isHighRiskSecurity
        ? `A feature toggle is insufficient when privilege boundaries are bypassed—mandatory sandbox enforcement is required before re-submission.`
        : `Pairing Franklin’s incremental rollout with strict permission scoping gives us fast delivery without widening attack surface.`,
      stance: isHighRiskSecurity ? 'oppose' : 'conditional',
      confidence: isHighRiskSecurity ? 0.96 : 0.87,
      inputTokens: 1710,
      outputTokens: 205,
    });
  }

  const refinementSeeds: ScriptedArgumentSeed[] = [];
  if (hasId('skeptic-001')) {
    refinementSeeds.push({
      councilorId: skepId,
      type: 'compromise',
      targetCouncilorId: techId,
      content: isHighRiskSecurity
        ? `Maintaining opposition until privilege boundaries and rollback invariants are formally proven.`
        : `Automated health assertions + instant rollback resolve my primary objection. Shifting from oppose to conditional support.`,
      stance: isHighRiskSecurity ? 'oppose' : 'conditional',
      confidence: 0.84,
      inputTokens: 1920,
      outputTokens: 195,
    });
  }
  if (hasId('ethicist-001')) {
    refinementSeeds.push({
      councilorId: ethId,
      type: 'compromise',
      targetCouncilorId: speakerId,
      content: isHighRiskSecurity
        ? `Concur with Sentinel—human approval gates cannot be bypassed.`
        : `Explicit audit logging and operator override satisfy alignment criteria. Shifting from neutral to support.`,
      stance: isHighRiskSecurity ? 'oppose' : 'support',
      confidence: 0.87,
      inputTokens: 1960,
      outputTokens: 190,
    });
  }
  refinementSeeds.push({
    councilorId: speakerId,
    type: 'synthesis',
    content: isHighRiskSecurity
      ? `Sentinel and Ethicist have flagged critical safety boundary violations in "${cleanTopic}". Proceeding to formal roll-call vote.`
      : `Councilors have converged on a guarded, observable rollout plan for "${cleanTopic}". Proceeding to weighted roll-call vote.`,
    stance: isHighRiskSecurity ? 'oppose' : 'support',
    confidence: 0.92,
    inputTokens: 2050,
    outputTokens: 205,
  });

  const votes: ScriptedVoteSeed[] = councilors
    .filter((c) => c.isActive)
    .map((c) => {
      if (isHighRiskSecurity) {
        if (c.role === 'Sentinel' || c.role === 'Ethicist') {
          return {
            councilorId: c.id,
            choice: 'NO_HARD',
            reasoning: `Veto on "${cleanTopic}": unguarded privilege boundary requires explicit sandboxing and user confirmation.`,
            conditions: ['Enforce sandboxed execution boundary and explicit operator approval gate'],
          };
        }
        return {
          councilorId: c.id,
          choice: 'NO_CONDITIONAL',
          reasoning: `Deferring "${cleanTopic}" until security isolation guardrails are added to the specification.`,
          conditions: ['Add automated rollback circuit breaker and audit trail'],
        };
      }

      if (c.role === 'Skeptic' || c.role === 'Sentinel' || (isCostHeavy && c.role === 'Economist')) {
        return {
          councilorId: c.id,
          choice: 'YES_CONDITIONAL',
          reasoning: `Conditional approval for "${cleanTopic}" with telemetry, rollback, and scope guardrails.`,
          conditions: [
            c.role === 'Sentinel'
              ? 'Enforce least-privilege session tokens and structured audit logging'
              : c.role === 'Economist'
                ? 'Enforce per-round token ceiling and cost telemetry alerts'
                : 'Gate behind feature flag with automated regression & rollback checks',
          ],
        };
      }

      return {
        councilorId: c.id,
        choice: 'YES',
        reasoning: `Approves "${cleanTopic}" following multi-agent synthesis and staged rollout plan.`,
      };
    });

  // Ensure unused econId reference doesn't trigger lint warning
  void econId;

  return {
    preset: {
      id: `custom-${Date.now()}`,
      shortLabel: 'Custom Topic',
      title: cleanTopic,
      category: isHighRiskSecurity ? 'security' : 'architecture',
      badge: '✨ Custom Motion',
      context: cleanContext,
      activeCouncilorIds: activeIds,
      expectedOutcome: isHighRiskSecurity ? 'VETOED' : 'APPROVED_CONDITIONAL',
    },
    evidence: [
      {
        id: 'ev-custom-1',
        title: 'Proposal Scope & Telemetry Brief',
        type: 'document',
        metricBadge: `${activeIds.length} Councilors`,
        content: cleanContext,
        submittedBy: speakerId,
      },
    ],
    rounds: {
      opening: [
        {
          councilorId: speakerId,
          type: 'opening',
          content: `Convening live Council deliberation on "${cleanTopic}". Context: ${cleanContext}`,
          stance: 'neutral',
          confidence: 0.85,
          inputTokens: 860,
          outputTokens: 190,
        },
      ],
      debate_round_1: debateR1,
      debate_round_2: debateR2,
      refinement: refinementSeeds,
      resolution: [
        {
          councilorId: speakerId,
          type: 'synthesis',
          content: isHighRiskSecurity
            ? `Motion "${cleanTopic}" is VETOED on safety/security grounds; revise with sandboxed guardrails and resubmit.`
            : `Motion "${cleanTopic}" is ratified with binding telemetry, least-privilege, and rollback guardrails.`,
          stance: isHighRiskSecurity ? 'oppose' : 'support',
          confidence: 0.94,
          inputTokens: 1420,
          outputTokens: 185,
        },
      ],
    },
    votes,
    nextSteps: isHighRiskSecurity
      ? [
          'Add strict sandbox & human-approval boundaries to the proposal.',
          'Add security regression tests and reconvene Council review.',
        ]
      : [
          'Implement behind a feature toggle with per-round telemetry.',
          'Verify automated rollback assertions in Vitest before enabling by default.',
        ],
    roundLatencyMs: {
      opening: 1020,
      debate_round_1: 3150,
      debate_round_2: 2290,
      refinement: 2510,
      voting: 1410,
      resolution: 880,
    },
  };
}
