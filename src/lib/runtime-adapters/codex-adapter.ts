// ============================================================================
// OpenAI Codex CLI Runtime Adapter
// Safely parses `~/.codex/sessions/**/*.jsonl` recent active sessions,
// extracting model, tool executions, subagent thread spawns, and token counts.
// ============================================================================

import { existsSync } from 'fs';
import { homedir } from 'os';
import { basename, join } from 'path';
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

interface CodexToolSpan {
  callId: string;
  toolName: string;
  commandHint?: string | null;
}

export function resolveDefaultCodexSessionsDir(): string {
  const envDir = process.env.CODEX_SESSIONS_DIR?.trim();
  if (envDir) return envDir;
  return join(homedir(), '.codex', 'sessions');
}

function inferCodexIdFromFilename(filePath: string): string {
  const stem = basename(filePath, '.jsonl');
  // Rollout filenames often end with a UUID: rollout-2026-12-26T10-00-00-<uuid>
  const uuidMatch = stem.match(
    /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  );
  if (uuidMatch) return uuidMatch[1];
  return stem.replace(/^rollout-/, '') || 'codex-session';
}

function extractSubagentParentFromSource(source: unknown): string | null {
  if (!source || typeof source !== 'object') return null;
  const srcObj = source as Record<string, any>;
  const sub = srcObj.subagent;
  if (!sub) return null;
  if (typeof sub === 'string') return sub;
  if (typeof sub === 'object') {
    const spawn = (sub as Record<string, any>).thread_spawn;
    if (spawn && typeof spawn === 'object') {
      return sanitizeShortIdentifier(
        spawn.parent_thread_id ?? spawn.parentSessionId,
        64,
      );
    }
    return sanitizeShortIdentifier(
      (sub as Record<string, any>).parent_session_id ??
        (sub as Record<string, any>).parentSessionId,
      64,
    );
  }
  return null;
}

/**
 * Parse a single OpenAI Codex `.jsonl` session rollout into a normalized
 * `RuntimeSessionRecord`.
 */
