// ============================================================================
// GitHub Copilot CLI Runtime Adapter
// Safely parses `~/.copilot/session-state/*/events.jsonl` recent active
// sessions (`session.start`, `user.message`, `assistant.message`,
// `assistant.usage`, `tool.execution_start`/`complete`), detecting subagents
// (`agentId` / `parentSessionId`), active tools, models, and token usage.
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

interface CopilotActiveTool {
  callId: string;
  toolName: string;
}

interface CopilotSessionAccumulator {
  id: string;
  rawId: string;
  isSubagent: boolean;
  parentRawId: string | null;
  agentRoleName: string | null;
  projectName: string | null;
  gitBranch: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  contextTokens: number;
  usageKnown: boolean;
  turnCount: number;
  toolCallCount: number;
  lastToolName: string | null;
  activeTools: Map<string, CopilotActiveTool>;
  awaitingAssistant: boolean;
  subagentCompleted: boolean;
  hadError: boolean;
  aborted: boolean;
  firstTimestamp: number;
  lastTimestamp: number;
}

export function resolveDefaultCopilotSessionDir(): string {
  const envDir = process.env.COPILOT_SESSION_STATE_DIR?.trim();
  if (envDir) return envDir;
  return join(homedir(), '.copilot', 'session-state');
}

function inferCopilotSessionIdFromPath(filePath: string): string {
  const fileName = basename(filePath, '.jsonl');
  if (fileName === 'events') {
    const dirName = basename(dirname(filePath));
    return dirName || 'session';
  }
  return fileName || 'session';
}

function getOrCreateCopilotAcc(
  map: Map<string, CopilotSessionAccumulator>,
  params: {
    id: string;
    rawId: string;
    isSubagent: boolean;
    parentRawId: string | null;
    timestamp: number;
  },
): CopilotSessionAccumulator {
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

  const created: CopilotSessionAccumulator = {
    id: params.id,
    rawId: params.rawId,
    isSubagent: params.isSubagent,
    parentRawId: params.parentRawId,
    agentRoleName: null,
    projectName: null,
    gitBranch: null,
    model: 'unknown',
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    contextTokens: 0,
    usageKnown: false,
    turnCount: 0,
    toolCallCount: 0,
    lastToolName: null,
    activeTools: new Map(),
    awaitingAssistant: false,
    subagentCompleted: false,
    hadError: false,
    aborted: false,
    firstTimestamp: params.timestamp,
    lastTimestamp: params.timestamp,
  };
  map.set(params.id, created);
  return created;
}

/**
 * Parse a GitHub Copilot CLI `events.jsonl` stream into normalized
 * `RuntimeSessionRecord` entries (main session + any spawned subagent streams).
 */
