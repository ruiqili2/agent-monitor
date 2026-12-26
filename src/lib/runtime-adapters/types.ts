// ============================================================================
// Universal Multi-Runtime Adapters — Shared Types & Normalization Helpers
// ============================================================================

import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'fs';
import { join } from 'path';
import type { GatewaySessionInfo } from '@/lib/gateway-client';
import type { AgentBehavior } from '@/lib/types';
import { isActiveBehavior, summarizeExecution } from '@/lib/state-mapper';

export type RuntimeSourceId =
  | 'openclaw'
  | 'claude-code'
  | 'copilot-cli'
  | 'codex'
  | 'webhook';

export const ALL_RUNTIME_SOURCE_IDS: readonly RuntimeSourceId[] = [
  'openclaw',
  'claude-code',
  'copilot-cli',
  'codex',
  'webhook',
] as const;

export const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_ACTIVE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes
export const DEFAULT_RECENT_REPORT_MS = 30 * 1000; // 30 seconds
export const DEFAULT_MAX_FILES = 60;
export const DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024; // 4 MB

/**
 * Normalized session record compatible with GatewaySessionInfo,
 * enriched with multi-runtime metadata fields.
 */
export interface RuntimeSessionRecord extends GatewaySessionInfo {
  runtimeSource: RuntimeSourceId;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  projectName?: string | null;
  gitBranch?: string | null;
  framework?: string | null;
  workflowId?: string | null;
  workflowName?: string | null;
}

export interface LocalAdapterScanOptions {
  /** Explicit directory override (used for custom locations and isolated tests). */
  baseDir?: string;
  /** Explicit opt-in flag when scanning default user home directories. */
  optIn?: boolean;
  /** Maximum file age in milliseconds (defaults to 24h). */
  maxAgeMs?: number;
  /** Maximum number of recent JSONL files to inspect (defaults to 60). */
  maxFiles?: number;
  /** Maximum bytes read per JSONL file (defaults to 4 MB). */
  maxFileBytes?: number;
  /** Window within which an unfinished turn/tool is treated as live active work. */
  activeThresholdMs?: number;
  /** Injectable timestamp for deterministic unit tests. */
  now?: number;
}

export interface RuntimeAdapterResult {
  source: RuntimeSourceId;
  available: boolean;
  enabled: boolean;
  detectedPath: string | null;
  sessions: RuntimeSessionRecord[];
  error?: string | null;
}

export type RuntimeHealthStatus =
  | 'online'
  | 'idle'
  | 'unavailable'
  | 'disabled'
  | 'error';

export interface RuntimeSourceSummary {
  id: RuntimeSourceId;
  label: string;
  emoji: string;
  description: string;
  available: boolean;
  enabled: boolean;
  status: RuntimeHealthStatus;
  sessionCount: number;
  mainSessionCount: number;
  subagentCount: number;
  activeSessionCount: number;
  totalTokens: number;
  detectedPath: string | null;
  lastUpdatedAt: number | null;
  error?: string | null;
}

export interface RuntimesDiscoveryResponse {
  ok: boolean;
  timestamp: number;
  sources: RuntimeSourceSummary[];
  totals: {
    availableSources: number;
    enabledSources: number;
    totalSessions: number;
    mainSessions: number;
    subagentSessions: number;
    activeSessions: number;
    totalTokens: number;
  };
  sessions?: GatewaySessionInfo[];
}

export interface RecentJsonlFile {
  filePath: string;
  mtimeMs: number;
  sizeBytes: number;
}

/**
 * Safely walk a directory tree for recent `.jsonl` files within `maxAgeMs`,
 * sorted newest-first and capped to `maxFiles`.
 */
