// ============================================================================
// Claude Code Runtime Adapter
// Safely parses Claude Code `.jsonl` session transcripts from an explicit or
// opt-in `~/.claude/projects` scan capped to recent active files (<= 24h),
// stripping raw prompt prose into short operational metadata summaries.
// ============================================================================

import { existsSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, join } from 'path';
import type { AgentBehavior } from '@/lib/types';
import {
  buildSafeMetadataSummary,
  buildSessionStatusSummary,
  DEFAULT_ACTIVE_THRESHOLD_MS,
  DEFAULT_MAX_AGE_MS,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  DEFAULT_RECENT_REPORT_MS,
  extractSafeProjectName,
  inferModelProvider,
  isBehaviorActive,
  linkSessionHierarchy,
  mapToolToBehavior,
  parseTimestampMs,
  readJsonlLinesBounded,
  sanitizeShortIdentifier,
  walkRecentJsonlFiles,
  type LocalAdapterScanOptions,
  type RuntimeAdapterResult,
  type RuntimeSessionRecord,
} from './types';

interface ClaudeUsageEntry {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

interface PendingToolCall {
  id: string;
  name: string;
  commandHint?: string | null;
}

interface ClaudeAccumulator {
  id: string;
  rawId: string;
  isSubagent: boolean;
  parentRawId: string | null;
  subagentRole: string | null;
  slug: string | null;
  projectName: string | null;
  gitBranch: string | null;
  model: string;
  turnCount: number;
  toolCallCount: number;
  lastToolName: string | null;
  pendingTools: Map<string, PendingToolCall>;
  usageByMessageKey: Map<string, ClaudeUsageEntry>;
  latestContextTokens: number;
  lastStopReason: string | null;
  lastRole: 'user' | 'assistant' | 'system' | null;
  hasThinkingBlock: boolean;
  hadError: boolean;
  aborted: boolean;
  firstTimestamp: number;
  lastTimestamp: number;
}

export function resolveDefaultClaudeProjectsDir(): string {
  const envDir = process.env.CLAUDE_CODE_PROJECTS_DIR?.trim();
  if (envDir) return envDir;
  return join(homedir(), '.claude', 'projects');
}

function inferPathMetadata(filePath: string): {
  fileStem: string;
  isSubagentFile: boolean;
  parentSessionFromPath: string | null;
  projectFolderSlug: string | null;
} {
  const fileName = basename(filePath, '.jsonl');
  const parentDir = dirname(filePath);
  const parentDirName = basename(parentDir);

  if (parentDirName === 'subagents') {
    const sessionDir = dirname(parentDir);
    const parentSessionId = basename(sessionDir);
    const projectDir = basename(dirname(sessionDir));
    return {
      fileStem: fileName,
      isSubagentFile: true,
      parentSessionFromPath: parentSessionId || null,
      projectFolderSlug: projectDir || null,
    };
  }

  return {
    fileStem: fileName,
    isSubagentFile: fileName.startsWith('agent-'),
    parentSessionFromPath: null,
    projectFolderSlug: parentDirName || null,
  };
}

function getOrCreateAccumulator(
  map: Map<string, ClaudeAccumulator>,
  params: {
    id: string;
    rawId: string;
    isSubagent: boolean;
    parentRawId: string | null;
    projectFolderSlug: string | null;
    fallbackTimestamp: number;
  },
): ClaudeAccumulator {
  const existing = map.get(params.id);
  if (existing) {
    if (params.parentRawId && !existing.parentRawId) {
      existing.parentRawId = params.parentRawId;
    }
    if (params.isSubagent) {
      existing.isSubagent = true;
    }
    return existing;
  }

  const created: ClaudeAccumulator = {
    id: params.id,
    rawId: params.rawId,
    isSubagent: params.isSubagent,
    parentRawId: params.parentRawId,
    subagentRole: null,
    slug: null,
    projectName: extractSafeProjectName(params.projectFolderSlug),
    gitBranch: null,
    model: 'unknown',
    turnCount: 0,
    toolCallCount: 0,
    lastToolName: null,
    pendingTools: new Map(),
    usageByMessageKey: new Map(),
    latestContextTokens: 0,
    lastStopReason: null,
    lastRole: null,
    hasThinkingBlock: false,
    hadError: false,
    aborted: false,
    firstTimestamp: params.fallbackTimestamp,
    lastTimestamp: params.fallbackTimestamp,
  };
  map.set(params.id, created);
  return created;
}

/**
 * Parse a single Claude Code `.jsonl` transcript into one or more normalized
 * `RuntimeSessionRecord` entries (main session + any inline `isSidechain` subagents).
 */
export function parseClaudeCodeJsonlLines(
  lines: string[],
  options: {
    filePath: string;
    mtimeMs?: number;
    now?: number;
    activeThresholdMs?: number;
  },
): RuntimeSessionRecord[] {
  const now = options.now ?? Date.now();
  const fallbackTs = options.mtimeMs ?? now;
  const activeThresholdMs = options.activeThresholdMs ?? DEFAULT_ACTIVE_THRESHOLD_MS;
  const pathMeta = inferPathMetadata(options.filePath);

  const accumulators = new Map<string, ClaudeAccumulator>();
  let lineIndex = 0;

  for (const line of lines) {
    lineIndex += 1;
    let record: Record<string, any>;
    try {
      record = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (!record || typeof record !== 'object') continue;

    const recordTs = parseTimestampMs(record.timestamp ?? record.createdAt, fallbackTs);
    const rawSessionId =
      sanitizeShortIdentifier(record.sessionId, 64) ??
      pathMeta.parentSessionFromPath ??
      pathMeta.fileStem;
    const rawAgentId = sanitizeShortIdentifier(
      record.agentId ?? record.subagentId ?? record.sidechainId,
      64,
    );
    const isSidechain =
      record.isSidechain === true ||
      pathMeta.isSubagentFile ||
      Boolean(record.parentSessionId);

    let sessionKeyId: string;
    let rawId: string;
    let parentRawId: string | null = null;

    if (isSidechain) {
      const subId =
        rawAgentId ??
        (pathMeta.isSubagentFile ? pathMeta.fileStem : null) ??
        sanitizeShortIdentifier(record.parentUuid, 32) ??
        'sidechain';
      parentRawId =
        sanitizeShortIdentifier(record.parentSessionId, 64) ??
        pathMeta.parentSessionFromPath ??
        (rawSessionId !== subId ? rawSessionId : null);
      sessionKeyId = parentRawId
        ? `claude:${parentRawId}:subagent:${subId}`
        : `claude:subagent:${subId}`;
      rawId = subId;
    } else {
      sessionKeyId = `claude:${rawSessionId}`;
      rawId = rawSessionId;
    }

    const acc = getOrCreateAccumulator(accumulators, {
      id: sessionKeyId,
      rawId,
      isSubagent: isSidechain,
      parentRawId,
      projectFolderSlug: pathMeta.projectFolderSlug,
      fallbackTimestamp: recordTs,
    });

    acc.firstTimestamp = Math.min(acc.firstTimestamp, recordTs);
    acc.lastTimestamp = Math.max(acc.lastTimestamp, recordTs);

    if (typeof record.cwd === 'string') {
      const proj = extractSafeProjectName(record.cwd);
      if (proj) acc.projectName = proj;
    }
    if (typeof record.gitBranch === 'string') {
      const branch = sanitizeShortIdentifier(record.gitBranch, 40);
      if (branch && branch !== 'HEAD') acc.gitBranch = branch;
    }
    if (typeof record.slug === 'string') {
      acc.slug = sanitizeShortIdentifier(record.slug, 40);
    }
    if (typeof record.agentType === 'string' || typeof record.subagentType === 'string') {
      acc.subagentRole = sanitizeShortIdentifier(record.agentType ?? record.subagentType, 32);
    }

    if (record.type === 'system' && record.subtype === 'turn_aborted') {
      acc.aborted = true;
    }

    const msg =
      record.message && typeof record.message === 'object'
        ? (record.message as Record<string, any>)
        : null;

    const modelCandidate = sanitizeShortIdentifier(msg?.model ?? record.model, 64);
    if (modelCandidate && modelCandidate !== '<synthetic>') {
      acc.model = modelCandidate;
    }

    // Usage extraction (deduplicated per message.id when present so streaming chunks don't double count)
    const usage = (msg?.usage ?? record.usage) as Record<string, any> | undefined;
    if (usage && typeof usage === 'object') {
      const input = Number(usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
      const output = Number(usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
      const cacheRead =
        Number(usage.cache_read_input_tokens ?? usage.cacheReadTokens ?? 0) || 0;
      const cacheWrite =
        Number(usage.cache_creation_input_tokens ?? usage.cacheWriteTokens ?? 0) || 0;

      const msgKey =
        typeof msg?.id === 'string' && msg.id.length > 0
          ? msg.id
          : `line-${lineIndex}`;
      const prev = acc.usageByMessageKey.get(msgKey);
      acc.usageByMessageKey.set(msgKey, {
        input: Math.max(prev?.input ?? 0, input),
        output: Math.max(prev?.output ?? 0, output),
        cacheRead: Math.max(prev?.cacheRead ?? 0, cacheRead),
        cacheWrite: Math.max(prev?.cacheWrite ?? 0, cacheWrite),
      });

      const turnContext = input + cacheRead + cacheWrite + output;
      if (turnContext > 0) {
        acc.latestContextTokens = turnContext;
      }
    }

    const role = (msg?.role ?? record.type) as string | undefined;
    const contentBlocks = Array.isArray(msg?.content) ? msg.content : [];

    if (role === 'user') {
      let hasToolResultOnly = contentBlocks.length > 0;
      for (const block of contentBlocks) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool_result') {
          const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id : null;
          if (toolUseId) {
            acc.pendingTools.delete(toolUseId);
          } else {
            acc.pendingTools.clear();
          }
          if (block.is_error === true) {
            acc.hadError = true;
          }
        } else {
          hasToolResultOnly = false;
        }
      }
      if (!hasToolResultOnly) {
        acc.turnCount += 1;
        acc.lastRole = 'user';
        acc.hadError = false;
        acc.aborted = false;
      }
    } else if (role === 'assistant') {
      acc.lastRole = 'assistant';
      acc.hadError = false;
      acc.hasThinkingBlock = false;
      if (typeof msg?.stop_reason === 'string') {
        acc.lastStopReason = msg.stop_reason;
      }

      for (const block of contentBlocks) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'thinking') {
          acc.hasThinkingBlock = true;
        } else if (block.type === 'tool_use') {
          const toolName = sanitizeShortIdentifier(block.name, 48) ?? 'Tool';
          const toolId =
            sanitizeShortIdentifier(block.id, 64) ?? `tool-${lineIndex}-${acc.toolCallCount}`;
          const cmdHint =
            block.input && typeof block.input === 'object' && typeof block.input.command === 'string'
              ? block.input.command.slice(0, 80)
              : null;
          acc.toolCallCount += 1;
          acc.lastToolName = toolName;
          acc.pendingTools.set(toolId, {
            id: toolId,
            name: toolName,
            commandHint: cmdHint,
          });
        }
      }

      if (msg?.stop_reason === 'end_turn') {
        acc.pendingTools.clear();
      }
    }
  }

