// ============================================================================
// Execution Taxonomy — Granular Multi-Agent Activity & Intent Classifier
//
// Translates raw runtime telemetry across OpenClaw, Claude Code, GitHub Copilot
// CLI, Codex, and ACP sessions into semantic operator-facing activities while
// preserving 100% backward compatibility with the 18 legacy AgentBehavior states.
// ============================================================================

import type { AgentBehavior, AgentConfig, AgentDashboardState } from './types';
import type { GatewaySessionInfo } from './gateway-client';

// ---------------------------------------------------------------------------
// Granular Activity Taxonomy
// ---------------------------------------------------------------------------

export type GranularActivityKind =
  | 'planning'
  | 'delegating'
  | 'waiting_subagents'
  | 'synthesizing'
  | 'code_reading'
  | 'code_searching'
  | 'code_editing'
  | 'shell_executing'
  | 'testing'
  | 'building'
  | 'deploying'
  | 'web_researching'
  | 'mcp_calling'
  | 'context_compacting'
  | 'awaiting_approval'
  | 'retrying'
  | 'loop_warning'
  | 'rate_limited'
  | 'blocked_error'
  | 'reporting'
  | 'idle';

export const ALL_GRANULAR_ACTIVITY_KINDS: readonly GranularActivityKind[] = [
  'planning',
  'delegating',
  'waiting_subagents',
  'synthesizing',
  'code_reading',
  'code_searching',
  'code_editing',
  'shell_executing',
  'testing',
  'building',
  'deploying',
  'web_researching',
  'mcp_calling',
  'context_compacting',
  'awaiting_approval',
  'retrying',
  'loop_warning',
  'rate_limited',
  'blocked_error',
  'reporting',
  'idle',
] as const;

export type GranularActivityCategory =
  | 'orchestration'
  | 'coding'
  | 'execution'
  | 'research'
  | 'system'
  | 'anomaly'
  | 'idle';

export type ExecutionPhase =
  | 'starting'
  | 'running'
  | 'streaming'
  | 'waiting'
  | 'completed'
  | 'error';

export type IntentConfidence = 'exact' | 'inferred';

export interface GranularActivityMeta {
  kind: GranularActivityKind;
  label: string;
  shortLabel: string;
  icon: string;
  category: GranularActivityCategory;
  color: string;
  neonColor: string;
  cssVar: string;
  legacyBehavior: AgentBehavior;
  description: string;
}

export const GRANULAR_ACTIVITY_META: Record<GranularActivityKind, GranularActivityMeta> = {
  planning: {
    kind: 'planning',
    label: 'Planning',
    shortLabel: 'Plan',
    icon: '🧭',
    category: 'orchestration',
    color: '#FF9800',
    neonColor: '#FFCA28',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'thinking',
    description: 'Structuring execution steps, todos, or architectural approach',
  },
  delegating: {
    kind: 'delegating',
    label: 'Delegating',
    shortLabel: 'Delegate',
    icon: '🔀',
    category: 'orchestration',
    color: '#9C27B0',
    neonColor: '#CE93D8',
    cssVar: 'var(--accent-info)',
    legacyBehavior: 'meeting',
    description: 'Spawning or dispatching work to subagents or child sessions',
  },
  waiting_subagents: {
    kind: 'waiting_subagents',
    label: 'Waiting on Subagents',
    shortLabel: 'Await Subagents',
    icon: '⏳',
    category: 'orchestration',
    color: '#7E57C2',
    neonColor: '#B388FF',
    cssVar: 'var(--accent-info)',
    legacyBehavior: 'meeting',
    description: 'Coordinator waiting for active child subagents to report back',
  },
  synthesizing: {
    kind: 'synthesizing',
    label: 'Synthesizing',
    shortLabel: 'Synthesize',
    icon: '🧬',
    category: 'orchestration',
    color: '#AB47BC',
    neonColor: '#EA80FC',
    cssVar: 'var(--accent-info)',
    legacyBehavior: 'thinking',
    description: 'Merging findings and outputs across completed subagents',
  },
  code_reading: {
    kind: 'code_reading',
    label: 'Reading Code',
    shortLabel: 'Read',
    icon: '📖',
    category: 'coding',
    color: '#29B6F6',
    neonColor: '#4FC3F7',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'researching',
    description: 'Inspecting source files, symbols, or definitions',
  },
  code_searching: {
    kind: 'code_searching',
    label: 'Searching Code',
    shortLabel: 'Search',
    icon: '🔍',
    category: 'coding',
    color: '#0288D1',
    neonColor: '#40C4FF',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'researching',
    description: 'Running grep, glob, AST, or semantic repository queries',
  },
  code_editing: {
    kind: 'code_editing',
    label: 'Editing Code',
    shortLabel: 'Edit',
    icon: '✏️',
    category: 'coding',
    color: '#4CAF50',
    neonColor: '#66BB6A',
    cssVar: 'var(--accent-success)',
    legacyBehavior: 'working',
    description: 'Creating, patching, or refactoring source files',
  },
  shell_executing: {
    kind: 'shell_executing',
    label: 'Running Shell',
    shortLabel: 'Shell',
    icon: '⚡',
    category: 'execution',
    color: '#26A69A',
    neonColor: '#64FFDA',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'working',
    description: 'Executing CLI commands or scripts in a shell session',
  },
  testing: {
    kind: 'testing',
    label: 'Running Tests',
    shortLabel: 'Test',
    icon: '🧪',
    category: 'execution',
    color: '#EF5350',
    neonColor: '#FF8A80',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'debugging',
    description: 'Running unit, integration, or end-to-end test suites',
  },
  building: {
    kind: 'building',
    label: 'Building',
    shortLabel: 'Build',
    icon: '🏗️',
    category: 'execution',
    color: '#42A5F5',
    neonColor: '#82B1FF',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'working',
    description: 'Compiling, typechecking, or bundling artifacts',
  },
  deploying: {
    kind: 'deploying',
    label: 'Deploying',
    shortLabel: 'Deploy',
    icon: '🚀',
    category: 'execution',
    color: '#00BCD4',
    neonColor: '#00E5FF',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'deploying',
    description: 'Publishing packages, containers, or cloud deployments',
  },
  web_researching: {
    kind: 'web_researching',
    label: 'Web Research',
    shortLabel: 'Web',
    icon: '🌐',
    category: 'research',
    color: '#2196F3',
    neonColor: '#448AFF',
    cssVar: 'var(--accent-primary)',
    legacyBehavior: 'researching',
    description: 'Fetching documentation, APIs, or web search results',
  },
  mcp_calling: {
    kind: 'mcp_calling',
    label: 'MCP Tool Call',
    shortLabel: 'MCP',
    icon: '🔌',
    category: 'research',
    color: '#5C6BC0',
    neonColor: '#8C9EFF',
    cssVar: 'var(--accent-info)',
    legacyBehavior: 'working',
    description: 'Invoking an external Model Context Protocol server tool',
  },
  context_compacting: {
    kind: 'context_compacting',
    label: 'Compacting Context',
    shortLabel: 'Compact',
    icon: '🗜️',
    category: 'system',
    color: '#FF7043',
    neonColor: '#FFAB91',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'overloaded',
    description: 'Summarizing and pruning context window history',
  },
  awaiting_approval: {
    kind: 'awaiting_approval',
    label: 'Awaiting Approval',
    shortLabel: 'Approval',
    icon: '🛡️',
    category: 'system',
    color: '#FFA726',
    neonColor: '#FFD54F',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'receiving_task',
    description: 'Paused waiting for human confirmation, input, or tool permission',
  },
  retrying: {
    kind: 'retrying',
    label: 'Retrying',
    shortLabel: 'Retry',
    icon: '🔁',
    category: 'anomaly',
    color: '#FB8C00',
    neonColor: '#FFAB40',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'reviving',
    description: 'Recovering from a transient failure with automatic retry',
  },
  loop_warning: {
    kind: 'loop_warning',
    label: 'Loop Warning',
    shortLabel: 'Loop',
    icon: '⚠️',
    category: 'anomaly',
    color: '#FF5722',
    neonColor: '#FF6E40',
    cssVar: 'var(--accent-danger)',
    legacyBehavior: 'panicking',
    description: 'Repeated failing tool invocations or non-progressing oscillation',
  },
  rate_limited: {
    kind: 'rate_limited',
    label: 'Rate Limited',
    shortLabel: '429 Wait',
    icon: '🚦',
    category: 'anomaly',
    color: '#FF7043',
    neonColor: '#FF9E80',
    cssVar: 'var(--accent-warning)',
    legacyBehavior: 'overloaded',
    description: 'Throttled by upstream model provider or API quota',
  },
  blocked_error: {
    kind: 'blocked_error',
    label: 'Blocked / Error',
    shortLabel: 'Blocked',
    icon: '⛔',
    category: 'anomaly',
    color: '#EF5350',
    neonColor: '#FF5252',
    cssVar: 'var(--accent-danger)',
    legacyBehavior: 'panicking',
    description: 'Halted due to unrecovered error or aborted run',
  },
  reporting: {
    kind: 'reporting',
    label: 'Reporting',
    shortLabel: 'Report',
    icon: '✅',
    category: 'orchestration',
    color: '#8BC34A',
    neonColor: '#69F0AE',
    cssVar: 'var(--accent-success)',
    legacyBehavior: 'reporting',
    description: 'Streaming or delivering completed findings to user or coordinator',
  },
  idle: {
    kind: 'idle',
    label: 'Idle',
    shortLabel: 'Idle',
    icon: '☕',
    category: 'idle',
    color: '#78909C',
    neonColor: '#90A4AE',
    cssVar: 'var(--text-secondary)',
    legacyBehavior: 'idle',
    description: 'Standing by for the next prompt, event, or scheduled tick',
  },
};

