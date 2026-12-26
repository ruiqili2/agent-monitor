'use client';

// ============================================================================
// FlightRecorderBar — DVR Session Replay & Time-Travel Scrubber
// Features mini concurrency sparkline, color-coded milestone markers,
// step controls (◀ / ▶), LIVE vs REPLAY -MM:SS badge, and Return to Live.
// ============================================================================

import React, { useMemo } from 'react';
import {
  formatElapsedOffset,
  formatReplayOffset,
  type MilestoneBookmark,
  type MilestoneKind,
  type SwarmKeyframe,
} from '@/lib/flight-recorder';
import { formatTokens } from '@/lib/state-mapper';

export interface FlightRecorderBarProps {
  frames: SwarmKeyframe[];
  /** `null` when watching live stream; `0..frames.length-1` when scrubbing history */
  selectedFrameIndex: number | null;
  onScrub: (frameIndex: number) => void;
  onReturnToLive: () => void;
  onStepBackward?: () => void;
  onStepForward?: () => void;
  onOpenExport?: () => void;
  /** Optional reference timestamp (ms) for deterministic offset display */
  nowTimestamp?: number;
  className?: string;
}

const MILESTONE_STYLE: Record<
  MilestoneKind,
  { color: string; shortLabel: string; priority: number }
> = {
  error_spike: { color: 'var(--accent-danger)', shortLabel: 'Error', priority: 4 },
  subagent_spawn: { color: 'var(--accent-info)', shortLabel: 'Spawn', priority: 3 },
  task_complete: { color: 'var(--accent-success)', shortLabel: 'Complete', priority: 2 },
  broadcast: { color: 'var(--accent-warning)', shortLabel: 'Broadcast', priority: 1 },
};

function pickPrimaryMilestone(milestones: MilestoneBookmark[]): MilestoneBookmark {
  let best = milestones[0];
  for (let i = 1; i < milestones.length; i++) {
    const cur = milestones[i];
    if (MILESTONE_STYLE[cur.kind].priority > MILESTONE_STYLE[best.kind].priority) {
      best = cur;
    }
  }
  return best;
}