  const results: RuntimeSessionRecord[] = [];

  for (const acc of accumulators.values()) {
    let rawInput = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    for (const u of acc.usageByMessageKey.values()) {
      rawInput += u.input;
      outputTokens += u.output;
      cacheReadTokens += u.cacheRead;
      cacheWriteTokens += u.cacheWrite;
    }

    const inputTokens = rawInput + cacheReadTokens + cacheWriteTokens;
    const totalTokens = inputTokens + outputTokens;
    const usageKnown = acc.usageByMessageKey.size > 0;
    const isRecentlyUpdated = now - acc.lastTimestamp <= activeThresholdMs;

    const pendingList = Array.from(acc.pendingTools.values());
    const activeTool =
      isRecentlyUpdated && pendingList.length > 0
        ? pendingList[pendingList.length - 1]
        : null;

    let behavior: AgentBehavior = 'idle';
    let currentToolName: string | null = null;
    let currentToolPhase: string | null = null;

    if (acc.aborted) {
      behavior = 'dead';
    } else if (activeTool) {
      currentToolName = activeTool.name;
      currentToolPhase = 'running';
      behavior = mapToolToBehavior(activeTool.name, activeTool.commandHint);
    } else if (acc.hadError && isRecentlyUpdated) {
      behavior = 'panicking';
    } else if (isRecentlyUpdated && (acc.lastRole === 'user' || (acc.hasThinkingBlock && acc.lastStopReason !== 'end_turn'))) {
      behavior = 'thinking';
    } else if (acc.lastStopReason === 'end_turn' && now - acc.lastTimestamp <= DEFAULT_RECENT_REPORT_MS) {
      behavior = 'reporting';
    } else {
      behavior = 'idle';
    }

    const shortId = acc.rawId.replace(/^agent-/, '').slice(0, 8);
    const displayLabel = acc.isSubagent
      ? `Claude Sub-${shortId}`
      : acc.projectName
        ? `Claude (${acc.projectName})`
        : acc.slug
          ? `Claude (${acc.slug})`
          : `Claude ${shortId}`;

    const metadataPreview = buildSafeMetadataSummary({
      runtimeLabel: 'Claude Code',
      projectName: acc.projectName,
      gitBranch: acc.gitBranch,
      turnCount: acc.turnCount,
      toolCallCount: acc.toolCallCount,
      lastToolName: acc.lastToolName,
      subagentRole: acc.isSubagent ? (acc.subagentRole ?? 'sidechain') : null,
    });

    const parentSessionId = acc.parentRawId ? `claude:${acc.parentRawId}` : null;

    results.push({
      id: acc.id,
      key: acc.id,
      name: displayLabel,
      emoji: acc.isSubagent ? '🧩' : '🟠',
      modelProvider: inferModelProvider(acc.model, 'anthropic'),
      model: acc.model,
      inputTokens,
      outputTokens,
      totalTokens,
      usageKnown,
      contextTokens: acc.latestContextTokens || totalTokens,
      cacheReadTokens,
      cacheWriteTokens,
      channel: 'claude-code',
      kind: 'direct',
      label: acc.slug ?? acc.projectName,
      displayName: displayLabel,
      derivedTitle: acc.projectName
        ? `${acc.projectName}${acc.gitBranch ? ` [${acc.gitBranch}]` : ''}`
        : displayLabel,
      lastMessagePreview: metadataPreview,
      behavior,
      chatStatus: behavior === 'reporting' ? 'final' : isBehaviorActive(behavior) ? 'delta' : null,
      agentStatus: currentToolName ? 'tool' : isBehaviorActive(behavior) ? 'assistant' : null,
      agentEventData: currentToolName ? { name: currentToolName, phase: currentToolPhase } : null,
      currentToolName,
      currentToolPhase,
      statusSummary: buildSessionStatusSummary({
        behavior,
        isSubagent: acc.isSubagent,
        currentToolName,
        currentToolPhase,
      }),
      parentSessionId,
      parentSessionKey: parentSessionId,
      rootSessionId: parentSessionId ?? acc.id,
      childSessionIds: [],
      depth: acc.isSubagent ? 1 : 0,
      sendPolicy: 'deny',
      isActive: isBehaviorActive(behavior),
      isSubagent: acc.isSubagent,
      lastActivity: acc.lastTimestamp,
      updatedAt: acc.firstTimestamp,
      aborted: acc.aborted,
      runtimeSource: 'claude-code',
      projectName: acc.projectName,
      gitBranch: acc.gitBranch,
      framework: 'claude-code',
    });
  }