// ---------------------------------------------------------------------------
// Input & Output Contracts
// ---------------------------------------------------------------------------

export interface ExecutionIntentInput {
  toolName?: string | null;
  toolPhase?: string | null;
  agentStatus?: string | null;
  chatStatus?: string | null;
  agentEventData?: Record<string, unknown> | null;
  isSubagent?: boolean;
  subagentCount?: number;
  activeSubagentCount?: number;
  contextFillRatio?: number | null;
  aborted?: boolean;
  /** Optional loop anomaly state injected from TraceRecorder */
  hasLoopAnomaly?: boolean;
  loopCount?: number;
  /** Optional explicit retry attempt counter */
  retryAttempt?: number;
  /** Optional fallback summary / message preview for heuristic inference */
  statusSummary?: string | null;
  lastMessagePreview?: string | null;
}

export interface ExecutionIntent {
  kind: GranularActivityKind;
  headline: string;
  target: string | null;
  mcpServer: string | null;
  phase: ExecutionPhase;
  legacyBehavior: AgentBehavior;
  confidence: IntentConfidence;
}

// ---------------------------------------------------------------------------
// Extraction Helpers (MCP, Paths, Commands, Errors)
// ---------------------------------------------------------------------------

export interface ParsedMcpCall {
  mcpServer: string;
  mcpTool: string;
}

/**
 * Parse MCP server and tool names across OpenClaw, Claude Code, Copilot CLI,
 * Codex, and ACP naming conventions:
 * - `mcp__github__search_code`
 * - `mcp:github:search_code` / `mcp:github/search_code` / `mcp.github.search_code`
 * - `github-mcp-server-search_code` / `github-mcp-server/search_code`
 * - Explicit `agentEventData.mcpServer` / `agentEventData.server`
 */
export function extractMcpInfo(
  rawToolName: string | null | undefined,
  eventData?: Record<string, unknown> | null,
): ParsedMcpCall | null {
  const explicitServer = pickFirstString(eventData, ['mcpServer', 'serverName', 'mcp_server']);
  if (explicitServer) {
    const cleanServer = sanitizeMcpServerName(explicitServer);
    const explicitTool =
      pickFirstString(eventData, ['mcpTool', 'tool', 'toolName', 'method']) ??
      (rawToolName ? stripServerPrefix(rawToolName, explicitServer) : 'call');
    return {
      mcpServer: cleanServer,
      mcpTool: explicitTool || 'call',
    };
  }

  if (!rawToolName) return null;
  const trimmed = rawToolName.trim();
  if (!trimmed) return null;

  // Pattern 1: mcp__<server>__<tool> (Claude Code / Copilot CLI / OpenClaw)
  const doubleUnderscore = trimmed.match(/^mcp__([a-zA-Z0-9._-]+?)__(.+)$/);
  if (doubleUnderscore) {
    return {
      mcpServer: sanitizeMcpServerName(doubleUnderscore[1]),
      mcpTool: doubleUnderscore[2],
    };
  }

  // Pattern 2: mcp:<server>:<tool> or mcp:<server>/<tool> or mcp/<server>/<tool>
  const colonOrSlash = trimmed.match(/^mcp[:/.]([a-zA-Z0-9_-]+)[:/.](.+)$/i);
  if (colonOrSlash) {
    return {
      mcpServer: sanitizeMcpServerName(colonOrSlash[1]),
      mcpTool: colonOrSlash[2],
    };
  }

  // Pattern 3: <server>-mcp-server-<tool> or <server>-mcp-server/<tool>
  const serverSuffix = trimmed.match(/^([a-zA-Z0-9_-]+?)-mcp(?:-server)?[-/:.](.+)$/i);
  if (serverSuffix) {
    return {
      mcpServer: sanitizeMcpServerName(serverSuffix[1]),
      mcpTool: serverSuffix[2],
    };
  }

  // Pattern 4: mcp_<server>_<tool> (single-token server)
  const singleUnderscore = trimmed.match(/^mcp_([a-zA-Z0-9-]+)_([a-zA-Z0-9_.-]+)$/i);
  if (singleUnderscore) {
    return {
      mcpServer: sanitizeMcpServerName(singleUnderscore[1]),
      mcpTool: singleUnderscore[2],
    };
  }

  return null;
}