export function parseCodexJsonlLines(
  lines: string[],
  options: {
    filePath: string;
    mtimeMs?: number;
    now?: number;
    activeThresholdMs?: number;
  },
): RuntimeSessionRecord | null {
  if (lines.length === 0) return null;

  const now = options.now ?? Date.now();
  const fallbackTs = options.mtimeMs ?? now;
  const activeThresholdMs = options.activeThresholdMs ?? DEFAULT_ACTIVE_THRESHOLD_MS;

  let rawSessionId = inferCodexIdFromFilename(options.filePath);
  let parentRawId: string | null = null;
  let isSubagent = false;
  let subagentRole: string | null = null;
  let projectName: string | null = null;
  let gitBranch: string | null = null;
  let model = 'unknown';
  let modelProvider: string | null = null;
  let reasoningEffort: string | null = null;

  let cumulativeInput = 0;
  let cumulativeOutput = 0;
  let cumulativeCacheRead = 0;
  let incrementalInput = 0;
  let incrementalOutput = 0;
  let incrementalCacheRead = 0;
  let hasCumulativeSnapshot = false;
  let usageKnown = false;
  let contextWindow = 0;

  let turnCount = 0;
  let toolCallCount = 0;
  let lastToolName: string | null = null;
  const activeTools = new Map<string, CodexToolSpan>();

  let isReasoning = false;
  let taskCompleted = false;
  let hadError = false;
  let aborted = false;
  let firstTs = fallbackTs;
  let lastTs = fallbackTs;
  let parsedAny = false;
  let lineIndex = 0;

  for (const line of lines) {
    lineIndex += 1;
    let entry: Record<string, any>;
    try {
      entry = JSON.parse(line) as Record<string, any>;
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;
    parsedAny = true;

    const ts = parseTimestampMs(entry.timestamp ?? entry.created_at, fallbackTs);
    firstTs = Math.min(firstTs, ts);
    lastTs = Math.max(lastTs, ts);

    const topType = typeof entry.type === 'string' ? entry.type : '';
    const payload =
      entry.payload && typeof entry.payload === 'object'
        ? (entry.payload as Record<string, any>)
        : entry;

    // 1. Session metadata (`session_meta` or initial header line)
    if (topType === 'session_meta' || (!topType && (entry.id || entry.session_id))) {
      const idCandidate = sanitizeShortIdentifier(
        payload.id ?? payload.session_id ?? entry.session_id ?? entry.id,
        64,
      );
      if (idCandidate) rawSessionId = idCandidate;

      const explicitParent = sanitizeShortIdentifier(
        payload.parent_session_id ??
          payload.parentSessionId ??
          extractSubagentParentFromSource(payload.source),
        64,
      );
      if (explicitParent) {
        parentRawId = explicitParent;
        isSubagent = true;
      } else if (payload.isSubagent === true || payload.source === 'subagent') {
        isSubagent = true;
      }

      if (typeof payload.agent_role === 'string' || typeof payload.role_name === 'string') {
        subagentRole = sanitizeShortIdentifier(
          payload.agent_role ?? payload.role_name,
          32,
        );
      }

      if (typeof payload.cwd === 'string') {
        projectName = extractSafeProjectName(payload.cwd) ?? projectName;
      }
      if (payload.git && typeof payload.git === 'object' && typeof payload.git.branch === 'string') {
        gitBranch = sanitizeShortIdentifier(payload.git.branch, 40);
      }
      const metaModel = sanitizeShortIdentifier(payload.model ?? entry.model, 64);
      if (metaModel) model = metaModel;
      const metaProvider = sanitizeShortIdentifier(
        payload.model_provider ?? entry.model_provider,
        32,
      );
      if (metaProvider) modelProvider = metaProvider;
      continue;
    }

    // 2. Turn context (`turn_context`)
    if (topType === 'turn_context') {
      const turnModel = sanitizeShortIdentifier(payload.model, 64);
      if (turnModel) model = turnModel;
      if (typeof payload.cwd === 'string') {
        projectName = extractSafeProjectName(payload.cwd) ?? projectName;
      }
      if (typeof payload.effort === 'string') {
        reasoningEffort = sanitizeShortIdentifier(payload.effort, 24);
      }
      continue;
    }

    // Check top-level model if present on flat records
    const inlineModel = sanitizeShortIdentifier(entry.model ?? payload.model, 64);
    if (inlineModel) model = inlineModel;

    // 3. Response items (`response_item` or direct item types)
    const itemType =
      topType === 'response_item'
        ? (typeof payload.type === 'string' ? payload.type : '')
        : topType;

    if (
      itemType === 'function_call' ||
      itemType === 'custom_tool_call' ||
      itemType === 'local_shell_call' ||
      itemType === 'web_search_call' ||
      itemType === 'tool_call' ||
      itemType === 'tool.start'
    ) {
      const defaultName =
        itemType === 'local_shell_call'
          ? 'shell'
          : itemType === 'web_search_call'
            ? 'web_search'
            : 'tool';
      const toolName =
        sanitizeShortIdentifier(payload.name ?? payload.tool_name, 48) ?? defaultName;
      const callId =
        sanitizeShortIdentifier(payload.call_id ?? payload.callId ?? payload.id, 64) ??
        `codex-call-${lineIndex}`;
      const cmdHint =
        typeof payload.arguments === 'string'
          ? payload.arguments.slice(0, 100)
          : Array.isArray(payload.action?.command)
            ? payload.action.command.join(' ').slice(0, 100)
            : null;

      toolCallCount += 1;
      lastToolName = toolName;
      isReasoning = false;
      taskCompleted = false;

      // `web_search_call` with status === 'completed' finishes inline
      if (payload.status === 'completed') {
        activeTools.delete(callId);
      } else {
        activeTools.set(callId, { callId, toolName, commandHint: cmdHint });
      }
    } else if (
      itemType === 'function_call_output' ||
      itemType === 'custom_tool_call_output' ||
      itemType === 'local_shell_call_output' ||
      itemType === 'tool_result' ||
      itemType === 'tool.complete'
    ) {
      const callId = sanitizeShortIdentifier(payload.call_id ?? payload.callId, 64);
      if (callId && activeTools.has(callId)) {
        activeTools.delete(callId);
      } else {
        activeTools.clear();
      }
    } else if (itemType === 'reasoning') {
      isReasoning = true;
      taskCompleted = false;
    } else if (itemType === 'message') {
      if (payload.role === 'user') {
        turnCount += 1;
        taskCompleted = false;
        hadError = false;
        aborted = false;
      } else if (payload.role === 'assistant') {
        isReasoning = false;
      }
    }

    // 4. Event messages (`event_msg` or direct token/task lifecycle events)
    const msgType =
      topType === 'event_msg'
        ? (typeof payload.type === 'string' ? payload.type : '')
        : topType;

    if (msgType === 'token_count') {
      const info =
        payload.info && typeof payload.info === 'object'
          ? (payload.info as Record<string, any>)
          : payload;
      const totalUsage = info.total_token_usage as Record<string, any> | undefined;
      if (totalUsage && typeof totalUsage === 'object') {
        const inp = Number(totalUsage.input_tokens ?? totalUsage.inputTokens ?? 0) || 0;
        const cached =
          Number(totalUsage.cached_input_tokens ?? totalUsage.cacheReadTokens ?? 0) || 0;
        const out = Number(totalUsage.output_tokens ?? totalUsage.outputTokens ?? 0) || 0;
        cumulativeInput = Math.max(cumulativeInput, inp);
        cumulativeOutput = Math.max(cumulativeOutput, out);
        cumulativeCacheRead = Math.max(cumulativeCacheRead, cached);
        hasCumulativeSnapshot = true;
        usageKnown = true;
      } else {
        const inp = Number(info.input_tokens ?? info.inputTokens ?? 0) || 0;
        const cached = Number(info.cached_input_tokens ?? info.cacheReadTokens ?? 0) || 0;
        const out = Number(info.output_tokens ?? info.outputTokens ?? 0) || 0;
        if (inp > 0 || out > 0) {
          incrementalInput += inp;
          incrementalOutput += out;
          incrementalCacheRead += cached;
          usageKnown = true;
        }
      }

      const windowCap = Number(info.model_context_window ?? 0) || 0;
      if (windowCap > 0) contextWindow = windowCap;
    } else if (
      msgType === 'exec_command_begin' ||
      msgType === 'patch_apply_begin' ||
      msgType === 'mcp_tool_call_begin'
    ) {
      const toolLabel =
        msgType === 'patch_apply_begin'
          ? 'apply_patch'
          : msgType === 'mcp_tool_call_begin'
            ? (sanitizeShortIdentifier(payload.invocation?.tool, 48) ?? 'mcp_tool')
            : 'exec_command';
      const callId =
        sanitizeShortIdentifier(payload.call_id, 64) ?? `codex-ev-${lineIndex}`;
      toolCallCount += 1;
      lastToolName = toolLabel;
      activeTools.set(callId, { callId, toolName: toolLabel });
    } else if (
      msgType === 'exec_command_end' ||
      msgType === 'patch_apply_end' ||
      msgType === 'mcp_tool_call_end'
    ) {
      const callId = sanitizeShortIdentifier(payload.call_id, 64);
      if (callId && activeTools.has(callId)) {
        activeTools.delete(callId);
      } else {
        activeTools.clear();
      }
    } else if (msgType === 'task_started') {
      turnCount += 1;
      taskCompleted = false;
      isReasoning = true;
    } else if (msgType === 'task_complete' || msgType === 'agent_message') {
      if (msgType === 'task_complete') {
        taskCompleted = true;
        activeTools.clear();
      }
      isReasoning = false;
    } else if (msgType === 'turn_aborted') {
      aborted = true;
      isReasoning = false;
      activeTools.clear();
    } else if (msgType === 'error' || msgType === 'stream_error') {
      hadError = true;
    }

    // 5. Generic top-level `usage` object fallback
    if (entry.usage && typeof entry.usage === 'object' && msgType !== 'token_count') {
      const u = entry.usage as Record<string, any>;
      const inp = Number(u.input_tokens ?? u.prompt_tokens ?? u.inputTokens ?? 0) || 0;
      const out = Number(u.output_tokens ?? u.completion_tokens ?? u.outputTokens ?? 0) || 0;
      const cached =
        Number(
          u.cached_input_tokens ??
            u.prompt_tokens_details?.cached_tokens ??
            0,
        ) || 0;
      if (inp > 0 || out > 0) {
        incrementalInput += inp;
        incrementalOutput += out;
        incrementalCacheRead += cached;
        usageKnown = true;
      }
    }
  }

  if (!parsedAny) return null;

  const inputTokens = hasCumulativeSnapshot ? cumulativeInput : incrementalInput;
  const outputTokens = hasCumulativeSnapshot ? cumulativeOutput : incrementalOutput;
  const cacheReadTokens = hasCumulativeSnapshot
    ? cumulativeCacheRead
    : incrementalCacheRead;
  const totalTokens = inputTokens + outputTokens;

  const isRecentlyUpdated = now - lastTs <= activeThresholdMs;
  const openTools = Array.from(activeTools.values());
  const currentTool =
    isRecentlyUpdated && openTools.length > 0
      ? openTools[openTools.length - 1]
      : null;

  let behavior: AgentBehavior = 'idle';
  let currentToolName: string | null = null;
  let currentToolPhase: string | null = null;

  if (aborted) {
    behavior = 'dead';
  } else if (currentTool) {
    currentToolName = currentTool.toolName;
    currentToolPhase = 'running';
    behavior = mapToolToBehavior(currentTool.toolName, currentTool.commandHint);
  } else if (hadError && isRecentlyUpdated) {
    behavior = 'panicking';
  } else if (isReasoning && isRecentlyUpdated) {
    behavior = 'thinking';
  } else if (taskCompleted && now - lastTs <= DEFAULT_RECENT_REPORT_MS) {
    behavior = 'reporting';
  } else {
    behavior = 'idle';
  }

  const sessionId = `codex:${rawSessionId}`;
  const parentSessionId = parentRawId ? `codex:${parentRawId}` : null;
  const shortId = rawSessionId.slice(0, 8);
  const displayName = isSubagent
    ? subagentRole
      ? `Codex Sub (${subagentRole})`
      : `Codex Sub-${shortId}`
    : projectName
      ? `Codex (${projectName})`
      : `Codex ${shortId}`;

  const metadataPreview = buildSafeMetadataSummary({
    runtimeLabel: 'OpenAI Codex',
    projectName,
    gitBranch,
    turnCount,
    toolCallCount,
    lastToolName,
    subagentRole: isSubagent ? (subagentRole ?? 'subagent') : null,
  });

  return {
    id: sessionId,
    key: sessionId,
    name: displayName,
    emoji: isSubagent ? '⚙️' : '🟢',
    modelProvider: modelProvider ?? inferModelProvider(model, 'openai'),
    model,
    inputTokens,
    outputTokens,
    totalTokens,
    usageKnown,
    contextTokens: contextWindow || totalTokens,
    cacheReadTokens,
    channel: 'codex',
    kind: 'direct',
    label: subagentRole ?? projectName,
    displayName,
    derivedTitle: projectName
      ? `${projectName}${gitBranch ? ` [${gitBranch}]` : ''}`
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
      isSubagent,
      currentToolName,
      currentToolPhase,
    }),
    parentSessionId,
    parentSessionKey: parentSessionId,
    rootSessionId: parentSessionId ?? sessionId,
    childSessionIds: [],
    depth: isSubagent ? 1 : 0,
    sendPolicy: 'deny',
    reasoningLevel: reasoningEffort,
    isActive: isBehaviorActive(behavior),
    isSubagent,
    lastActivity: lastTs,
    updatedAt: firstTs,
    aborted,
    runtimeSource: 'codex',
    projectName,
    gitBranch,
    framework: 'codex',
  };
}