  return results;
}

/**
 * Scan Claude Code `.jsonl` session transcripts.
 * Requires either an explicit `options.baseDir` OR `options.optIn === true`
 * (or `AGENT_MONITOR_CLAUDE_OPT_IN=1`) before reading `~/.claude/projects`.
 */
export function discoverClaudeCodeSessions(
  options: LocalAdapterScanOptions = {},
): RuntimeAdapterResult {
  const baseDir = options.baseDir ?? resolveDefaultClaudeProjectsDir();
  const explicitOptIn =
    Boolean(options.baseDir) ||
    options.optIn === true ||
    process.env.AGENT_MONITOR_CLAUDE_OPT_IN === '1';

  const available = Boolean(baseDir && existsSync(baseDir));
  if (!explicitOptIn) {
    return {
      source: 'claude-code',
      available,
      enabled: false,
      detectedPath: available ? baseDir : null,
      sessions: [],
    };
  }

  if (!available) {
    return {
      source: 'claude-code',
      available: false,
      enabled: true,
      detectedPath: null,
      sessions: [],
    };
  }

  try {
    const now = options.now ?? Date.now();
    const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
    const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;

    const files = walkRecentJsonlFiles(baseDir, {
      maxAgeMs,
      maxFiles,
      maxDepth: 5,
      now,
    });

    const sessionMap = new Map<string, RuntimeSessionRecord>();
    for (const file of files) {
      const lines = readJsonlLinesBounded(file.filePath, maxFileBytes);
      if (lines.length === 0) continue;

      const parsed = parseClaudeCodeJsonlLines(lines, {
        filePath: file.filePath,
        mtimeMs: file.mtimeMs,
        now,
        activeThresholdMs: options.activeThresholdMs,
      });

      for (const sess of parsed) {
        const existing = sessionMap.get(sess.id);
        if (
          !existing ||
          sess.totalTokens > existing.totalTokens ||
          sess.lastActivity > existing.lastActivity
        ) {
          sessionMap.set(sess.id, sess);
        }
      }
    }

    const sessions = linkSessionHierarchy(Array.from(sessionMap.values())).sort(
      (a, b) => b.lastActivity - a.lastActivity,
    );

    return {
      source: 'claude-code',
      available: true,
      enabled: true,
      detectedPath: baseDir,
      sessions,
    };
  } catch (err) {
    return {
      source: 'claude-code',
      available,
      enabled: true,
      detectedPath: baseDir,
      sessions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