function sanitizeMcpServerName(server: string): string {
  return server
    .replace(/-mcp-server$/i, '')
    .replace(/_mcp_server$/i, '')
    .replace(/^mcp[-_]/i, '')
    .trim();
}

function stripServerPrefix(toolName: string, server: string): string {
  const escaped = server.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = toolName.replace(new RegExp(`^(?:mcp__)?${escaped}(?:__|[-/:.])`, 'i'), '');
  return stripped || toolName;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function pickFirstString(
  source: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!source) return null;
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  // Check nested `args`, `input`, `params`, `arguments` objects if present
  for (const nestedKey of ['args', 'input', 'params', 'parameters']) {
    const nested = asRecord(source[nestedKey]);
    if (nested) {
      for (const key of keys) {
        const val = nested[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          return val.trim();
        }
      }
    }
  }
  return null;
}

function pickFirstNumber(
  source: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): number | null {
  if (!source) return null;
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return null;
}

/**
 * Condense an absolute Windows/POSIX file path into a clean workspace-relative
 * path suitable for badges and waterfall labels.
 */
export function formatCompactPath(rawPath: string, maxLen = 44): string {
  const normalized = rawPath
    .trim()
    .replace(/^\\\\\?\\/, '')
    .replace(/\\/g, '/');

  // Anchor at familiar repo roots if present
  const repoAnchor = normalized.match(
    /(?:^|\/)((?:src|app|lib|components|pages|api|packages|apps|tests|__tests__|scripts|public|docs|prisma|supabase)\/.+)$/,
  );
  const candidate = repoAnchor ? repoAnchor[1] : normalized;

  const segments = candidate.split('/').filter(Boolean);
  let display = candidate;
  if (segments.length > 4) {
    display = `${segments.slice(-3).join('/')}`;
  } else if (/^[a-zA-Z]:\//.test(candidate) && segments.length >= 2) {
    display = segments.slice(-2).join('/');
  } else if (candidate.startsWith('/') && segments.length >= 3) {
    display = segments.slice(-3).join('/');
  }

  return truncateMiddle(display, maxLen);
}

function truncateMiddle(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 8) return text.slice(0, maxLen);
  const head = Math.ceil((maxLen - 1) / 2);
  const tail = Math.floor((maxLen - 1) / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

function truncateEnd(text: string, maxLen = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function formatCompactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return truncateEnd(`${parsed.hostname}${pathPart}`, 42);
  } catch {
    return truncateEnd(rawUrl, 42);
  }
}

function extractFilePathTarget(eventData?: Record<string, unknown> | null): string | null {
  const raw = pickFirstString(eventData, [
    'path',
    'file_path',
    'filePath',
    'file',
    'target_file',
    'targetFile',
    'notebook_path',
    'uri',
    'target',
  ]);
  return raw ? formatCompactPath(raw) : null;
}

function extractSearchTarget(eventData?: Record<string, unknown> | null): string | null {
  const query = pickFirstString(eventData, [
    'pattern',
    'query',
    'search',
    'symbol',
    'glob',
    'regex',
    'target',
  ]);
  if (query) return truncateEnd(query, 38);
  const pathFallback = extractFilePathTarget(eventData);
  return pathFallback;
}

function extractCommandTarget(eventData?: Record<string, unknown> | null): string | null {
  const cmd = pickFirstString(eventData, [
    'command',
    'cmd',
    'script',
    'commandLine',
    'target',
  ]);
  return cmd ? truncateEnd(cmd, 46) : null;
}

function extractErrorReason(eventData?: Record<string, unknown> | null): string | null {
  const reason = pickFirstString(eventData, [
    'reason',
    'message',
    'error',
    'errorMessage',
    'code',
    'detail',
  ]);
  return reason ? truncateEnd(reason, 48) : null;
}

// ---------------------------------------------------------------------------
// Shell Command Semantic Classification
// ---------------------------------------------------------------------------

interface ShellClassification {
  kind: 'testing' | 'building' | 'deploying' | 'shell_executing';
  headline: string;
  target: string;
}

