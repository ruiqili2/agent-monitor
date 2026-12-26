"use client";

import React, { useMemo } from 'react';
import type {
  Argument,
  Councilor,
  DeliberationPhase,
  StanceValue,
} from '@/lib/council/types';
import { PHASE_METADATA, ROLE_COLORS } from '@/lib/council/config';

export interface RoundTableStageProps {
  councilors: Councilor[];
  argumentsList: Argument[];
  activePhase: DeliberationPhase;
  topic: string;
  consensus: number;
  selectedCouncilorId?: string;
  onSelectCouncilor?: (councilorId: string) => void;
  onToggleSpecialist?: (councilorId: string) => void;
}

const STANCE_STYLE: Record<
  StanceValue,
  { label: string; color: string; bg: string }
> = {
  support: {
    label: 'SUPPORT',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.16)',
  },
  conditional: {
    label: 'CONDITIONAL',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.16)',
  },
  neutral: {
    label: 'NEUTRAL',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.16)',
  },
  oppose: {
    label: 'OPPOSE',
    color: '#EF4444',
    bg: 'rgba(239, 68, 68, 0.16)',
  },
};

const ARROW_COLORS: Record<string, { stroke: string; label: string }> = {
  rebuttal: { stroke: '#F97316', label: 'REBUTTAL' },
  compromise: { stroke: '#10B981', label: 'COMPROMISE' },
  question: { stroke: '#38BDF8', label: 'QUERY' },
  evidence: { stroke: '#A78BFA', label: 'EVIDENCE' },
  synthesis: { stroke: '#60A5FA', label: 'SYNTHESIS' },
  opening: { stroke: '#60A5FA', label: 'FRAME' },
};

interface SeatPosition {
  councilor: Councilor;
  x: number;
  y: number;
  angleRad: number;
}