export function parseCopilotCliJsonlLines(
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

  let mainRawSessionId = inferCopilotSessionIdFromPath(options.filePath);
  const accumulators = new Map<string, CopilotSessionAccumulator>();
  let lineIndex = 0;

  for (const line of lines) {
    lineIndex += 1;
    let evt: Record<string, any>;
    try {
      evt = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (!evt || typeof evt !== 'object') continue;

    const eventType = typeof evt.type === 'string' ? evt.type : '';
    const data =
      evt.data && typeof evt.data === 'object'
        ? (evt.data as Record<string, any>)
        : evt;
    const eventTs = parseTimestampMs(
      evt.timestamp ?? data.timestamp ?? evt.createdAt,
      fallbackTs,
    );

    if (eventType === 'session.start') {
      const startedId = sanitizeShortIdentifier(data.sessionId ?? evt.sessionId, 64);
      if (startedId) {
        mainRawSessionId = startedId;
      }
      const parentRaw = sanitizeShortIdentifier(
        data.parentSessionId ?? evt.parentSessionId,
        64,
      );
      const rootAgentId = sanitizeShortIdentifier(data.agentId ?? evt.agentId, 64);
      const isSubagentSession = Boolean(parentRaw || data.isSubagent === true);

      const acc = getOrCreateCopilotAcc(accumulators, {
        id: `copilot:${mainRawSessionId}`,
        rawId: rootAgentId ?? mainRawSessionId,
        isSubagent: isSubagentSession,
        parentRawId: parentRaw,
        timestamp: eventTs,
      });

      acc.firstTimestamp = Math.min(acc.firstTimestamp, eventTs);
      acc.lastTimestamp = Math.max(acc.lastTimestamp, eventTs);

      const model = sanitizeShortIdentifier(
        data.selectedModel ?? data.model ?? evt.model,
        64,
      );
      if (model) acc.model = model;

      const ctx = data.context && typeof data.context === 'object' ? data.context : data;
      const cwd = typeof ctx.cwd === 'string' ? ctx.cwd : typeof ctx.repository === 'string' ? ctx.repository : null;
      if (cwd) {
        acc.projectName = extractSafeProjectName(cwd) ?? acc.projectName;
      }
      if (typeof ctx.branch === 'string') {
        acc.gitBranch = sanitizeShortIdentifier(ctx.branch, 40);
      }
      if (typeof data.agentName === 'string' || typeof data.agentDisplayName === 'string') {
        acc.agentRoleName = sanitizeShortIdentifier(
          data.agentDisplayName ?? data.agentName,
          40,
        );
      }
      continue;
    }

    // Ensure main session accumulator exists even if head of file was truncated
    const mainAcc = getOrCreateCopilotAcc(accumulators, {
      id: `copilot:${mainRawSessionId}`,
      rawId: mainRawSessionId,
      isSubagent: false,
      parentRawId: null,
      timestamp: eventTs,
    });

    // Detect inline subagent events (`agentId` distinct from main session ID)
    const inlineAgentId = sanitizeShortIdentifier(
      data.agentId ?? evt.agentId ?? (eventType.startsWith('subagent.') ? data.toolCallId : null),
      64,
    );
    const targetAcc =
      inlineAgentId &&
      inlineAgentId !== mainRawSessionId &&
      inlineAgentId !== mainAcc.rawId
        ? getOrCreateCopilotAcc(accumulators, {
            id: `copilot:${mainRawSessionId}:subagent:${inlineAgentId}`,
            rawId: inlineAgentId,
            isSubagent: true,
            parentRawId: mainRawSessionId,
            timestamp: eventTs,
          })
        : mainAcc;

    targetAcc.firstTimestamp = Math.min(targetAcc.firstTimestamp, eventTs);
    targetAcc.lastTimestamp = Math.max(targetAcc.lastTimestamp, eventTs);

    if (targetAcc.isSubagent && !targetAcc.projectName && mainAcc.projectName) {
      targetAcc.projectName = mainAcc.projectName;
      targetAcc.gitBranch = mainAcc.gitBranch;
    }

    if (eventType === 'session.model_change') {
      const nextModel = sanitizeShortIdentifier(data.newModel ?? data.model, 64);
      if (nextModel) targetAcc.model = nextModel;
    } else if (eventType === 'subagent.started') {
      targetAcc.awaitingAssistant = true;
      targetAcc.subagentCompleted = false;
      const roleName = sanitizeShortIdentifier(
        data.agentDisplayName ?? data.agentName ?? data.agentType,
        40,
      );
      if (roleName) targetAcc.agentRoleName = roleName;
      const subModel = sanitizeShortIdentifier(data.model, 64);
      if (subModel) targetAcc.model = subModel;
    } else if (eventType === 'subagent.completed') {
      targetAcc.awaitingAssistant = false;
      targetAcc.subagentCompleted = true;
      targetAcc.activeTools.clear();
    } else if (eventType === 'user.message') {
      targetAcc.turnCount += 1;
      targetAcc.awaitingAssistant = true;
      targetAcc.hadError = false;
      targetAcc.aborted = false;
    } else if (eventType === 'assistant.turn_start') {
      targetAcc.awaitingAssistant = true;
    } else if (eventType === 'assistant.message') {
      targetAcc.awaitingAssistant = false;
      const msgModel = sanitizeShortIdentifier(data.model, 64);
      if (msgModel) targetAcc.model = msgModel;

      // Support inline usage if embedded on assistant.message
      if (data.usage && typeof data.usage === 'object') {
        const u = data.usage as Record<string, any>;
        const inp = Number(u.inputTokens ?? u.input_tokens ?? 0) || 0;
        const out = Number(u.outputTokens ?? u.output_tokens ?? 0) || 0;
        const cRead = Number(u.cacheReadTokens ?? u.cache_read_tokens ?? 0) || 0;
        const cWrite = Number(u.cacheWriteTokens ?? u.cache_write_tokens ?? 0) || 0;
        if (inp > 0 || out > 0 || cRead > 0) {
          targetAcc.inputTokens += inp + cRead + cWrite;
          targetAcc.outputTokens += out;
          targetAcc.cacheReadTokens += cRead;
          targetAcc.cacheWriteTokens += cWrite;
          targetAcc.usageKnown = true;
        }
      }
    } else if (eventType === 'assistant.turn_end') {
      targetAcc.awaitingAssistant = false;
    } else if (eventType === 'assistant.usage' || eventType === 'session.usage_info') {
      const usageModel = sanitizeShortIdentifier(data.model, 64);
      if (usageModel) targetAcc.model = usageModel;

      const inp = Number(data.inputTokens ?? data.input_tokens ?? 0) || 0;
      const out = Number(data.outputTokens ?? data.output_tokens ?? 0) || 0;
      const cRead = Number(data.cacheReadTokens ?? data.cache_read_tokens ?? 0) || 0;
      const cWrite = Number(data.cacheWriteTokens ?? data.cache_write_tokens ?? 0) || 0;
      const ctxTokens =
        Number(data.currentTokens ?? data.contextTokens ?? 0) || inp + cRead + out;

      targetAcc.inputTokens += inp + cRead + cWrite;
      targetAcc.outputTokens += out;
      targetAcc.cacheReadTokens += cRead;
      targetAcc.cacheWriteTokens += cWrite;
      if (ctxTokens > 0) targetAcc.contextTokens = ctxTokens;
      targetAcc.usageKnown = true;
    } else if (eventType === 'tool.execution_start') {
      const toolName =
        sanitizeShortIdentifier(data.toolName ?? data.name, 48) ?? 'tool';
      const callId =
        sanitizeShortIdentifier(data.toolCallId ?? data.callId ?? evt.id, 64) ??
        `call-${lineIndex}`;
      targetAcc.toolCallCount += 1;
      targetAcc.lastToolName = toolName;
      targetAcc.activeTools.set(callId, { callId, toolName });
    } else if (eventType === 'tool.execution_complete') {
      const callId = sanitizeShortIdentifier(data.toolCallId ?? data.callId, 64);
      if (callId && targetAcc.activeTools.has(callId)) {
        targetAcc.activeTools.delete(callId);
      } else {
        const toolName = sanitizeShortIdentifier(data.toolName ?? data.name, 48);
        if (toolName) {
          for (const [k, v] of targetAcc.activeTools.entries()) {
            if (v.toolName === toolName) {
              targetAcc.activeTools.delete(k);
              break;
            }
          }
        } else {
          targetAcc.activeTools.clear();
        }
      }
      if (data.success === false) {
        targetAcc.hadError = true;
      }
    } else if (eventType === 'session.error') {
      targetAcc.hadError = true;
      targetAcc.awaitingAssistant = false;
    } else if (eventType === 'abort' || eventType === 'session.abort') {
      targetAcc.aborted = true;
      targetAcc.awaitingAssistant = false;
      targetAcc.activeTools.clear();
    }
  }

  const results: RuntimeSessionRecord[] = [];

  for (const acc of accumulators.values()) {
    // Inherit model from main session if inline subagent didn't emit its own model event
    if (acc.model === 'unknown' && acc.parentRawId) {
      const parentAcc = accumulators.get(`copilot:${acc.parentRawId}`);
      if (parentAcc && parentAcc.model !== 'unknown') {
        acc.model = parentAcc.model;
      }
    }

    const totalTokens = acc.inputTokens + acc.outputTokens;
    const isRecentlyUpdated = now - acc.lastTimestamp <= activeThresholdMs;
    const activeToolsList = Array.from(acc.activeTools.values());
    const currentTool =
      isRecentlyUpdated && activeToolsList.length > 0
        ? activeToolsList[activeToolsList.length - 1]
        : null;

    let behavior: AgentBehavior = 'idle';
    let currentToolName: string | null = null;
    let currentToolPhase: string | null = null;

    if (acc.aborted) {
      behavior = 'dead';
    } else if (currentTool) {
      currentToolName = currentTool.toolName;
      currentToolPhase = 'running';
      behavior = mapToolToBehavior(currentTool.toolName);
    } else if (acc.hadError && isRecentlyUpdated) {
      behavior = 'panicking';
    } else if (acc.awaitingAssistant && isRecentlyUpdated) {
      behavior = 'thinking';
    } else if (
      (acc.subagentCompleted || acc.turnCount > 0) &&
      now - acc.lastTimestamp <= DEFAULT_RECENT_REPORT_MS
    ) {
      behavior = 'reporting';
    } else {
      behavior = 'idle';
    }

    const shortId = acc.rawId.slice(0, 8);
    const displayName = acc.isSubagent
      ? acc.agentRoleName
        ? `Copilot Sub (${acc.agentRoleName})`
        : `Copilot Sub-${shortId}`
      : acc.projectName
        ? `Copilot (${acc.projectName})`
        : `Copilot ${shortId}`;

    const metadataPreview = buildSafeMetadataSummary({
      runtimeLabel: 'GitHub Copilot',
      projectName: acc.projectName,
      gitBranch: acc.gitBranch,
      turnCount: acc.turnCount,
      toolCallCount: acc.toolCallCount,
      lastToolName: acc.lastToolName,
      subagentRole: acc.isSubagent ? (acc.agentRoleName ?? 'subagent') : null,
    });

    const parentSessionId = acc.parentRawId ? `copilot:${acc.parentRawId}` : null;

    results.push({
      id: acc.id,
      key: acc.id,
      name: displayName,
      emoji: acc.isSubagent ? '🛰️' : '🐙',
      modelProvider: inferModelProvider(acc.model, 'github-copilot'),
      model: acc.model,
      inputTokens: acc.inputTokens,
      outputTokens: acc.outputTokens,
      totalTokens,
      usageKnown: acc.usageKnown,
      contextTokens: acc.contextTokens || totalTokens,
      cacheReadTokens: acc.cacheReadTokens,
      cacheWriteTokens: acc.cacheWriteTokens,
      channel: 'copilot-cli',
      kind: 'direct',
      label: acc.agentRoleName ?? acc.projectName,
      displayName,
      derivedTitle: acc.projectName
        ? `${acc.projectName}${acc.gitBranch ? ` [${acc.gitBranch}]` : ''}`
        : displayName,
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
      runtimeSource: 'copilot-cli',
      projectName: acc.projectName,
      gitBranch: acc.gitBranch,
      framework: 'copilot-cli',
    });
  }

  return results;
}

/**
 * Scan GitHub Copilot CLI `~/.copilot/session-state/<id>/events.jsonl` sessions.
 * Requires either an explicit `options.baseDir` OR `options.optIn === true`
 * (or `AGENT_MONITOR_COPILOT_OPT_IN=1`).
 */
export function discoverCopilotCliSessions(
  options: LocalAdapterScanOptions = {},
): RuntimeAdapterResult {
  const baseDir = options.baseDir ?? resolveDefaultCopilotSessionDir();
  const explicitOptIn =
    Boolean(options.baseDir) ||
    options.optIn === true ||
    process.env.AGENT_MONITOR_COPILOT_OPT_IN === '1';

  const available = Boolean(baseDir && existsSync(baseDir));
  if (!explicitOptIn) {
    return {
      source: 'copilot-cli',
      available,
      enabled: false,
      detectedPath: available ? baseDir : null,
      sessions: [],
    };
  }

  if (!available) {
    return {
      source: 'copilot-cli',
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
      maxDepth: 4,
      now,
    });

    const sessionMap = new Map<string, RuntimeSessionRecord>();
    for (const file of files) {
      const lines = readJsonlLinesBounded(file.filePath, maxFileBytes);
      if (lines.length === 0) continue;

      const parsed = parseCopilotCliJsonlLines(lines, {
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
      source: 'copilot-cli',
      available: true,
      enabled: true,
      detectedPath: baseDir,
      sessions,
    };
  } catch (err) {
    return {
      source: 'copilot-cli',
      available,
      enabled: true,
      detectedPath: baseDir,
      sessions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