export function FlightRecorderBar({
  frames,
  selectedFrameIndex,
  onScrub,
  onReturnToLive,
  onStepBackward,
  onStepForward,
  onOpenExport,
  nowTimestamp,
  className = '',
}: FlightRecorderBarProps) {
  const hasFrames = frames.length > 0;
  const maxIndex = Math.max(0, frames.length - 1);

  const clampedReplayIndex =
    selectedFrameIndex !== null && hasFrames
      ? Math.max(0, Math.min(maxIndex, Math.floor(selectedFrameIndex)))
      : null;

  const isLive = clampedReplayIndex === null;
  const sliderIndex = isLive ? maxIndex : clampedReplayIndex;
  const activeFrame = hasFrames ? frames[sliderIndex] : null;

  const referenceTime =
    nowTimestamp ?? (hasFrames ? frames[maxIndex].timestamp : 0);
  const replayOffsetMs =
    !isLive && activeFrame ? Math.min(0, activeFrame.timestamp - referenceTime) : 0;

  // Build SVG sparkline geometry (viewBox 0..100 x 0..28)
  const sparkline = useMemo(() => {
    if (frames.length === 0) {
      return {
        activeAreaPath: 'M 0 28 L 100 28 Z',
        activeLinePoints: '0,26 100,26',
        subagentLinePoints: '',
        peakActive: 0,
      };
    }

    const peak = Math.max(
      1,
      ...frames.map((f) => Math.max(f.activeAgentsCount, f.agents.length, 1)),
    );

    const toCoord = (idx: number, value: number) => {
      const x =
        frames.length === 1 ? 50 : Number(((idx / (frames.length - 1)) * 100).toFixed(2));
      const y = Number((26 - (Math.min(value, peak) / peak) * 22).toFixed(2));
      return { x, y };
    };

    if (frames.length === 1) {
      const c = toCoord(0, frames[0].activeAgentsCount);
      const sub = toCoord(0, frames[0].activeSubagentCount);
      return {
        activeAreaPath: `M 0 28 L 0 ${c.y} L 100 ${c.y} L 100 28 Z`,
        activeLinePoints: `0,${c.y} 100,${c.y}`,
        subagentLinePoints:
          frames[0].activeSubagentCount > 0 ? `0,${sub.y} 100,${sub.y}` : '',
        peakActive: peak,
      };
    }

    const activeCoords = frames.map((f, idx) => toCoord(idx, f.activeAgentsCount));
    const subCoords = frames.map((f, idx) => toCoord(idx, f.activeSubagentCount));
    const hasSubagents = frames.some((f) => f.activeSubagentCount > 0);

    const activeLinePoints = activeCoords.map((p) => `${p.x},${p.y}`).join(' ');
    const activeAreaPath = [
      `M ${activeCoords[0].x} 28`,
      ...activeCoords.map((p) => `L ${p.x} ${p.y}`),
      `L ${activeCoords[activeCoords.length - 1].x} 28`,
      'Z',
    ].join(' ');
    const subagentLinePoints = hasSubagents
      ? subCoords.map((p) => `${p.x},${p.y}`).join(' ')
      : '';

    return {
      activeAreaPath,
      activeLinePoints,
      subagentLinePoints,
      peakActive: peak,
    };
  }, [frames]);

  // Extract milestone pins across frames
  const milestonePins = useMemo(() => {
    if (frames.length === 0) return [];
    const startTs = frames[0].timestamp;
    return frames
      .map((frame, index) => {
        if (frame.milestones.length === 0) return null;
        const primary = pickPrimaryMilestone(frame.milestones);
        const pct =
          frames.length === 1 ? 50 : (index / (frames.length - 1)) * 100;
        const summary = frame.milestones
          .map(
            (m) =>
              `[${formatElapsedOffset(m.timestamp - startTs)}] ${MILESTONE_STYLE[m.kind].shortLabel}: ${m.label}`,
          )
          .join('\n');
        return {
          frameIndex: index,
          frameId: frame.frameId,
          pct,
          primary,
          count: frame.milestones.length,
          kinds: Array.from(new Set(frame.milestones.map((m) => m.kind))),
          tooltip: summary,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [frames]);

  const canStepBackward = hasFrames && (isLive || clampedReplayIndex > 0);
  const canStepForward = hasFrames && !isLive;

  const handleStepBack = () => {
    if (!canStepBackward) return;
    if (onStepBackward) {
      onStepBackward();
      return;
    }
    if (isLive) {
      onScrub(Math.max(0, frames.length - 2));
    } else {
      onScrub(Math.max(0, clampedReplayIndex - 1));
    }
  };

  const handleStepNext = () => {
    if (!canStepForward) return;
    if (onStepForward) {
      onStepForward();
      return;
    }
    if (clampedReplayIndex >= maxIndex) {
      onReturnToLive();
    } else {
      onScrub(clampedReplayIndex + 1);
    }
  };

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!hasFrames) return;
    onScrub(Number(e.target.value));
  };

  return (
    <div
      data-testid="flight-recorder-bar"
      className={`rounded-xl border border-[var(--border)] bg-[var(--bg-card)] px-4 py-3 shadow-sm transition-colors ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Mode Badge + Step Controls */}
        <div className="flex items-center gap-2">
          <span
            data-testid="dvr-mode-badge"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-mono font-semibold tracking-wide"
            style={{
              backgroundColor: isLive
                ? 'rgba(102, 187, 106, 0.15)'
                : 'rgba(255, 202, 40, 0.18)',
              color: isLive ? 'var(--accent-success)' : 'var(--accent-warning)',
              border: `1px solid ${isLive ? 'var(--accent-success)' : 'var(--accent-warning)'}`,
            }}
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${isLive ? 'animate-pulse-glow' : ''}`}
              style={{
                backgroundColor: isLive
                  ? 'var(--accent-success)'
                  : 'var(--accent-warning)',
              }}
            />
            {isLive ? 'LIVE' : `REPLAY ${formatReplayOffset(replayOffsetMs)}`}
          </span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleStepBack}
              disabled={!canStepBackward}
              aria-label="Step previous frame"
              title="Step backward (previous keyframe)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-mono text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ◀
            </button>
            <button
              type="button"
              onClick={handleStepNext}
              disabled={!canStepForward}
              aria-label="Step next frame"
              title="Step forward (next keyframe)"
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-mono text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              ▶
            </button>
          </div>

          <span className="hidden sm:inline-block text-xs font-mono text-[var(--text-secondary)]">
            {hasFrames
              ? `Frame ${sliderIndex + 1}/${frames.length}`
              : 'Waiting for keyframes...'}
          </span>
        </div>

        {/* Right: Telemetry Readout + Return to Live + Export */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          {activeFrame && (
            <div className="hidden md:flex items-center gap-3 text-[var(--text-secondary)] mr-1">
              <span>
                Active:{' '}
                <strong className="text-[var(--text-primary)]">
                  {activeFrame.activeAgentsCount}
                </strong>
                {activeFrame.activeSubagentCount > 0 && (
                  <span className="text-[var(--accent-info)]">
                    {' '}
                    ({activeFrame.activeSubagentCount} sub)
                  </span>
                )}
              </span>
              <span>
                Tokens:{' '}
                <strong className="text-[var(--text-primary)]">
                  {formatTokens(activeFrame.totalTokens)}
                </strong>
                {activeFrame.tokenDelta > 0 && (
                  <span className="text-[var(--accent-primary)]">
                    {' '}
                    (+{formatTokens(activeFrame.tokenDelta)})
                  </span>
                )}
              </span>
            </div>
          )}

          {!isLive && (
            <button
              type="button"
              onClick={onReturnToLive}
              className="rounded-lg px-3 py-1 text-xs font-semibold transition-all hover:opacity-90"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: '#0a0a0f',
              }}
            >
              Return to Live
            </button>
          )}

          {onOpenExport && (
            <button
              type="button"
              onClick={onOpenExport}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)]"
            >
              Export Report
            </button>
          )}
        </div>
      </div>

      {/* Center Scrubber Track with Concurrency Sparkline & Milestone Markers */}
      <div className="relative mt-2.5 h-9 select-none">
        {/* Background Sparkline */}
        <svg
          data-testid="dvr-sparkline"
          viewBox="0 0 100 28"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/70"
        >
          <path
            d={sparkline.activeAreaPath}
            fill="var(--accent-primary)"
            fillOpacity={0.18}
          />
          <polyline
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth="1.2"
            points={sparkline.activeLinePoints}
            vectorEffect="non-scaling-stroke"
          />
          {sparkline.subagentLinePoints && (
            <polyline
              fill="none"
              stroke="var(--accent-info)"
              strokeWidth="1"
              strokeDasharray="2,2"
              points={sparkline.subagentLinePoints}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>

        {/* Milestone Markers */}
        <div className="pointer-events-none absolute inset-x-2 top-1 bottom-1 z-10">
          {milestonePins.map((pin) => {
            const meta = MILESTONE_STYLE[pin.primary.kind];
            return (
              <button
                key={pin.frameId}
                type="button"
                data-testid={`milestone-marker-${pin.primary.kind}`}
                data-milestone-kinds={pin.kinds.join(',')}
                title={pin.tooltip}
                aria-label={`Jump to ${meta.shortLabel} milestone: ${pin.primary.label}`}
                onClick={() => onScrub(pin.frameIndex)}
                style={{
                  left: `${pin.pct}%`,
                  backgroundColor: meta.color,
                }}
                className="pointer-events-auto absolute top-0.5 h-2.5 w-2.5 -translate-x-1/2 rounded-full ring-1 ring-black/60 transition-transform hover:scale-125"
              />
            );
          })}
        </div>

        {/* Timeline Range Input */}
        <input
          type="range"
          aria-label="Timeline scrubber"
          min={0}
          max={maxIndex}
          step={1}
          value={sliderIndex}
          disabled={!hasFrames}
          onChange={handleSliderChange}
          className="relative z-20 h-full w-full cursor-pointer appearance-none bg-transparent accent-[var(--accent-primary)] disabled:cursor-not-allowed"
        />
      </div>

      {/* Bottom Legend / Active Frame Milestone Callout */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--accent-info)' }}
            />
            Spawn
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--accent-success)' }}
            />
            Complete
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--accent-danger)' }}
            />
            Error
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--accent-warning)' }}
            />
            Broadcast
          </span>
        </div>

        {activeFrame && activeFrame.milestones.length > 0 && (
          <div
            data-testid="active-frame-milestone"
            className="truncate max-w-md font-mono text-[var(--text-primary)]"
          >
            {activeFrame.milestones[0].label}
            {activeFrame.milestones.length > 1
              ? ` (+${activeFrame.milestones.length - 1} more)`
              : ''}
          </div>
        )}
      </div>
    </div>
  );
}

export default FlightRecorderBar;