export function walkRecentJsonlFiles(
  baseDir: string,
  options: {
    maxAgeMs?: number;
    maxFiles?: number;
    maxDepth?: number;
    now?: number;
  } = {},
): RecentJsonlFile[] {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxDepth = options.maxDepth ?? 5;
  const now = options.now ?? Date.now();

  if (!baseDir || !existsSync(baseDir)) {
    return [];
  }

  const found: RecentJsonlFile[] = [];

  function visit(currentDir: string, depth: number): void {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        try {
          const st = statSync(fullPath);
          const age = now - st.mtimeMs;
          if (age <= maxAgeMs && st.size > 0) {
            found.push({
              filePath: fullPath,
              mtimeMs: st.mtimeMs,
              sizeBytes: st.size,
            });
          }
        } catch {
          // Ignore transient / locked files
        }
      }
    }
  }

  visit(baseDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

/**
 * Safely read JSONL lines from a file with head+tail bounding so large
 * transcript files never exhaust memory while preserving session start metadata
 * and the latest active events.
 */
export function readJsonlLinesBounded(
  filePath: string,
  maxBytes: number = DEFAULT_MAX_FILE_BYTES,
): string[] {
  try {
    const st = statSync(filePath);
    if (st.size <= 0) return [];

    if (st.size <= maxBytes) {
      const content = readFileSync(filePath, 'utf-8');
      return content.split(/\r?\n/).filter((line) => line.trim().length > 0);
    }

    const headBytes = Math.min(64 * 1024, Math.floor(maxBytes * 0.2));
    const tailBytes = Math.max(64 * 1024, maxBytes - headBytes);
    const fd = openSync(filePath, 'r');
    try {
      const headBuf = Buffer.alloc(headBytes);
      const headRead = readSync(fd, headBuf, 0, headBytes, 0);
      const headText = headBuf.subarray(0, headRead).toString('utf-8');
      const headLines = headText.split(/\r?\n/);
      // Drop potentially truncated last line of head chunk
      headLines.pop();

      const tailOffset = Math.max(headRead, st.size - tailBytes);
      const actualTailLen = st.size - tailOffset;
      const tailBuf = Buffer.alloc(actualTailLen);
      const tailRead = readSync(fd, tailBuf, 0, actualTailLen, tailOffset);
      const tailText = tailBuf.subarray(0, tailRead).toString('utf-8');
      const tailLines = tailText.split(/\r?\n/);
      // Drop potentially truncated first line of tail chunk
      tailLines.shift();

      return [...headLines, ...tailLines].filter((line) => line.trim().length > 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
}

/** Parse ISO or numeric timestamps safely into epoch milliseconds. */
export function parseTimestampMs(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Convert seconds to milliseconds if needed
    return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < 1e11 ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/**
 * Extract only the leaf folder name from any Windows or POSIX path so
 * usernames and full filesystem paths are never leaked in session titles.
 */
export function extractSafeProjectName(pathOrSlug: string | null | undefined): string | null {
  if (!pathOrSlug || typeof pathOrSlug !== 'string') return null;
  const cleaned = pathOrSlug.trim().replace(/[\\/]+$/, '');
  if (!cleaned) return null;

  const segments = cleaned.split(/[\\/]+/).filter(Boolean);
  const leaf = segments[segments.length - 1] ?? cleaned;

  // Decode Claude Code encoded project directory slugs like "-Users-alice-code-my-app"
  if ((leaf.startsWith('-') || /^[A-Za-z]--/.test(leaf)) && !cleaned.includes('/') && !cleaned.includes('\\')) {
    const slugParts = leaf.split('-').filter(Boolean);
    if (slugParts.length >= 2) {
      return sanitizeShortIdentifier(slugParts.slice(-2).join('-'));
    }
  }

  return sanitizeShortIdentifier(leaf);
}

/**
 * Sanitize short identifiers (branch names, slugs, tool names, labels),
 * redacting secret-like tokens, emails, and excessive length.
 */
export function sanitizeShortIdentifier(value: unknown, maxLen = 48): string | null {
  if (typeof value !== 'string') return null;
  const redacted = value
    .replace(/\b(sk-[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{10,}|Bearer\s+\S+)\b/gi, '[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!redacted) return null;
  return redacted.length > maxLen ? `${redacted.slice(0, maxLen - 1)}…` : redacted;
}

/**
 * Build a privacy-safe short operational metadata summary instead of exposing
 * raw user prompts or assistant message prose.
 */
export function buildSafeMetadataSummary(parts: {
  runtimeLabel: string;
  projectName?: string | null;
  gitBranch?: string | null;
  turnCount?: number;
  toolCallCount?: number;
  lastToolName?: string | null;
  subagentRole?: string | null;
}): string {
  const segments: string[] = [parts.runtimeLabel];
  if (parts.projectName) {
    segments.push(
      parts.gitBranch ? `${parts.projectName}@${parts.gitBranch}` : parts.projectName,
    );
  }
  if (parts.subagentRole) {
    segments.push(parts.subagentRole);
  }
  if (typeof parts.turnCount === 'number' && parts.turnCount > 0) {
    segments.push(`${parts.turnCount} turn${parts.turnCount === 1 ? '' : 's'}`);
  }
  if (typeof parts.toolCallCount === 'number' && parts.toolCallCount > 0) {
    const lastSuffix = parts.lastToolName ? ` (last: ${parts.lastToolName})` : '';
    segments.push(`${parts.toolCallCount} tool${parts.toolCallCount === 1 ? '' : 's'}${lastSuffix}`);
  } else if (parts.lastToolName) {
    segments.push(`last tool: ${parts.lastToolName}`);
  }
  return segments.join(' • ');
}

/** Infer model provider from model ID when not explicitly supplied. */
export function inferModelProvider(
  model: string | null | undefined,
  fallback: string | null = null,
): string | null {
  if (!model || model === 'unknown') return fallback;
  const lower = model.toLowerCase();
  if (lower.includes('claude')) return 'anthropic';
  if (
    lower.includes('gpt') ||
    lower.includes('codex') ||
    /^o[134](-|$)/.test(lower)
  ) {
    return 'openai';
  }
  if (lower.includes('gemini')) return 'google';
  if (lower.includes('grok')) return 'xai';
  if (lower.includes('deepseek')) return 'deepseek';
  return fallback;
}

/** Map active tool name (and optional command hint) to an AgentBehavior. */
export function mapToolToBehavior(
  toolName: string | null | undefined,
  commandHint?: string | null,
): AgentBehavior {
  if (!toolName) return 'working';
  const lower = toolName.toLowerCase();
  const cmdLower = commandHint?.toLowerCase() ?? '';

  if (
    lower === 'task' ||
    lower === 'agent' ||
    lower.includes('subagent') ||
    lower.includes('delegate') ||
    lower.includes('spawn') ||
    lower === 'write_agent' ||
    lower === 'read_agent'
  ) {
    return 'meeting';
  }

  if (
    lower === 'read' ||
    lower === 'view' ||
    lower === 'grep' ||
    lower === 'glob' ||
    lower === 'ls' ||
    lower.includes('search') ||
    lower.includes('fetch') ||
    lower.includes('read_file') ||
    lower.includes('list_dir')
  ) {
    return 'researching';
  }

  if (
    lower.includes('debug') ||
    lower.includes('test') ||
    /\b(vitest|jest|pytest|cargo test|go test|npm test)\b/.test(cmdLower)
  ) {
    return 'debugging';
  }

  if (
    lower.includes('deploy') ||
    lower.includes('publish') ||
    lower.includes('release') ||
    /\b(deploy|kubectl|helm|vercel|flyctl)\b/.test(cmdLower)
  ) {
    return 'deploying';
  }

  return 'working';
}

/** Normalize arbitrary behavior strings into valid AgentBehavior values. */
export function normalizeBehavior(
  raw: string | null | undefined,
  fallback: AgentBehavior = 'idle',
): AgentBehavior {
  if (!raw) return fallback;
  const lower = raw.trim().toLowerCase();
  const aliasMap: Record<string, AgentBehavior> = {
    coding: 'working',
    running: 'working',
    executing: 'working',
    tool: 'working',
    streaming: 'working',
    analyzing: 'thinking',
    reasoning: 'thinking',
    planning: 'thinking',
    coordinating: 'meeting',
    delegating: 'meeting',
    spawning: 'receiving_task',
    completed: 'reporting',
    done: 'reporting',
    resting: 'idle',
    paused: 'idle',
    waiting: 'idle',
    error: 'panicking',
    failed: 'panicking',
    aborted: 'dead',
    crashed: 'dead',
  };
  if (aliasMap[lower]) return aliasMap[lower];

  const valid: readonly AgentBehavior[] = [
    'working',
    'thinking',
    'researching',
    'meeting',
    'deploying',
    'debugging',
    'receiving_task',
    'reporting',
    'idle',
    'coffee',
    'snacking',
    'toilet',
    'sleeping',
    'napping',
    'panicking',
    'dead',
    'overloaded',
    'reviving',
  ];
  return (valid.includes(lower as AgentBehavior) ? lower : fallback) as AgentBehavior;
}

/** Produce a clean human-readable status line consistent with state-mapper. */
export function buildSessionStatusSummary(input: {
  behavior: AgentBehavior;
  isSubagent: boolean;
  currentToolName?: string | null;
  currentToolPhase?: string | null;
  explicitSummary?: string | null;
}): string {
  const cleanExplicit = sanitizeShortIdentifier(input.explicitSummary, 96);
  if (cleanExplicit) return cleanExplicit;

  return summarizeExecution({
    behavior: input.behavior,
    agentStatus: input.currentToolName ? 'tool' : null,
    chatStatus: input.behavior === 'reporting' ? 'final' : null,
    agentEventData: input.currentToolName
      ? {
          name: input.currentToolName,
          phase: input.currentToolPhase ?? 'running',
        }
      : null,
    isSubagent: input.isSubagent,
  });
}

/** Reconcile `isActive` consistently with derived `AgentBehavior`. */
export function isBehaviorActive(behavior: AgentBehavior): boolean {
  return isActiveBehavior(behavior);
}

/**
 * Link parent/child subagent relationships, populate `childSessionIds`,
 * and compute `rootSessionId` and `depth` across a normalized session set.
 */
export function linkSessionHierarchy<T extends RuntimeSessionRecord>(sessions: T[]): T[] {
  const byId = new Map<string, T>();
  const byKey = new Map<string, T>();

  for (const sess of sessions) {
    sess.childSessionIds = [];
    byId.set(sess.id, sess);
    byKey.set(sess.key, sess);
  }

  for (const sess of sessions) {
    const parentRef = sess.parentSessionId ?? sess.parentSessionKey ?? null;
    if (!parentRef) continue;
    const parent = byId.get(parentRef) ?? byKey.get(parentRef) ?? null;
    if (parent && parent.id !== sess.id) {
      sess.parentSessionId = parent.id;
      sess.parentSessionKey = parent.key;
      sess.isSubagent = true;
      if (!parent.childSessionIds!.includes(sess.id)) {
        parent.childSessionIds = [...(parent.childSessionIds ?? []), sess.id];
      }
    }
  }

  for (const sess of sessions) {
    let cursor: T = sess;
    let depth = 0;
    const visited = new Set<string>([sess.id]);

    while (cursor.parentSessionId && depth < 8) {
      const parent = byId.get(cursor.parentSessionId) ?? byKey.get(cursor.parentSessionId);
      if (!parent) {
        // Parent occurred outside the scan window, still preserve subagent depth >= 1
        depth += 1;
        break;
      }
      if (visited.has(parent.id)) break;
      visited.add(parent.id);
      cursor = parent;
      depth += 1;
    }

    sess.rootSessionId = cursor.id;
    sess.depth = sess.isSubagent ? Math.max(1, depth) : 0;
  }

  return sessions;
}