/**
 * Scan OpenAI Codex `~/.codex/sessions/<date>/*.jsonl` recent active sessions.
 * Requires either an explicit `options.baseDir` OR `options.optIn === true`
 * (or `AGENT_MONITOR_CODEX_OPT_IN=1`).
 */
export function discoverCodexSessions(
  options: LocalAdapterScanOptions = {},
): RuntimeAdapterResult {
  const baseDir = options.baseDir ?? resolveDefaultCodexSessionsDir();
  const explicitOptIn =
    Boolean(options.baseDir) ||
    options.optIn === true ||
    process.env.AGENT_MONITOR_CODEX_OPT_IN === '1';

  const available = Boolean(baseDir && existsSync(baseDir));
  if (!explicitOptIn) {
    return {
      source: 'codex',
      available,
      enabled: false,
      detectedPath: available ? baseDir : null,
      sessions: [],
    };
  }

  if (!available) {
    return {
      source: 'codex',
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

      const parsed = parseCodexJsonlLines(lines, {
        filePath: file.filePath,
        mtimeMs: file.mtimeMs,
        now,
        activeThresholdMs: options.activeThresholdMs,
      });
      if (!parsed) continue;

      const existing = sessionMap.get(parsed.id);
      if (
        !existing ||
        parsed.totalTokens > existing.totalTokens ||
        parsed.lastActivity > existing.lastActivity
      ) {
        sessionMap.set(parsed.id, parsed);
      }
    }

    const sessions = linkSessionHierarchy(Array.from(sessionMap.values())).sort(
      (a, b) => b.lastActivity - a.lastActivity,
    );

    return {
      source: 'codex',
      available: true,
      enabled: true,
      detectedPath: baseDir,
      sessions,
    };
  } catch (err) {
    return {
      source: 'codex',
      available,
      enabled: true,
      detectedPath: baseDir,
      sessions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