function classifyShellCommand(rawCommand: string): ShellClassification {
  const compact = rawCommand.replace(/\s+/g, ' ').trim();
  const lower = compact.toLowerCase();
  const target = truncateEnd(compact, 46);

  // 1. Test runners
  const testRunners: Array<{ pattern: RegExp; runnerLabel: string }> = [
    { pattern: /\bvitest\b/i, runnerLabel: 'vitest suite' },
    { pattern: /\bjest\b/i, runnerLabel: 'jest suite' },
    { pattern: /\bpytest\b/i, runnerLabel: 'pytest suite' },
    { pattern: /\bplaywright\s+test\b/i, runnerLabel: 'Playwright tests' },
    { pattern: /\bcypress\s+run\b/i, runnerLabel: 'Cypress tests' },
    { pattern: /\bcargo\s+test\b/i, runnerLabel: 'cargo test suite' },
    { pattern: /\bgo\s+test\b/i, runnerLabel: 'go test suite' },
    { pattern: /\brspec\b/i, runnerLabel: 'RSpec suite' },
    { pattern: /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::\S+)?\b/i, runnerLabel: 'test suite' },
  ];
  for (const { pattern, runnerLabel } of testRunners) {
    if (pattern.test(lower)) {
      return {
        kind: 'testing',
        headline: `Running ${runnerLabel}`,
        target,
      };
    }
  }

  // 2. Build / compile / bundle / typecheck commands
  const buildPatterns: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\bnext\s+build\b/i, label: 'Building Next.js app' },
    { pattern: /\btsc\b/i, label: 'Typechecking TypeScript' },
    { pattern: /\bvite\s+build\b/i, label: 'Building Vite bundle' },
    { pattern: /\bcargo\s+build\b/i, label: 'Building Rust crate' },
    { pattern: /\bgo\s+build\b/i, label: 'Building Go binary' },
    { pattern: /\bdocker\s+build\b/i, label: 'Building container image' },
    { pattern: /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build(?::\S+)?\b/i, label: 'Building project bundle' },
  ];
  for (const { pattern, label } of buildPatterns) {
    if (pattern.test(lower)) {
      return {
        kind: 'building',
        headline: label,
        target,
      };
    }
  }

  // 3. Deployment / release commands
  const deployPatterns: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /\bvercel(?:\s+deploy|\s+--prod)\b/i, label: 'Deploying to Vercel' },
    { pattern: /\bfly(?:ctl)?\s+deploy\b/i, label: 'Deploying to Fly.io' },
    { pattern: /\bwrangler\s+(?:deploy|publish)\b/i, label: 'Deploying Cloudflare Worker' },
    { pattern: /\bkubectl\s+(?:apply|rollout)\b/i, label: 'Applying Kubernetes manifest' },
    { pattern: /\bterraform\s+apply\b/i, label: 'Applying Terraform plan' },
    { pattern: /\b(?:npm|pnpm|yarn)\s+publish\b/i, label: 'Publishing npm package' },
    { pattern: /\bgh\s+release\s+create\b/i, label: 'Creating GitHub release' },
    { pattern: /\bdocker\s+push\b/i, label: 'Pushing container image' },
  ];
  for (const { pattern, label } of deployPatterns) {
    if (pattern.test(lower)) {
      return {
        kind: 'deploying',
        headline: label,
        target,
      };
    }
  }

  return {
    kind: 'shell_executing',
    headline: `Executing ${ truncateEnd(compact, 34) }`,
    target,
  };
}

// ---------------------------------------------------------------------------
// Phase Normalization
// ---------------------------------------------------------------------------

export function resolveExecutionPhase(
  kind: GranularActivityKind,
  toolPhase?: string | null,
  chatStatus?: string | null,
  agentStatus?: string | null,
): ExecutionPhase {
  if (kind === 'blocked_error' || kind === 'loop_warning') {
    return 'error';
  }
  if (kind === 'waiting_subagents' || kind === 'awaiting_approval' || kind === 'rate_limited') {
    return 'waiting';
  }
  if (kind === 'idle') {
    return 'waiting';
  }

  const p = (toolPhase ?? '').toLowerCase().trim();
  if (p) {
    if (p === 'error' || p === 'failed' || p === 'aborted' || p === 'timeout') {
      return 'error';
    }
    if (p === 'start' || p === 'starting' || p === 'init' || p === 'queued' || p === 'spawn' || p === 'spawning') {
      return 'starting';
    }
    if (p === 'streaming' || p === 'delta' || p === 'partial') {
      return 'streaming';
    }
    if (p === 'waiting' || p === 'pending' || p === 'blocked' || p === 'approval') {
      return 'waiting';
    }
    if (p === 'completed' || p === 'complete' || p === 'done' || p === 'end' || p === 'ok' || p === 'success' || p === 'final') {
      return 'completed';
    }
  }

  if (chatStatus === 'delta' || agentStatus === 'streaming') {
    return 'streaming';
  }
  if (chatStatus === 'final') {
    return 'completed';
  }
  if (chatStatus === 'error' || chatStatus === 'aborted' || agentStatus === 'error') {
    return 'error';
  }

  return 'running';
}

// ---------------------------------------------------------------------------
// Tool Name Matchers
// ---------------------------------------------------------------------------

const CODE_EDIT_TOOLS = new Set([
  'edit',
  'edit_file',
  'multiedit',
  'multi_edit',
  'write',
  'write_file',
  'create',
  'create_file',
  'apply_patch',
  'patch_file',
  'str_replace',
  'str_replace_editor',
  'str_replace_based_edit_tool',
  'insert_text',
  'notebookedit',
  'notebook_edit',
  'delete_file',
  'rename_file',
]);

const CODE_READ_TOOLS = new Set([
  'read',
  'read_file',
  'view',
  'view_file',
  'cat',
  'open_file',
  'get_file_contents',
  'read_notebook',
  'lsp_hover',
  'lsp_gotodefinition',
  'lsp_definition',
]);

const CODE_SEARCH_TOOLS = new Set([
  'grep',
  'glob',
  'ripgrep',
  'rg',
  'search_code',
  'lexical_code_search',
  'semantic_code_search',
  'codebase_search',
  'find_files',
  'file_search',
  'ast_grep',
  'symbol_search',
  'lsp_find_references',
  'lsp_workspace_symbols',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'sh',
  'zsh',
  'powershell',
  'pwsh',
  'cmd',
  'exec',
  'execute_command',
  'run_command',
  'shell',
  'terminal',
  'run_in_terminal',
  'local_shell',
]);

const DELEGATION_TOOLS = new Set([
  'task',
  'dispatch_agent',
  'spawn_agent',
  'sessions_spawn',
  'create_session',
  'delegate',
  'delegate_task',
  'subagent',
  'run_subagent',
  'open_issue_session',
  'open_pr_session',
  'send_session_message',
  'write_agent',
  'relay_user_message',
  'run_dynamic_workflow',
]);

const SUBAGENT_WAIT_TOOLS = new Set([
  'read_agent',
  'wait_agent',
  'await_subagents',
  'sessions_wait',
  'collect_subagents',
]);

const PLANNING_TOOLS = new Set([
  'todowrite',
  'todo_write',
  'update_plan',
  'create_plan',
  'plan',
  'enter_plan_mode',
  'enterplanmode',
  'exit_plan_mode',
  'exitplanmode',
  'think',
  'sequential_thinking',
]);

const APPROVAL_TOOLS = new Set([
  'ask_user',
  'askuserquestion',
  'request_approval',
  'confirm_action',
  'elicitation',
]);

const WEB_TOOLS = new Set([
  'web_search',
  'websearch',
  'web_fetch',
  'webfetch',
  'fetch',
  'fetch_url',
  'http_get',
  'curl',
  'browser',
  'browser_navigate',
  'tavily_search',
  'brave_search',
  'exa_search',
  'perplexity_ask',
]);

function isRateLimitSignal(text: string | null | undefined): boolean {
  if (!text) return false;
  return /(?:\b429\b|rate[-_\s]?limit|too many requests|quota exceeded|throttl|overloaded_error|capacity exceeded)/i.test(
    text,
  );
}