export function RoundTableStage({
  councilors,
  argumentsList,
  activePhase,
  topic,
  consensus,
  selectedCouncilorId,
  onSelectCouncilor,
  onToggleSpecialist,
}: RoundTableStageProps) {
  const activeCouncilors = useMemo(
    () => councilors.filter((c) => c.isActive),
    [councilors]
  );

  // Place Speaker at 12 o'clock (-PI/2) and distribute remaining active councilors around the ellipse
  const seats: SeatPosition[] = useMemo(() => {
    const cx = 440;
    const cy = 248;
    const rx = 308;
    const ry = 178;

    const sorted = [...activeCouncilors].sort((a, b) => {
      if (a.role === 'Speaker') return -1;
      if (b.role === 'Speaker') return 1;
      return 0;
    });

    const count = Math.max(sorted.length, 1);
    return sorted.map((councilor, idx) => {
      const angleRad = -Math.PI / 2 + (idx * 2 * Math.PI) / count;
      return {
        councilor,
        x: Number((cx + rx * Math.cos(angleRad)).toFixed(1)),
        y: Number((cy + ry * Math.sin(angleRad)).toFixed(1)),
        angleRad,
      };
    });
  }, [activeCouncilors]);

  const seatMap = useMemo(
    () => new Map(seats.map((s) => [s.councilor.id, s])),
    [seats]
  );

  // Determine featured speaking councilor and latest callout argument
  const speakingCouncilor = useMemo(() => {
    if (selectedCouncilorId) {
      const match = activeCouncilors.find((c) => c.id === selectedCouncilorId);
      if (match) return match;
    }
    return (
      activeCouncilors.find((c) => c.isSpeaking) ??
      activeCouncilors[0]
    );
  }, [activeCouncilors, selectedCouncilorId]);

  const featuredArgument = useMemo(() => {
    if (!speakingCouncilor) return undefined;
    const phaseMatch = [...argumentsList]
      .reverse()
      .find(
        (a) =>
          a.councilorId === speakingCouncilor.id && a.phase === activePhase
      );
    if (phaseMatch) return phaseMatch;
    return (
      [...argumentsList]
        .reverse()
        .find((a) => a.councilorId === speakingCouncilor.id) ??
      argumentsList[argumentsList.length - 1]
    );
  }, [argumentsList, speakingCouncilor, activePhase]);

  // Cross-councilor rebuttal & interaction arrows
  const interactionArrows = useMemo(() => {
    const targeted = argumentsList.filter(
      (a) =>
        Boolean(a.targetCouncilorId) &&
        seatMap.has(a.councilorId) &&
        seatMap.has(a.targetCouncilorId!)
    );
    // Keep latest interaction per (source -> target) pair to keep SVG crisp
    const pairMap = new Map<string, Argument>();
    for (const arg of targeted) {
      pairMap.set(`${arg.councilorId}->${arg.targetCouncilorId}`, arg);
    }
    return Array.from(pairMap.values()).slice(-6);
  }, [argumentsList, seatMap]);

  const phaseMeta = PHASE_METADATA[activePhase] ?? PHASE_METADATA.opening;
  const specialists = useMemo(
    () => councilors.filter((c) => c.isSpecialist),
    [councilors]
  );

  const targetCouncilor = featuredArgument?.targetCouncilorId
    ? councilors.find((c) => c.id === featuredArgument.targetCouncilorId)
    : undefined;

  return (
    <div
      data-testid="round-table-stage"
      className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden"
    >
      {/* Stage Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]">
        <div className="flex items-center gap-2.5">
          <span className="text-lg" aria-hidden="true">
            🏛️
          </span>
          <div>
            <h3 className="font-pixel text-xs sm:text-sm text-[var(--text-primary)]">
              DELIBERATION STAGE
            </h3>
            <p className="text-[11px] font-mono text-[var(--text-secondary)]">
              {phaseMeta.label} · {activeCouncilors.length} Seated Councilors
            </p>
          </div>
        </div>

        {/* Specialist Bench Toggles */}
        {specialists.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            aria-label="Specialist Councilors"
          >
            <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-secondary)] mr-1">
              Specialists:
            </span>
            {specialists.map((spec) => {
              const roleColor = spec.color ?? ROLE_COLORS[spec.role];
              return (
                <button
                  key={spec.id}
                  type="button"
                  data-testid={`toggle-specialist-${spec.role.toLowerCase()}`}
                  onClick={() => onToggleSpecialist?.(spec.id)}
                  disabled={!onToggleSpecialist}
                  title={`${spec.isActive ? 'Unseat' : 'Seat'} ${spec.name} (${spec.role})`}
                  className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-all ${
                    spec.isActive
                      ? 'text-white shadow-sm'
                      : 'opacity-50 hover:opacity-85 text-[var(--text-secondary)]'
                  } ${onToggleSpecialist ? 'cursor-pointer' : 'cursor-default'}`}
                  style={{
                    borderColor: spec.isActive ? roleColor : 'var(--border)',
                    backgroundColor: spec.isActive
                      ? `${roleColor}26`
                      : 'var(--bg-primary)',
                  }}
                >
                  {spec.emoji} {spec.role}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Visual SVG Round-Table Arena */}
      <div className="relative px-2 pt-2 pb-1 bg-gradient-to-b from-black/25 to-transparent">
        <svg
          viewBox="0 0 880 496"
          className="w-full h-auto max-h-[460px] select-none"
          role="img"
          aria-label={`AI Council Round Table Stage for ${topic}`}
        >
          <defs>
            <radialGradient id="holotable-glow" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="60%" stopColor="#1E293B" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#0F172A" stopOpacity="0.96" />
            </radialGradient>

            <radialGradient id="arena-floor" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#4FC3F7" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>

            {Object.entries(ARROW_COLORS).map(([kind, meta]) => (
              <marker
                key={kind}
                id={`arrow-${kind}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill={meta.stroke} />
              </marker>
            ))}
          </defs>

          {/* Chamber Floor Orbit Rings */}
          <ellipse
            cx="440"
            cy="248"
            rx="380"
            ry="220"
            fill="url(#arena-floor)"
            stroke="rgba(255,255,255,0.05)"
            strokeWidth="1"
          />
          <ellipse
            cx="440"
            cy="248"
            rx="308"
            ry="178"
            fill="none"
            stroke="rgba(79,195,247,0.16)"
            strokeDasharray="5 7"
            strokeWidth="1.2"
          />

          {/* Speaking Councilor Beam to Center Table */}
          {speakingCouncilor && seatMap.has(speakingCouncilor.id) && (
            <line
              x1={seatMap.get(speakingCouncilor.id)!.x}
              y1={seatMap.get(speakingCouncilor.id)!.y}
              x2="440"
              y2="248"
              stroke={
                speakingCouncilor.color ?? ROLE_COLORS[speakingCouncilor.role]
              }
              strokeWidth="2.5"
              strokeOpacity="0.35"
              strokeDasharray="4 4"
            />
          )}

          {/* Central Round Table */}
          <g data-testid="central-holotable">
            <ellipse
              cx="440"
              cy="254"
              rx="172"
              ry="104"
              fill="rgba(0,0,0,0.45)"
            />
            <ellipse
              cx="440"
              cy="248"
              rx="168"
              ry="100"
              fill="url(#holotable-glow)"
              stroke="rgba(79,195,247,0.45)"
              strokeWidth="2"
            />
            <ellipse
              cx="440"
              cy="248"
              rx="142"
              ry="82"
              fill="none"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth="1"
            />

            {/* Table Topic & Consensus Readout */}
            <text
              x="440"
              y="218"
              textAnchor="middle"
              fill="#94A3B8"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
              letterSpacing="1.4"
            >
              {phaseMeta.shortLabel.toUpperCase()}
            </text>
            <text
              x="440"
              y="241"
              textAnchor="middle"
              fill="#F8FAFC"
              fontSize="12"
              fontWeight="600"
              fontFamily="Inter, sans-serif"
            >
              {topic.length > 38 ? `${topic.slice(0, 36)}…` : topic}
            </text>
            <text
              x="440"
              y="265"
              textAnchor="middle"
              fill="#4FC3F7"
              fontSize="13"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {consensus.toFixed(1)}% AGREEMENT
            </text>
            <text
              x="440"
              y="285"
              textAnchor="middle"
              fill="#94A3B8"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {interactionArrows.length} cross-examinations
            </text>
          </g>

          {/* Cross-Councilor Rebuttal / Compromise / Question Arrows */}
          <g data-testid="rebuttal-arrows-layer">
            {interactionArrows.map((arg) => {
              const fromSeat = seatMap.get(arg.councilorId);
              const toSeat = arg.targetCouncilorId
                ? seatMap.get(arg.targetCouncilorId)
                : undefined;
              if (!fromSeat || !toSeat) return null;

              const dx = toSeat.x - fromSeat.x;
              const dy = toSeat.y - fromSeat.y;
              const dist = Math.hypot(dx, dy) || 1;
              const padStart = 46;
              const padEnd = 52;

              const sx = fromSeat.x + (dx / dist) * padStart;
              const sy = fromSeat.y + (dy / dist) * padStart;
              const ex = toSeat.x - (dx / dist) * padEnd;
              const ey = toSeat.y - (dy / dist) * padEnd;

              // Pull curve slightly toward center table for clean arc separation
              const midX = (sx + ex) / 2;
              const midY = (sy + ey) / 2;
              const ctrlX = midX * 0.72 + 440 * 0.28;
              const ctrlY = midY * 0.72 + 248 * 0.28;

              const arrowMeta =
                ARROW_COLORS[arg.type] ?? ARROW_COLORS.rebuttal!;
              const isCurrentPhase = arg.phase === activePhase;

              const labelX = 0.25 * sx + 0.5 * ctrlX + 0.25 * ex;
              const labelY = 0.25 * sy + 0.5 * ctrlY + 0.25 * ey;

              return (
                <g
                  key={arg.id}
                  data-testid={`rebuttal-arrow-${arg.councilorId}-to-${arg.targetCouncilorId}`}
                >
                  <path
                    d={`M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${ctrlX.toFixed(
                      1
                    )} ${ctrlY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`}
                    fill="none"
                    stroke={arrowMeta.stroke}
                    strokeWidth={isCurrentPhase ? 2.6 : 1.7}
                    strokeOpacity={isCurrentPhase ? 0.92 : 0.5}
                    strokeDasharray={isCurrentPhase ? undefined : '5 4'}
                    markerEnd={`url(#arrow-${arg.type})`}
                  />
                  {isCurrentPhase && (
                    <g transform={`translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})`}>
                      <rect
                        x="-32"
                        y="-9"
                        width="64"
                        height="17"
                        rx="8"
                        fill="#0F172A"
                        stroke={arrowMeta.stroke}
                        strokeWidth="1"
                      />
                      <text
                        x="0"
                        y="3"
                        textAnchor="middle"
                        fill={arrowMeta.stroke}
                        fontSize="8.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {arrowMeta.label}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Seated Councilors */}
          {seats.map(({ councilor, x, y }) => {
            const isSpeaking = speakingCouncilor?.id === councilor.id;
            const roleColor = councilor.color ?? ROLE_COLORS[councilor.role];
            const stanceMeta = STANCE_STYLE[councilor.stance];
            const confidencePct = Math.round(
              Math.max(0, Math.min(1, councilor.confidence)) * 100
            );
            const confBarWidth = Math.round((confidencePct / 100) * 92);

            return (
              <g
                key={councilor.id}
                data-testid={`councilor-seat-${councilor.role.toLowerCase()}`}
                transform={`translate(${x}, ${y})`}
                onClick={() => onSelectCouncilor?.(councilor.id)}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`${councilor.name} (${councilor.role}) — ${councilor.stance}, ${confidencePct}% confidence`}
              >
                {/* Animated Speaking Aura */}
                {isSpeaking && (
                  <g data-testid="speaking-aura">
                    <circle
                      r="44"
                      fill="none"
                      stroke={roleColor}
                      strokeWidth="2"
                      strokeOpacity="0.55"
                    >
                      <animate
                        attributeName="r"
                        values="34;48;34"
                        dur="2.2s"
                        repeatCount="indefinite"
                      />
                      <animate
                        attributeName="stroke-opacity"
                        values="0.7;0.12;0.7"
                        dur="2.2s"
                        repeatCount="indefinite"
                      />
                    </circle>
                    <circle
                      r="36"
                      fill={roleColor}
                      fillOpacity="0.16"
                    />
                  </g>
                )}

                {/* Seat Card */}
                <rect
                  x="-62"
                  y="-36"
                  width="124"
                  height="78"
                  rx="12"
                  fill="#0F172A"
                  fillOpacity="0.94"
                  stroke={isSpeaking ? roleColor : stanceMeta.color}
                  strokeWidth={isSpeaking ? 2.4 : 1.4}
                />

                {/* Emoji + Name + Role */}
                <text x="-46" y="-12" fontSize="18">
                  {councilor.emoji}
                </text>
                <text
                  x="-22"
                  y="-17"
                  fill="#F8FAFC"
                  fontSize="11.5"
                  fontWeight="700"
                  fontFamily="Inter, sans-serif"
                >
                  {councilor.name}
                </text>
                <text
                  x="-22"
                  y="-4"
                  fill={roleColor}
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {councilor.role}
                </text>

                {/* Weight / Veto Badge */}
                <text
                  x="54"
                  y="-19"
                  textAnchor="end"
                  fill="#94A3B8"
                  fontSize="8.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {(councilor.votingWeight ?? 1).toFixed(1)}x
                </text>
                {councilor.hasVetoPower && (
                  <text
                    x="54"
                    y="-7"
                    textAnchor="end"
                    fill="#F87171"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    VETO
                  </text>
                )}

                {/* Stance Pill */}
                <rect
                  x="-52"
                  y="5"
                  width="64"
                  height="14"
                  rx="4"
                  fill={stanceMeta.bg}
                />
                <text
                  x="-20"
                  y="15"
                  textAnchor="middle"
                  fill={stanceMeta.color}
                  fontSize="8"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {stanceMeta.label}
                </text>

                {/* Confidence % Readout */}
                <text
                  x="52"
                  y="15"
                  textAnchor="end"
                  fill="#CBD5E1"
                  fontSize="8.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {confidencePct}%
                </text>

                {/* Confidence Meter Bar */}
                <rect
                  x="-52"
                  y="25"
                  width="104"
                  height="6"
                  rx="3"
                  fill="rgba(255,255,255,0.1)"
                />
                <rect
                  x="-52"
                  y="25"
                  width={Math.round((confBarWidth / 92) * 104)}
                  height="6"
                  rx="3"
                  fill={roleColor}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Live Argument Callout Dock */}
      {speakingCouncilor && (
        <div
          data-testid="live-argument-callout"
          className="mx-4 mb-4 p-3.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                {speakingCouncilor.emoji} {speakingCouncilor.name}
              </span>
              <span
                className="text-[11px] font-mono px-2 py-0.5 rounded"
                style={{
                  backgroundColor: `${
                    speakingCouncilor.color ?? ROLE_COLORS[speakingCouncilor.role]
                  }24`,
                  color:
                    speakingCouncilor.color ??
                    ROLE_COLORS[speakingCouncilor.role],
                }}
              >
                {speakingCouncilor.role}
              </span>
              <span className="text-[11px] font-mono text-[var(--text-secondary)]">
                [{speakingCouncilor.model}]
              </span>
              {targetCouncilor && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-orange-500/15 text-orange-300 border border-orange-500/30">
                  ↳ Addressing {targetCouncilor.emoji} {targetCouncilor.name} (
                  {targetCouncilor.role})
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[11px] font-mono text-[var(--text-secondary)]">
              <span>
                Confidence:{' '}
                <strong className="text-[var(--text-primary)]">
                  {Math.round(speakingCouncilor.confidence * 100)}%
                </strong>
              </span>
              {featuredArgument?.tokens && (
                <span>
                  {featuredArgument.tokens.input +
                    featuredArgument.tokens.output}{' '}
                  tok · ${featuredArgument.tokens.costUsd.toFixed(4)}
                </span>
              )}
            </div>
          </div>

          <p className="text-sm leading-relaxed text-[var(--text-primary)]">
            {featuredArgument
              ? `“${featuredArgument.content}”`
              : `${speakingCouncilor.name} is reviewing evidence on "${topic}" and preparing floor remarks.`}
          </p>
        </div>
      )}
    </div>
  );
}

export default RoundTableStage;