function isRetrySignal(text: string | null | undefined): boolean {
  if (!text) return false;
  return /\b(?:retry|retrying|backoff|attempt\s*#?\d+|reconnecting)\b/i.test(text);
}

function isApprovalSignal(text: string | null | undefined): boolean {
  if (!text) return false;
  return /\b(?:awaiting[-_\s]?approval|pending[-_\s]?approval|needs[-_\s]?approval|permission[-_\s]?prompt|waiting[-_\s]?for[-_\s]?user)\b/i.test(
    text,
  );
}

// ---------------------------------------------------------------------------
// Core Semantic Intent Classifier
// ---------------------------------------------------------------------------

/**
 * Inspect raw session, tool, lifecycle, subagent, and context signals to determine
 * what an agent is *truly* doing right now.
 */
export function classifyExecutionIntent(input: ExecutionIntentInput): ExecutionIntent {
  const eventData = input.agentEventData ?? null;
  const rawToolName =
    input.toolName?.trim() ||
    pickFirstString(eventData, ['name', 'toolName', 'tool']) ||
    null;
  const rawToolPhase =
    input.toolPhase?.trim() ||
    pickFirstString(eventData, ['phase', 'status']) ||
    null;
  const agentStatus = input.agentStatus?.trim() ?? null;
  const chatStatus = input.chatStatus?.trim() ?? null;
  const subagentCount = Math.max(
    0,
    input.subagentCount ?? pickFirstNumber(eventData, ['subagentCount', 'childCount']) ?? 0,
  );
  const activeSubagentCount = Math.max(
    0,
    input.activeSubagentCount ??
      pickFirstNumber(eventData, ['activeSubagentCount', 'runningSubagents']) ??
      0,
  );
  const contextFillRatio =
    typeof input.contextFillRatio === 'number' && Number.isFinite(input.contextFillRatio)
      ? Math.max(0, Math.min(1, input.contextFillRatio))
      : null;

  const mcp = extractMcpInfo(rawToolName, eventData);
  const errorReason = extractErrorReason(eventData);
  const combinedDiagText = [errorReason, rawToolPhase, agentStatus, input.statusSummary]
    .filter(Boolean)
    .join(' ');

  // 1. Stuck-Loop Warning (highest anomaly visibility so operators notice spinning agents)
  const loopCount =
    input.loopCount ?? pickFirstNumber(eventData, ['loopCount', 'consecutiveFailures']) ?? 0;
  if (input.hasLoopAnomaly || loopCount >= 3 || eventData?.loopDetected === true) {
    const loopTarget =
      extractFilePathTarget(eventData) ??
      extractCommandTarget(eventData) ??
      rawToolName ??
      null;
    const countLabel = loopCount >= 3 ? ` (${loopCount}x)` : '';
    return {
      kind: 'loop_warning',
      headline: rawToolName
        ? `Loop warning · ${rawToolName}${countLabel}`
        : `Stuck execution loop detected${countLabel}`,
      target: loopTarget,
      mcpServer: mcp?.mcpServer ?? null,
      phase: 'error',
      legacyBehavior: GRANULAR_ACTIVITY_META.loop_warning.legacyBehavior,
      confidence: 'exact',
    };
  }

  // 2. Rate Limited (HTTP 429 / quota / provider backoff)
  if (
    agentStatus === 'rate_limited' ||
    rawToolPhase === 'rate_limited' ||
    isRateLimitSignal(combinedDiagText)
  ) {
    const providerTarget =
      pickFirstString(eventData, ['provider', 'model', 'retryAfter']) ?? errorReason;
    return {
      kind: 'rate_limited',
      headline: providerTarget ? `Rate limited · ${providerTarget}` : 'Rate limited — backing off',
      target: providerTarget,
      mcpServer: mcp?.mcpServer ?? null,
      phase: 'waiting',
      legacyBehavior: GRANULAR_ACTIVITY_META.rate_limited.legacyBehavior,
      confidence: 'exact',
    };
  }

  // 3. Explicit Retrying State
  const retryAttempt =
    input.retryAttempt ?? pickFirstNumber(eventData, ['retryAttempt', 'attempt', 'retryCount']) ?? 0;
  if (
    retryAttempt > 0 ||
    agentStatus === 'retrying' ||
    isRetrySignal(rawToolPhase) ||
    isRetrySignal(agentStatus)
  ) {
    const retryTarget =
      rawToolName ?? extractFilePathTarget(eventData) ?? extractCommandTarget(eventData);
    const attemptSuffix = retryAttempt > 0 ? ` (attempt #${retryAttempt})` : '';
    return {
      kind: 'retrying',
      headline: retryTarget
        ? `Retrying ${retryTarget}${attemptSuffix}`
        : `Retrying failed step${attemptSuffix}`,
      target: retryTarget,
      mcpServer: mcp?.mcpServer ?? null,
      phase: 'running',
      legacyBehavior: GRANULAR_ACTIVITY_META.retrying.legacyBehavior,
      confidence: 'exact',
    };
  }

  // 4. Hard Blocked / Error / Aborted States
  const isAborted =
    chatStatus === 'aborted' ||
    (Boolean(input.aborted) && !rawToolName && chatStatus !== 'delta' && agentStatus !== 'tool');
  const isError =
    chatStatus === 'error' ||
    agentStatus === 'error' ||
    rawToolPhase?.toLowerCase() === 'error' ||
    rawToolPhase?.toLowerCase() === 'failed';

  if (isAborted || isError) {
    const errTarget = errorReason ?? rawToolName ?? null;
    const legacyBehavior: AgentBehavior = isAborted ? 'dead' : 'panicking';
    return {
      kind: 'blocked_error',
      headline: isAborted
        ? errTarget
          ? `Run aborted · ${errTarget}`
          : 'Execution aborted'
        : errTarget
          ? `Blocked · ${errTarget}`
          : 'Blocked on execution error',
      target: errTarget,
      mcpServer: mcp?.mcpServer ?? null,
      phase: 'error',
      legacyBehavior,
      confidence: 'exact',
    };
  }

  // 5. Awaiting Human Approval / Input
  const normalizedTool = rawToolName?.toLowerCase() ?? '';
  if (
    APPROVAL_TOOLS.has(normalizedTool) ||
    isApprovalSignal(rawToolPhase) ||
    isApprovalSignal(agentStatus) ||
    eventData?.awaitingApproval === true
  ) {
    const approvalTarget =
      pickFirstString(eventData, ['question', 'prompt', 'permission', 'tool', 'target']) ??
      (APPROVAL_TOOLS.has(normalizedTool) ? null : rawToolName);
    return {
      kind: 'awaiting_approval',
      headline: approvalTarget
        ? `Awaiting approval · ${truncateEnd(approvalTarget, 36)}`
        : 'Waiting for user approval',
      target: approvalTarget ? truncateEnd(approvalTarget, 44) : null,
      mcpServer: mcp?.mcpServer ?? null,
      phase: 'waiting',
      legacyBehavior: GRANULAR_ACTIVITY_META.awaiting_approval.legacyBehavior,
      confidence: 'exact',
    };
  }

  // 6. Context Compaction (Lifecycle compact or critical context window pressure during lifecycle)
  const loweredPhase = rawToolPhase?.toLowerCase() ?? '';
  if (
    (agentStatus === 'lifecycle' &&
      (loweredPhase.includes('compact') ||
        loweredPhase.includes('compress') ||
        loweredPhase.includes('summariz') ||
        loweredPhase.includes('prune'))) ||
    normalizedTool.includes('compact_context') ||
    normalizedTool === 'compact' ||
    (contextFillRatio !== null &&
      contextFillRatio >= 0.92 &&
      (agentStatus === 'lifecycle' || (!rawToolName && chatStatus !== 'delta' && chatStatus !== 'final')))
  ) {
    const pctText =
      contextFillRatio !== null ? `${Math.round(contextFillRatio * 100)}% context` : null;
    return {
      kind: 'context_compacting',
      headline: pctText ? `Compacting context (${pctText})` : 'Compacting conversation context',
      target: pctText,
      mcpServer: null,
      phase: resolveExecutionPhase('context_compacting', rawToolPhase, chatStatus, agentStatus),
      legacyBehavior:
        contextFillRatio !== null && contextFillRatio >= 0.85 ? 'overloaded' : 'thinking',
      confidence:
        agentStatus === 'lifecycle' || normalizedTool.includes('compact') ? 'exact' : 'inferred',
    };
  }

  // 7. Active Tool Execution Classification
  if (rawToolName || agentStatus === 'tool' || mcp) {
    // 7a. MCP Server Tool Call
    if (mcp) {
      const argTarget =
        extractFilePathTarget(eventData) ??
        extractSearchTarget(eventData) ??
        pickFirstString(eventData, ['url', 'repo', 'issue', 'pr']) ??
        mcp.mcpTool;
      return {
        kind: 'mcp_calling',
        headline: `MCP ${mcp.mcpServer} · ${mcp.mcpTool}`,
        target: argTarget,
        mcpServer: mcp.mcpServer,
        phase: resolveExecutionPhase('mcp_calling', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.mcp_calling.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7b. Subagent Delegation vs Waiting tools
    if (SUBAGENT_WAIT_TOOLS.has(normalizedTool)) {
      const count = activeSubagentCount || subagentCount;
      const target =
        pickFirstString(eventData, ['agent_id', 'agentId', 'session_id', 'sessionId']) ??
        (count > 0 ? `${count} active subagent${count === 1 ? '' : 's'}` : 'subagent');
      return {
        kind: 'waiting_subagents',
        headline:
          count > 0
            ? `Waiting on ${count} active subagent${count === 1 ? '' : 's'}`
            : `Waiting on ${target}`,
        target,
        mcpServer: null,
        phase: 'waiting',
        legacyBehavior: GRANULAR_ACTIVITY_META.waiting_subagents.legacyBehavior,
        confidence: 'exact',
      };
    }

    if (
      DELEGATION_TOOLS.has(normalizedTool) ||
      normalizedTool.includes('subagent') ||
      normalizedTool.includes('spawn') ||
      normalizedTool.includes('delegate')
    ) {
      const delegateTarget =
        pickFirstString(eventData, [
          'name',
          'agent_type',
          'agentType',
          'description',
          'session_id',
          'target',
        ]) ?? (subagentCount > 0 ? `${subagentCount} subagent${subagentCount === 1 ? '' : 's'}` : rawToolName);
      const cleanDelegateTarget =
        delegateTarget && delegateTarget !== rawToolName
          ? truncateEnd(delegateTarget, 38)
          : subagentCount > 0
            ? `${subagentCount} subagent${subagentCount === 1 ? '' : 's'}`
            : null;
      return {
        kind: 'delegating',
        headline: cleanDelegateTarget
          ? `Delegating · ${cleanDelegateTarget}`
          : 'Delegating to subagent',
        target: cleanDelegateTarget ?? rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('delegating', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.delegating.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7c. Planning / Todo / Architecture tools
    if (
      PLANNING_TOOLS.has(normalizedTool) ||
      (normalizedTool === 'sql' &&
        /\btodos?\b/i.test(pickFirstString(eventData, ['query', 'description']) ?? ''))
    ) {
      const planTarget = pickFirstString(eventData, ['description', 'title', 'target']);
      return {
        kind: 'planning',
        headline: planTarget ? `Planning · ${truncateEnd(planTarget, 36)}` : 'Updating execution plan',
        target: planTarget ? truncateEnd(planTarget, 44) : rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('planning', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.planning.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7d. Code Editing
    if (
      CODE_EDIT_TOOLS.has(normalizedTool) ||
      normalizedTool.includes('edit') ||
      normalizedTool.includes('patch') ||
      normalizedTool.includes('write') ||
      normalizedTool.includes('replace')
    ) {
      const filePath = extractFilePathTarget(eventData);
      return {
        kind: 'code_editing',
        headline: filePath ? `Editing ${filePath}` : `Editing via ${rawToolName ?? 'editor'}`,
        target: filePath ?? rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('code_editing', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.code_editing.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7e. Code Searching
    if (
      CODE_SEARCH_TOOLS.has(normalizedTool) ||
      normalizedTool.includes('grep') ||
      normalizedTool.includes('glob') ||
      normalizedTool.includes('code_search') ||
      normalizedTool.includes('find_file')
    ) {
      const query = extractSearchTarget(eventData);
      return {
        kind: 'code_searching',
        headline: query ? `Searching ${query}` : 'Searching codebase',
        target: query ?? rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('code_searching', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.code_searching.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7f. Web Research (check before generic `read`/`fetch` so `web_fetch`/`web_search` stay web_researching)
    if (
      WEB_TOOLS.has(normalizedTool) ||
      normalizedTool.startsWith('web_') ||
      normalizedTool.startsWith('browser') ||
      normalizedTool.includes('search_web')
    ) {
      const rawUrl = pickFirstString(eventData, ['url', 'href', 'endpoint']);
      const rawQuery = pickFirstString(eventData, ['query', 'q', 'prompt', 'target']);
      const webTarget = rawUrl
        ? formatCompactUrl(rawUrl)
        : rawQuery
          ? truncateEnd(rawQuery, 40)
          : rawToolName;
      return {
        kind: 'web_researching',
        headline: webTarget && webTarget !== rawToolName
          ? `Researching ${webTarget}`
          : 'Researching on the web',
        target: webTarget,
        mcpServer: null,
        phase: resolveExecutionPhase('web_researching', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.web_researching.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7g. Code Reading
    if (
      CODE_READ_TOOLS.has(normalizedTool) ||
      normalizedTool.includes('read') ||
      normalizedTool.includes('view')
    ) {
      const filePath = extractFilePathTarget(eventData);
      return {
        kind: 'code_reading',
        headline: filePath ? `Reading ${filePath}` : 'Reading source file',
        target: filePath ?? rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('code_reading', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.code_reading.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7h. Dedicated Test / Build / Deploy tools
    if (
      normalizedTool.includes('vitest') ||
      normalizedTool.includes('jest') ||
      normalizedTool.includes('pytest') ||
      normalizedTool === 'test' ||
      normalizedTool.startsWith('test_') ||
      normalizedTool.endsWith('_test')
    ) {
      const cmdOrTarget = extractCommandTarget(eventData) ?? extractFilePathTarget(eventData);
      const suiteLabel = normalizedTool.includes('vitest')
        ? 'vitest suite'
        : normalizedTool.includes('jest')
          ? 'jest suite'
          : normalizedTool.includes('pytest')
            ? 'pytest suite'
            : cmdOrTarget ?? 'test suite';
      return {
        kind: 'testing',
        headline: `Running ${suiteLabel}`,
        target: cmdOrTarget ?? rawToolName,
        mcpServer: null,
        phase: resolveExecutionPhase('testing', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.testing.legacyBehavior,
        confidence: 'exact',
      };
    }

    if (
      normalizedTool === 'build' ||
      normalizedTool.startsWith('build_') ||
      normalizedTool.endsWith('_build') ||
      normalizedTool === 'tsc' ||
      normalizedTool === 'typecheck'
    ) {
      const buildTarget = extractCommandTarget(eventData) ?? rawToolName;
      return {
        kind: 'building',
        headline: buildTarget && buildTarget !== rawToolName ? `Building ${buildTarget}` : 'Building project',
        target: buildTarget,
        mcpServer: null,
        phase: resolveExecutionPhase('building', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.building.legacyBehavior,
        confidence: 'exact',
      };
    }

    if (
      normalizedTool.includes('deploy') ||
      normalizedTool.includes('publish') ||
      normalizedTool.includes('release')
    ) {
      const deployTarget =
        pickFirstString(eventData, ['environment', 'env', 'target', 'service']) ??
        extractCommandTarget(eventData) ??
        rawToolName;
      return {
        kind: 'deploying',
        headline:
          deployTarget && deployTarget !== rawToolName
            ? `Deploying ${deployTarget}`
            : 'Deploying release',
        target: deployTarget,
        mcpServer: null,
        phase: resolveExecutionPhase('deploying', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.deploying.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7i. Shell Command Execution (with smart sub-classification for tests/builds/deploys)
    const rawCommand = pickFirstString(eventData, ['command', 'cmd', 'script', 'commandLine']);
    if (SHELL_TOOLS.has(normalizedTool) || rawCommand) {
      if (rawCommand) {
        const classified = classifyShellCommand(rawCommand);
        return {
          kind: classified.kind,
          headline: classified.headline,
          target: classified.target,
          mcpServer: null,
          phase: resolveExecutionPhase(classified.kind, rawToolPhase, chatStatus, agentStatus),
          legacyBehavior: GRANULAR_ACTIVITY_META[classified.kind].legacyBehavior,
          confidence: 'exact',
        };
      }
      return {
        kind: 'shell_executing',
        headline: `Running ${rawToolName ?? 'shell'} command`,
        target: rawToolName ?? 'shell',
        mcpServer: null,
        phase: resolveExecutionPhase('shell_executing', rawToolPhase, chatStatus, agentStatus),
        legacyBehavior: GRANULAR_ACTIVITY_META.shell_executing.legacyBehavior,
        confidence: 'exact',
      };
    }

    // 7j. Generic unknown tool fallback
    return {
      kind: 'shell_executing',
      headline: rawToolName ? `Running ${rawToolName}` : 'Executing tool',
      target: extractFilePathTarget(eventData) ?? rawToolName,
      mcpServer: null,
      phase: resolveExecutionPhase('shell_executing', rawToolPhase, chatStatus, agentStatus),
      legacyBehavior: 'working',
      confidence: rawToolName ? 'exact' : 'inferred',
    };
  }

  // 8. Lifecycle Transitions (spawn, prepare, planning, handoff)
  if (agentStatus === 'lifecycle') {
    if (loweredPhase.includes('spawn') || loweredPhase.includes('delegate') || loweredPhase.includes('fork')) {
      const target =
        activeSubagentCount > 0
          ? `${activeSubagentCount} subagent${activeSubagentCount === 1 ? '' : 's'}`
          : null;
      return {
        kind: 'delegating',
        headline: target ? `Spawning ${target}` : 'Spawning child session',
        target,
        mcpServer: null,
        phase: 'starting',
        legacyBehavior: 'receiving_task',
        confidence: 'exact',
      };
    }
    if (loweredPhase.includes('start') || loweredPhase.includes('prepare') || loweredPhase.includes('plan')) {
      return {
        kind: 'planning',
        headline: input.isSubagent ? 'Initializing subagent task' : 'Planning next turn',
        target: rawToolPhase ?? null,
        mcpServer: null,
        phase: loweredPhase.includes('start') ? 'starting' : 'running',
        legacyBehavior: loweredPhase.includes('start') ? 'receiving_task' : 'thinking',
        confidence: 'exact',
      };
    }
  }

  // 9. Explicit Reasoning / Planning Stream
  const assistantEventType = pickFirstString(eventData, ['type'])?.toLowerCase() ?? '';
  if (
    agentStatus === 'thinking' ||
    agentStatus === 'planning' ||
    assistantEventType === 'thinking' ||
    assistantEventType === 'reasoning'
  ) {
    return {
      kind: 'planning',
      headline: 'Reasoning through execution plan',
      target: null,
      mcpServer: null,
      phase: chatStatus === 'delta' ? 'streaming' : 'running',
      legacyBehavior: 'thinking',
      confidence: 'exact',
    };
  }

  // 10. Synthesizing vs Streaming / Reporting Assistant Output
  if (agentStatus === 'synthesizing' || loweredPhase.includes('synthesiz')) {
    const subLabel =
      subagentCount > 0 ? `${subagentCount} subagent${subagentCount === 1 ? '' : 's'}` : null;
    return {
      kind: 'synthesizing',
      headline: subLabel ? `Synthesizing ${subLabel}` : 'Synthesizing multi-agent findings',
      target: subLabel,
      mcpServer: null,
      phase: chatStatus === 'delta' ? 'streaming' : 'running',
      legacyBehavior: 'thinking',
      confidence: 'exact',
    };
  }

  if (chatStatus === 'delta' || (agentStatus === 'assistant' && chatStatus !== 'final')) {
    if (subagentCount > 0 && activeSubagentCount === 0) {
      const subLabel = `${subagentCount} subagent${subagentCount === 1 ? '' : 's'}`;
      return {
        kind: 'synthesizing',
        headline: `Synthesizing findings from ${subLabel}`,
        target: subLabel,
        mcpServer: null,
        phase: 'streaming',
        legacyBehavior: 'thinking',
        confidence: 'inferred',
      };
    }
    return {
      kind: 'reporting',
      headline: input.isSubagent ? 'Streaming subagent report' : 'Streaming response',
      target: null,
      mcpServer: null,
      phase: 'streaming',
      legacyBehavior: 'working',
      confidence: 'exact',
    };
  }

  // 11. Coordinator Waiting on Active Subagents
  if (activeSubagentCount > 0) {
    const label = `${activeSubagentCount} active subagent${activeSubagentCount === 1 ? '' : 's'}`;
    return {
      kind: 'waiting_subagents',
      headline: `Waiting on ${label}`,
      target: label,
      mcpServer: null,
      phase: 'waiting',
      legacyBehavior: 'meeting',
      confidence: 'exact',
    };
  }

  // 12. Completed Final Turn -> Reporting
  if (chatStatus === 'final') {
    return {
      kind: 'reporting',
      headline: input.isSubagent ? 'Reported back to coordinator' : 'Response delivered',
      target: null,
      mcpServer: null,
      phase: 'completed',
      legacyBehavior: 'reporting',
      confidence: 'exact',
    };
  }

  // 13. Fallback Heuristic Inference from statusSummary / preview if agentStatus indicates activity
  if (agentStatus && agentStatus !== 'idle' && agentStatus !== 'assistant') {
    return {
      kind: 'planning',
      headline: input.statusSummary
        ? truncateEnd(input.statusSummary, 44)
        : `Active (${agentStatus})`,
      target: null,
      mcpServer: null,
      phase: 'running',
      legacyBehavior: 'working',
      confidence: 'inferred',
    };
  }

  // 14. Default Idle
  return {
    kind: 'idle',
    headline: input.isSubagent ? 'Subagent idle' : 'Standing by',
    target: null,
    mcpServer: null,
    phase: 'waiting',
    legacyBehavior: 'idle',
    confidence: 'inferred',
  };
}

// ---------------------------------------------------------------------------
// Convenience Adapters for GatewaySessionInfo & Dashboard Agent State
// ---------------------------------------------------------------------------

/**
 * Classify a `GatewaySessionInfo` payload directly, computing `activeSubagentCount`
 * and `contextFillRatio` automatically from sibling sessions when provided.
 */
export function classifyGatewaySessionIntent(
  session: GatewaySessionInfo,
  allSessions?: readonly GatewaySessionInfo[],
  overrides?: Partial<ExecutionIntentInput>,
): ExecutionIntent {
  const childIds = session.childSessionIds ?? [];
  let activeSubagentCount = 0;
  if (allSessions && childIds.length > 0) {
    const childSet = new Set(childIds);
    activeSubagentCount = allSessions.filter((s) => childSet.has(s.id) && s.isActive).length;
  }

  const contextFillRatio =
    session.contextTokens > 0 && session.totalTokens > 0
      ? Math.min(1, session.totalTokens / session.contextTokens)
      : null;

  return classifyExecutionIntent({
    toolName: session.currentToolName ?? null,
    toolPhase: session.currentToolPhase ?? null,
    agentStatus: session.agentStatus ?? null,
    chatStatus: session.chatStatus ?? null,
    agentEventData: session.agentEventData ?? null,
    isSubagent: session.isSubagent,
    subagentCount: childIds.length,
    activeSubagentCount,
    contextFillRatio,
    aborted: session.aborted,
    statusSummary: session.statusSummary ?? null,
    lastMessagePreview: session.lastMessagePreview ?? null,
    ...overrides,
  });
}

/**
 * Classify an `AgentConfig` + `AgentDashboardState` pair in the UI layer.
 */
export function classifyDashboardAgentIntent(
  agent: AgentConfig,
  state: AgentDashboardState | undefined,
  activeSubagentCount = 0,
  overrides?: Partial<ExecutionIntentInput>,
): ExecutionIntent {
  if (!state) {
    return classifyExecutionIntent({
      isSubagent: Boolean(agent.isSubagent),
      subagentCount: agent.subagentIds?.length ?? 0,
      activeSubagentCount,
      ...overrides,
    });
  }

  const maxCtx = state.maxContextTokens ?? state.contextTokens ?? 0;
  const usedCtx = state.contextTokens && state.maxContextTokens ? state.contextTokens : state.totalTokens;
  const contextFillRatio = maxCtx > 0 && usedCtx > 0 ? Math.min(1, usedCtx / maxCtx) : null;

  return classifyExecutionIntent({
    toolName: state.toolName ?? null,
    toolPhase: state.toolPhase ?? null,
    agentStatus: state.streamType ?? null,
    isSubagent: Boolean(agent.isSubagent),
    subagentCount: agent.subagentIds?.length ?? 0,
    activeSubagentCount,
    contextFillRatio,
    aborted: state.behavior === 'dead',
    statusSummary: state.statusSummary ?? null,
    lastMessagePreview: state.lastMessagePreview ?? agent.lastMessagePreview ?? null,
    ...overrides,
  });
}

/** Format millisecond durations into crisp human-readable badges (`420ms`, `2.4s`, `1m 18s`). */
export function formatSpanDuration(durationMs: number): string {
  const safe = Math.max(0, Math.round(durationMs));
  if (safe < 1000) return `${safe}ms`;
  if (safe < 60_000) {
    const secs = safe / 1000;
    return secs < 10 ? `${secs.toFixed(1)}s` : `${Math.round(secs)}s`;
  }
  const mins = Math.floor(safe / 60_000);
  const secs = Math.round((safe % 60_000) / 1000);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}
