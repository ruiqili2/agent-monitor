// ============================================================================
// Universal Multi-Runtime Adapters, API Routes & UI Panel — Vitest Suite
// Uses strictly isolated temporary directories and synthetic JSONL fixtures.
// NEVER reads real user home files (~/.claude, ~/.copilot, ~/.codex, ~/.openclaw).
// ============================================================================

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

import {
  configureRuntimeAdapters,
  discoverAllRuntimes,
  discoverClaudeCodeSessions,
  discoverCodexSessions,
  discoverCopilotCliSessions,
  extractSafeProjectName,
  getWebhookTelemetryStore,
  linkSessionHierarchy,
  mapToolToBehavior,
  resetRuntimeAdaptersConfig,
  sanitizeShortIdentifier,
  WebhookTelemetryStore,
  type RuntimeSessionRecord,
} from '@/lib/runtime-adapters';
import { GET as getRuntimes, POST as postRuntimes } from '@/app/api/runtimes/route';
import {
  DELETE as deleteTelemetry,
  GET as getTelemetry,
  POST as postTelemetry,
} from '@/app/api/telemetry/ingest/route';
import RuntimeSourcesPanel from '@/components/runtimes/RuntimeSourcesPanel';

function writeJsonlFixture(
  filePath: string,
  records: Array<Record<string, unknown> | string>,
  mtimeMs?: number,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const lines = records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r)));
  writeFileSync(filePath, lines.join('\n') + '\n', 'utf-8');
  if (typeof mtimeMs === 'number') {
    const dt = new Date(mtimeMs);
    utimesSync(filePath, dt, dt);
  }
}

describe('Universal Multi-Runtime Adapters & Telemetry Ingest', () => {
  const fixedNow = new Date('2026-12-26T12:00:00.000Z').getTime();
  let tempRoot: string;
  let claudeDir: string;
  let copilotDir: string;
  let codexDir: string;

  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'CLAUDE_CODE_PROJECTS_DIR',
    'COPILOT_SESSION_STATE_DIR',
    'CODEX_SESSIONS_DIR',
    'AGENT_MONITOR_CLAUDE_OPT_IN',
    'AGENT_MONITOR_COPILOT_OPT_IN',
    'AGENT_MONITOR_CODEX_OPT_IN',
    'TELEMETRY_INGEST_TOKEN',
  ];

  beforeEach(() => {
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }

    tempRoot = mkdtempSync(join(tmpdir(), 'agent-monitor-runtimes-test-'));
    claudeDir = join(tempRoot, 'claude-projects');
    copilotDir = join(tempRoot, 'copilot-sessions');
    codexDir = join(tempRoot, 'codex-sessions');

    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(copilotDir, { recursive: true });
    mkdirSync(codexDir, { recursive: true });

    // Point all default directory resolvers to isolated temp fixtures so no real home dir is ever checked
    process.env.CLAUDE_CODE_PROJECTS_DIR = claudeDir;
    process.env.COPILOT_SESSION_STATE_DIR = copilotDir;
    process.env.CODEX_SESSIONS_DIR = codexDir;

    resetRuntimeAdaptersConfig();
    getWebhookTelemetryStore().clear();

    configureRuntimeAdapters({
      pathOverrides: {
        'claude-code': claudeDir,
        'copilot-cli': copilotDir,
        codex: codexDir,
      },
      openclawResolver: async () => ({
        source: 'openclaw',
        available: false,
        enabled: true,
        detectedPath: null,
        sessions: [],
      }),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetRuntimeAdaptersConfig();
    getWebhookTelemetryStore().clear();

    for (const k of envKeys) {
      if (savedEnv[k] === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = savedEnv[k];
      }
    }

    rmSync(tempRoot, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // 1. Normalization & Hierarchy Utilities
  // -------------------------------------------------------------------------

  it('1. strips usernames from Windows and POSIX paths and redacts secret tokens', () => {
    expect(extractSafeProjectName('C:\\Users\\alice\\repos\\agent-monitor')).toBe(
      'agent-monitor',
    );
    expect(extractSafeProjectName('/Users/bob/work/multi-agent-hub/')).toBe(
      'multi-agent-hub',
    );
    expect(
      sanitizeShortIdentifier('token sk-1234567890abcdef and alice@example.com', 80),
    ).toBe('token [redacted] and [redacted]');
  });

  it('2. maps tool names and command hints to accurate AgentBehavior states', () => {
    expect(mapToolToBehavior('Read')).toBe('researching');
    expect(mapToolToBehavior('Grep')).toBe('researching');
    expect(mapToolToBehavior('web_search')).toBe('researching');
    expect(mapToolToBehavior('Task')).toBe('meeting');
    expect(mapToolToBehavior('Edit')).toBe('working');
    expect(mapToolToBehavior('Bash', 'npx vitest run')).toBe('debugging');
    expect(mapToolToBehavior('Bash', 'vercel deploy --prod')).toBe('deploying');
  });

  it('3. resolves multi-level parent/child/grandchild hierarchy and guards against cycles', () => {
    const makeStub = (
      id: string,
      parentSessionId: string | null,
    ): RuntimeSessionRecord => ({
      id,
      key: id,
      name: id,
      model: 'gpt-5',
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
      contextTokens: 15,
      channel: 'webhook',
      behavior: 'working',
      parentSessionId,
      parentSessionKey: parentSessionId,
      rootSessionId: null,
      childSessionIds: [],
      depth: 0,
      isActive: true,
      isSubagent: Boolean(parentSessionId),
      lastActivity: fixedNow,
      updatedAt: fixedNow,
      aborted: false,
      runtimeSource: 'webhook',
    });

    const root = makeStub('root-1', null);
    const child = makeStub('child-1', 'root-1');
    const grandChild = makeStub('grand-1', 'child-1');
    const cycA = makeStub('cyc-a', 'cyc-b');
    const cycB = makeStub('cyc-b', 'cyc-a');

    const linked = linkSessionHierarchy([root, child, grandChild, cycA, cycB]);
    const byId = new Map(linked.map((s) => [s.id, s]));

    expect(byId.get('root-1')?.depth).toBe(0);
    expect(byId.get('root-1')?.childSessionIds).toEqual(['child-1']);
    expect(byId.get('child-1')?.depth).toBe(1);
    expect(byId.get('child-1')?.rootSessionId).toBe('root-1');
    expect(byId.get('grand-1')?.depth).toBe(2);
    expect(byId.get('grand-1')?.rootSessionId).toBe('root-1');
    // Cycle terminates cleanly without infinite loop
    expect(byId.get('cyc-a')?.depth).toBeGreaterThanOrEqual(1);
  });

  // -------------------------------------------------------------------------
  // 2. Claude Code Adapter
  // -------------------------------------------------------------------------

  it('4. enforces opt-in before scanning default Claude Code directory', () => {
    writeJsonlFixture(join(claudeDir, 'proj', 'sess-1.jsonl'), [
      {
        type: 'user',
        sessionId: 'sess-1',
        timestamp: '2026-12-26T11:58:00.000Z',
        message: { role: 'user', content: [{ type: 'text', text: 'Private prompt' }] },
      },
    ]);

    const notOptedIn = discoverClaudeCodeSessions({ now: fixedNow });
    expect(notOptedIn.available).toBe(true);
    expect(notOptedIn.enabled).toBe(false);
    expect(notOptedIn.sessions).toHaveLength(0);
  });

  it('5. parses Claude Code main session, sidechain subagent, active tool, and cache usage while stripping raw prompt prose', () => {
    const mainFile = join(claudeDir, '-Users-dev-agent-monitor', 'sess-main.jsonl');
    const subFile = join(
      claudeDir,
      '-Users-dev-agent-monitor',
      'sess-main',
      'subagents',
      'agent-a1b2c3.jsonl',
    );

    writeJsonlFixture(
      mainFile,
      [
        {
          type: 'user',
          isSidechain: false,
          sessionId: 'sess-main',
          cwd: '/Users/dev/repos/agent-monitor',
          gitBranch: 'feat/adapters',
          timestamp: '2026-12-26T11:58:00.000Z',
          message: {
            role: 'user',
            content: [{ type: 'text', text: 'SUPER SECRET USER PROMPT PROSE DO NOT LEAK' }],
          },
        },
        // Two streaming chunks sharing message.id msg_01 to verify deduplication
        {
          type: 'assistant',
          isSidechain: false,
          sessionId: 'sess-main',
          timestamp: '2026-12-26T11:58:10.000Z',
          message: {
            id: 'msg_01',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            stop_reason: null,
            content: [{ type: 'thinking', thinking: 'Internal chain of thought' }],
            usage: {
              input_tokens: 150,
              output_tokens: 40,
              cache_read_input_tokens: 1200,
              cache_creation_input_tokens: 300,
            },
          },
        },
        {
          type: 'assistant',
          isSidechain: false,
          sessionId: 'sess-main',
          timestamp: '2026-12-26T11:59:00.000Z',
          message: {
            id: 'msg_01',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            stop_reason: 'tool_use',
            content: [
              {
                type: 'tool_use',
                id: 'toolu_task_1',
                name: 'Task',
                input: { description: 'Spawn subagent' },
              },
            ],
            usage: {
              input_tokens: 150,
              output_tokens: 95,
              cache_read_input_tokens: 1200,
              cache_creation_input_tokens: 300,
            },
          },
        },
      ],
      fixedNow - 60_000,
    );

    writeJsonlFixture(
      subFile,
      [
        {
          type: 'assistant',
          isSidechain: true,
          sessionId: 'sess-main',
          agentId: 'a1b2c3',
          cwd: '/Users/dev/repos/agent-monitor',
          timestamp: '2026-12-26T11:59:20.000Z',
          message: {
            id: 'msg_sub_01',
            role: 'assistant',
            model: 'claude-haiku-4-5-20251001',
            stop_reason: 'tool_use',
            content: [
              { type: 'tool_use', id: 'toolu_grep_1', name: 'Grep', input: { pattern: 'foo' } },
            ],
            usage: {
              input_tokens: 80,
              output_tokens: 30,
              cache_read_input_tokens: 420,
            },
          },
        },
      ],
      fixedNow - 30_000,
    );

    const res = discoverClaudeCodeSessions({ baseDir: claudeDir, now: fixedNow });
    expect(res.available).toBe(true);
    expect(res.sessions).toHaveLength(2);

    const main = res.sessions.find((s) => !s.isSubagent)!;
    const sub = res.sessions.find((s) => s.isSubagent)!;

    expect(main.id).toBe('claude:sess-main');
    expect(main.model).toBe('claude-sonnet-4-20250514');
    expect(main.modelProvider).toBe('anthropic');
    // Deduplicated msg_01: input = 150 + 1200 + 300 = 1650, output = 95
    expect(main.inputTokens).toBe(1650);
    expect(main.outputTokens).toBe(95);
    expect(main.totalTokens).toBe(1745);
    expect(main.cacheReadTokens).toBe(1200);
    expect(main.currentToolName).toBe('Task');
    expect(main.behavior).toBe('meeting');
    expect(main.childSessionIds).toContain(sub.id);

    // Ensure zero raw user prose leaked
    expect(main.lastMessagePreview).not.toContain('SUPER SECRET');
    expect(main.derivedTitle).not.toContain('SUPER SECRET');
    expect(main.lastMessagePreview).toContain('Claude Code');

    expect(sub.parentSessionId).toBe('claude:sess-main');
    expect(sub.rootSessionId).toBe('claude:sess-main');
    expect(sub.depth).toBe(1);
    expect(sub.currentToolName).toBe('Grep');
    expect(sub.behavior).toBe('researching');
    expect(sub.totalTokens).toBe(530);
  });

  it('6. clears active tool when Claude Code tool_result and end_turn complete, and skips files > 24h old', () => {
    const completedFile = join(claudeDir, 'proj', 'sess-done.jsonl');
    const staleFile = join(claudeDir, 'proj', 'sess-old.jsonl');

    writeJsonlFixture(
      completedFile,
      [
        'not-valid-json-line-gracefully-ignored',
        {
          type: 'assistant',
          sessionId: 'sess-done',
          timestamp: '2026-12-26T11:40:00.000Z',
          message: {
            id: 'm1',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            stop_reason: 'tool_use',
            content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: {} }],
            usage: { input_tokens: 100, output_tokens: 20 },
          },
        },
        {
          type: 'user',
          sessionId: 'sess-done',
          timestamp: '2026-12-26T11:40:05.000Z',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
          },
        },
        {
          type: 'assistant',
          sessionId: 'sess-done',
          timestamp: '2026-12-26T11:40:10.000Z',
          message: {
            id: 'm2',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Done!' }],
            usage: { input_tokens: 120, output_tokens: 15 },
          },
        },
      ],
      fixedNow - 19 * 60_000,
    );

    // 30 hours old -> excluded by <= 24h cap
    writeJsonlFixture(
      staleFile,
      [
        {
          type: 'user',
          sessionId: 'sess-old',
          timestamp: '2026-12-25T04:00:00.000Z',
          message: { role: 'user', content: [] },
        },
      ],
      fixedNow - 30 * 3600_000,
    );

    const res = discoverClaudeCodeSessions({ baseDir: claudeDir, now: fixedNow });
    expect(res.sessions).toHaveLength(1);
    expect(res.sessions[0].id).toBe('claude:sess-done');
    expect(res.sessions[0].currentToolName).toBeNull();
    expect(res.sessions[0].behavior).toBe('idle');
    expect(res.sessions[0].isActive).toBe(false);
    expect(res.sessions[0].totalTokens).toBe(255);
  });

  // -------------------------------------------------------------------------
  // 3. GitHub Copilot CLI Adapter
  // -------------------------------------------------------------------------

  it('7. parses Copilot CLI events.jsonl with inline background subagent and active tools', () => {
    const eventsPath = join(copilotDir, 'cp-main-001', 'events.jsonl');
    writeJsonlFixture(
      eventsPath,
      [
        {
          type: 'session.start',
          timestamp: '2026-12-26T11:57:00.000Z',
          data: {
            sessionId: 'cp-main-001',
            selectedModel: 'claude-sonnet-4.5',
            context: {
              cwd: 'C:\\Users\\ruiqili\\code\\agent-monitor',
              branch: 'main',
            },
          },
        },
        {
          type: 'user.message',
          timestamp: '2026-12-26T11:57:05.000Z',
          data: { content: 'Sensitive user message should never appear in preview' },
        },
        {
          type: 'tool.execution_start',
          timestamp: '2026-12-26T11:57:10.000Z',
          data: { toolCallId: 'call-1', toolName: 'view' },
        },
        {
          type: 'tool.execution_complete',
          timestamp: '2026-12-26T11:57:12.000Z',
          data: { toolCallId: 'call-1', toolName: 'view', success: true },
        },
        {
          type: 'assistant.usage',
          timestamp: '2026-12-26T11:58:00.000Z',
          data: {
            model: 'claude-sonnet-4.5',
            inputTokens: 2000,
            outputTokens: 450,
            cacheReadTokens: 3000,
          },
        },
        {
          type: 'tool.execution_start',
          timestamp: '2026-12-26T11:59:10.000Z',
          data: { toolCallId: 'call-2', toolName: 'edit' },
        },
        // Inline subagent stream in the same events.jsonl
        {
          type: 'subagent.started',
          timestamp: '2026-12-26T11:59:15.000Z',
          data: {
            agentId: 'explore-sub-1',
            agentDisplayName: 'Explore',
            model: 'gpt-5-mini',
          },
        },
        {
          type: 'tool.execution_start',
          timestamp: '2026-12-26T11:59:20.000Z',
          data: {
            agentId: 'explore-sub-1',
            toolCallId: 'sub-call-1',
            toolName: 'grep',
          },
        },
        {
          type: 'assistant.usage',
          timestamp: '2026-12-26T11:59:25.000Z',
          data: {
            agentId: 'explore-sub-1',
            inputTokens: 600,
            outputTokens: 120,
          },
        },
      ],
      fixedNow - 20_000,
    );

    const res = discoverCopilotCliSessions({ baseDir: copilotDir, now: fixedNow });
    expect(res.available).toBe(true);
    expect(res.sessions).toHaveLength(2);

    const main = res.sessions.find((s) => !s.isSubagent)!;
    const sub = res.sessions.find((s) => s.isSubagent)!;

    expect(main.id).toBe('copilot:cp-main-001');
    expect(main.projectName).toBe('agent-monitor');
    expect(main.currentToolName).toBe('edit');
    expect(main.behavior).toBe('working');
    expect(main.inputTokens).toBe(5000); // 2000 + 3000 cacheRead
    expect(main.outputTokens).toBe(450);
    expect(main.totalTokens).toBe(5450);
    expect(main.lastMessagePreview).not.toContain('Sensitive user message');
    expect(main.childSessionIds).toContain(sub.id);

    expect(sub.parentSessionId).toBe('copilot:cp-main-001');
    expect(sub.currentToolName).toBe('grep');
    expect(sub.behavior).toBe('researching');
    expect(sub.model).toBe('gpt-5-mini');
    expect(sub.totalTokens).toBe(720);
  });

  it('8. links separate Copilot CLI child session directory via parentSessionId and handles abort', () => {
    writeJsonlFixture(
      join(copilotDir, 'parent-uuid', 'events.jsonl'),
      [
        {
          type: 'session.start',
          timestamp: '2026-12-26T11:50:00.000Z',
          data: { sessionId: 'parent-uuid', selectedModel: 'gpt-5' },
        },
        {
          type: 'assistant.message',
          timestamp: '2026-12-26T11:51:00.000Z',
          data: { content: 'Coordinating' },
        },
      ],
      fixedNow - 120_000,
    );

    writeJsonlFixture(
      join(copilotDir, 'child-uuid', 'events.jsonl'),
      [
        {
          type: 'session.start',
          timestamp: '2026-12-26T11:55:00.000Z',
          data: {
            sessionId: 'child-uuid',
            parentSessionId: 'parent-uuid',
            agentId: 'worker-a',
            selectedModel: 'gpt-5',
          },
        },
        {
          type: 'abort',
          timestamp: '2026-12-26T11:56:00.000Z',
          data: {},
        },
      ],
      fixedNow - 60_000,
    );

    const res = discoverCopilotCliSessions({ baseDir: copilotDir, now: fixedNow });
    expect(res.sessions).toHaveLength(2);
    const parent = res.sessions.find((s) => s.id === 'copilot:parent-uuid')!;
    const child = res.sessions.find((s) => s.id === 'copilot:child-uuid')!;

    expect(child.isSubagent).toBe(true);
    expect(child.parentSessionId).toBe('copilot:parent-uuid');
    expect(child.aborted).toBe(true);
    expect(child.behavior).toBe('dead');
    expect(parent.childSessionIds).toContain('copilot:child-uuid');
  });

  // -------------------------------------------------------------------------
  // 4. OpenAI Codex CLI Adapter
  // -------------------------------------------------------------------------

  it('9. parses Codex rollout JSONL with cumulative token_count, active shell call, and subagent thread_spawn', () => {
    const parentRollout = join(
      codexDir,
      '2026',
      '12',
      '26',
      'rollout-2026-12-26T11-55-00-11111111-2222-3333-4444-555555555555.jsonl',
    );
    const childRollout = join(
      codexDir,
      '2026',
      '12',
      '26',
      'rollout-2026-12-26T11-58-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl',
    );

    writeJsonlFixture(
      parentRollout,
      [
        {
          timestamp: '2026-12-26T11:55:00.000Z',
          type: 'session_meta',
          payload: {
            id: 'codex-parent-1',
            cwd: '/workspace/agent-monitor',
            model: 'gpt-5.3-codex',
            model_provider: 'openai',
            git: { branch: 'feat/codex' },
          },
        },
        {
          timestamp: '2026-12-26T11:56:00.000Z',
          type: 'turn_context',
          payload: { model: 'gpt-5.3-codex', effort: 'high' },
        },
        {
          timestamp: '2026-12-26T11:56:10.000Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 4000,
                cached_input_tokens: 1500,
                output_tokens: 600,
              },
              model_context_window: 200000,
            },
          },
        },
        // Cumulative update (should replace, NOT sum to 11000!)
        {
          timestamp: '2026-12-26T11:58:30.000Z',
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: {
              total_token_usage: {
                input_tokens: 7000,
                cached_input_tokens: 2500,
                output_tokens: 1100,
              },
              model_context_window: 200000,
            },
          },
        },
        {
          timestamp: '2026-12-26T11:59:10.000Z',
          type: 'response_item',
          payload: {
            type: 'function_call',
            call_id: 'call_patch_1',
            name: 'apply_patch',
          },
        },
      ],
      fixedNow - 30_000,
    );

    writeJsonlFixture(
      childRollout,
      [
        {
          timestamp: '2026-12-26T11:58:00.000Z',
          type: 'session_meta',
          payload: {
            id: 'codex-child-1',
            cwd: '/workspace/agent-monitor',
            model: 'gpt-5.3-codex',
            agent_role: 'verifier',
            source: {
              subagent: {
                thread_spawn: { parent_thread_id: 'codex-parent-1', depth: 1 },
              },
            },
          },
        },
        {
          timestamp: '2026-12-26T11:59:20.000Z',
          type: 'response_item',
          payload: {
            type: 'function_call',
            call_id: 'call_test_1',
            name: 'exec_command',
            arguments: '{"cmd":"npm test"}',
          },
        },
      ],
      fixedNow - 20_000,
    );

    const res = discoverCodexSessions({ baseDir: codexDir, now: fixedNow });
    expect(res.available).toBe(true);
    expect(res.sessions).toHaveLength(2);

    const parent = res.sessions.find((s) => s.id === 'codex:codex-parent-1')!;
    const child = res.sessions.find((s) => s.id === 'codex:codex-child-1')!;

    expect(parent.model).toBe('gpt-5.3-codex');
    expect(parent.reasoningLevel).toBe('high');
    expect(parent.inputTokens).toBe(7000);
    expect(parent.outputTokens).toBe(1100);
    expect(parent.totalTokens).toBe(8100);
    expect(parent.cacheReadTokens).toBe(2500);
    expect(parent.contextTokens).toBe(200000);
    expect(parent.currentToolName).toBe('apply_patch');
    expect(parent.behavior).toBe('working');
    expect(parent.childSessionIds).toContain('codex:codex-child-1');

    expect(child.isSubagent).toBe(true);
    expect(child.parentSessionId).toBe('codex:codex-parent-1');
    expect(child.currentToolName).toBe('exec_command');
    expect(child.behavior).toBe('debugging'); // command hint had "npm test"
  });

  it('10. closes Codex tool span on function_call_output and marks task_complete', () => {
    const rollout = join(codexDir, 'done.jsonl');
    writeJsonlFixture(
      rollout,
      [
        {
          timestamp: '2026-12-26T11:59:00.000Z',
          type: 'session_meta',
          payload: { id: 'codex-done', model: 'o4-mini' },
        },
        {
          timestamp: '2026-12-26T11:59:10.000Z',
          type: 'response_item',
          payload: { type: 'function_call', call_id: 'c1', name: 'shell' },
        },
        {
          timestamp: '2026-12-26T11:59:20.000Z',
          type: 'response_item',
          payload: { type: 'function_call_output', call_id: 'c1', output: 'exit 0' },
        },
        {
          timestamp: '2026-12-26T11:59:50.000Z',
          type: 'event_msg',
          payload: { type: 'task_complete' },
        },
      ],
      fixedNow - 10_000,
    );

    const res = discoverCodexSessions({ baseDir: codexDir, now: fixedNow });
    expect(res.sessions).toHaveLength(1);
    expect(res.sessions[0].currentToolName).toBeNull();
    expect(res.sessions[0].behavior).toBe('reporting');
  });

  // -------------------------------------------------------------------------
  // 5. Webhook Subagent Farm Store
  // -------------------------------------------------------------------------

  it('11. tracks parent/child remote subagent heartbeats, tool spans, and delta token counters', () => {
    const store = new WebhookTelemetryStore({ maxSessions: 10 });

    store.ingest(
      {
        sessionId: 'lg-root',
        name: 'LangGraph Supervisor',
        framework: 'langgraph',
        workflowId: 'wf-42',
        workflowName: 'code-audit',
        model: 'claude-sonnet-4-20250514',
        behavior: 'meeting',
        inputTokens: 1000,
        outputTokens: 200,
      },
      fixedNow - 5000,
    );

    store.ingest(
      {
        sessionId: 'lg-worker-1',
        parentSessionId: 'lg-root',
        name: 'Security Scanner',
        framework: 'langgraph',
        workflowId: 'wf-42',
        eventType: 'tool_start',
        toolName: 'grep_vulnerabilities',
        tokenMode: 'delta',
        inputTokens: 400,
        outputTokens: 80,
      },
      fixedNow - 3000,
    );

    // Second delta increment + tool completion
    store.ingest(
      {
        sessionId: 'lg-worker-1',
        eventType: 'tool_end',
        status: 'completed',
        tokenMode: 'delta',
        inputTokens: 250,
        outputTokens: 70,
      },
      fixedNow - 1000,
    );

    const sessions = store.getSessions({ now: fixedNow });
    expect(sessions).toHaveLength(2);

    const root = sessions.find((s) => s.id === 'webhook:lg-root')!;
    const worker = sessions.find((s) => s.id === 'webhook:lg-worker-1')!;

    expect(root.childSessionIds).toEqual(['webhook:lg-worker-1']);
    expect(worker.isSubagent).toBe(true);
    expect(worker.parentSessionId).toBe('webhook:lg-root');
    expect(worker.inputTokens).toBe(650);
    expect(worker.outputTokens).toBe(150);
    expect(worker.totalTokens).toBe(800);
    expect(worker.currentToolName).toBeNull();
    expect(worker.behavior).toBe('reporting');
  });

  it('12. enforces bounded maxSessions eviction and decays stale active workers to idle', () => {
    const store = new WebhookTelemetryStore({
      maxSessions: 2,
      staleActiveMs: 60_000,
      sessionTtlMs: 3600_000,
    });

    store.ingest({ sessionId: 's1', status: 'working' }, fixedNow - 120_000);
    store.ingest({ sessionId: 's2', status: 'working' }, fixedNow - 90_000);
    // Adding 3rd session evicts oldest ('s1')
    store.ingest({ sessionId: 's3', status: 'working' }, fixedNow - 10_000);

    const sessions = store.getSessions({ now: fixedNow });
    expect(sessions.map((s) => s.id)).toEqual(['webhook:s3', 'webhook:s2']);

    const s2 = sessions.find((s) => s.id === 'webhook:s2')!;
    const s3 = sessions.find((s) => s.id === 'webhook:s3')!;
    // s2 had no heartbeat for 90s (> staleActiveMs 60s) -> decayed to idle
    expect(s2.behavior).toBe('idle');
    expect(s2.isActive).toBe(false);
    // s3 is recent (10s) -> still working
    expect(s3.behavior).toBe('working');
    expect(s3.isActive).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 6. /api/telemetry/ingest Route Handlers
  // -------------------------------------------------------------------------

  it('13. POST / GET / DELETE /api/telemetry/ingest handles batch subagent ingest, filtering, and cleanup', async () => {
    const postReq = new Request('http://localhost:3000/api/telemetry/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            sessionId: 'crew-lead',
            name: 'Crew Lead',
            framework: 'crewai',
            workflowId: 'run-99',
            model: 'gpt-5',
            behavior: 'meeting',
            inputTokens: 2000,
            outputTokens: 500,
          },
          {
            sessionId: 'crew-researcher',
            parentSessionId: 'crew-lead',
            name: 'Crew Researcher',
            framework: 'crewai',
            workflowId: 'run-99',
            model: 'gpt-5-mini',
            eventType: 'tool_start',
            toolName: 'web_search',
            inputTokens: 900,
            outputTokens: 200,
          },
        ],
      }),
    });

    const postRes = await postTelemetry(postReq);
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();
    expect(postJson.ok).toBe(true);
    expect(postJson.ingested).toBe(2);
    expect(postJson.stats.totalSessions).toBe(2);
    expect(postJson.stats.subagentSessions).toBe(1);

    const getReq = new Request(
      'http://localhost:3000/api/telemetry/ingest?framework=crewai&includeEvents=1',
    );
    const getRes = await getTelemetry(getReq);
    const getJson = await getRes.json();
    expect(getJson.ok).toBe(true);
    expect(getJson.count).toBe(2);
    expect(getJson.recentEvents).toHaveLength(2);

    // Delete single subagent session
    const delSubReq = new Request(
      'http://localhost:3000/api/telemetry/ingest?sessionId=crew-researcher',
      { method: 'DELETE' },
    );
    const delSubRes = await deleteTelemetry(delSubReq);
    const delSubJson = await delSubRes.json();
    expect(delSubJson.removed).toBe(1);
    expect(delSubJson.remaining).toBe(1);

    // Clear remaining
    const delAllRes = await deleteTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest', { method: 'DELETE' }),
    );
    const delAllJson = await delAllRes.json();
    expect(delAllJson.removed).toBe(1);
    expect(delAllJson.remaining).toBe(0);
  });

  it('14. /api/telemetry/ingest validates malformed payloads (400) and optional bearer token (401)', async () => {
    const badJsonRes = await postTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest', {
        method: 'POST',
        body: '{bad-json',
      }),
    );
    expect(badJsonRes.status).toBe(400);

    const missingIdRes = await postTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'NoIdAgent' }),
      }),
    );
    expect(missingIdRes.status).toBe(400);

    process.env.TELEMETRY_INGEST_TOKEN = 'secret-farm-token';

    const unauthRes = await postTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'secure-1' }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    const authRes = await postTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer secret-farm-token',
        },
        body: JSON.stringify({ sessionId: 'secure-1', inputTokens: 100, outputTokens: 20 }),
      }),
    );
    expect(authRes.status).toBe(200);
  });

  // -------------------------------------------------------------------------
  // 7. /api/runtimes Discovery & Merging Route Handlers
  // -------------------------------------------------------------------------

  it('15. GET /api/runtimes aggregates counts across all 5 sources and merges sessions when includeSessions=1', async () => {
    const recentTs = Date.now() - 15_000;

    writeJsonlFixture(
      join(claudeDir, 'proj', 'c1.jsonl'),
      [
        {
          type: 'assistant',
          sessionId: 'c1',
          timestamp: new Date(recentTs).toISOString(),
          message: {
            id: 'mc1',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            content: [{ type: 'tool_use', id: 'tc1', name: 'Read', input: {} }],
            usage: { input_tokens: 500, output_tokens: 100 },
          },
        },
      ],
      recentTs,
    );

    writeJsonlFixture(
      join(copilotDir, 'cp1', 'events.jsonl'),
      [
        {
          type: 'session.start',
          timestamp: new Date(recentTs).toISOString(),
          data: { sessionId: 'cp1', selectedModel: 'gpt-5' },
        },
        {
          type: 'assistant.usage',
          timestamp: new Date(recentTs).toISOString(),
          data: { inputTokens: 300, outputTokens: 50 },
        },
      ],
      recentTs,
    );

    writeJsonlFixture(
      join(codexDir, 'cx1.jsonl'),
      [
        {
          timestamp: new Date(recentTs).toISOString(),
          type: 'session_meta',
          payload: { id: 'cx1', model: 'gpt-5.3-codex' },
        },
        {
          timestamp: new Date(recentTs).toISOString(),
          type: 'event_msg',
          payload: {
            type: 'token_count',
            info: { total_token_usage: { input_tokens: 400, output_tokens: 80 } },
          },
        },
      ],
      recentTs,
    );

    getWebhookTelemetryStore().ingest(
      {
        sessionId: 'wh-sub-1',
        parentSessionId: 'wh-root',
        isSubagent: true,
        inputTokens: 200,
        outputTokens: 40,
      },
      recentTs,
    );

    // Summary-only call (no sessions array)
    const summaryRes = await getRuntimes(new Request('http://localhost:3000/api/runtimes'));
    const summaryJson = await summaryRes.json();
    expect(summaryJson.ok).toBe(true);
    expect(summaryJson.sources).toHaveLength(5);
    expect(summaryJson.sessions).toBeUndefined();
    expect(summaryJson.totals.totalSessions).toBe(4);
    expect(summaryJson.totals.subagentSessions).toBe(1);
    expect(summaryJson.totals.totalTokens).toBe(600 + 350 + 480 + 240);

    // Merged sessions call (?includeSessions=1)
    const fullRes = await getRuntimes(
      new Request('http://localhost:3000/api/runtimes?includeSessions=1'),
    );
    const fullJson = await fullRes.json();
    expect(fullJson.sessions).toHaveLength(4);

    // Filtered sources query (?sources=claude-code,webhook&includeSessions=1)
    const filteredRes = await getRuntimes(
      new Request(
        'http://localhost:3000/api/runtimes?sources=claude-code,webhook&includeSessions=1',
      ),
    );
    const filteredJson = await filteredRes.json();
    expect(filteredJson.sessions).toHaveLength(2);
  });

  it('16. POST /api/runtimes toggles source enablement and validates bad inputs', async () => {
    writeJsonlFixture(join(claudeDir, 'proj', 'c2.jsonl'), [
      {
        type: 'assistant',
        sessionId: 'c2',
        timestamp: new Date().toISOString(),
        message: {
          id: 'mc2',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          content: [],
          usage: { input_tokens: 50, output_tokens: 10 },
        },
      },
    ]);

    const disableRes = await postRuntimes(
      new Request('http://localhost:3000/api/runtimes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'claude-code',
          enabled: false,
          includeSessions: true,
        }),
      }),
    );
    expect(disableRes.status).toBe(200);
    const disableJson = await disableRes.json();
    const claudeSummary = disableJson.sources.find(
      (s: { id: string }) => s.id === 'claude-code',
    );
    expect(claudeSummary.enabled).toBe(false);
    expect(claudeSummary.status).toBe('disabled');
    expect(disableJson.sessions).toHaveLength(0);

    const invalidRes = await postRuntimes(
      new Request('http://localhost:3000/api/runtimes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'unknown-runtime', enabled: true }),
      }),
    );
    expect(invalidRes.status).toBe(400);
  });

  it('17. discoverAllRuntimes includes OpenClaw sessions when OpenClaw resolver is online', async () => {
    const res = await discoverAllRuntimes({
      includeSessions: true,
      now: fixedNow,
      openclawResolver: async () => ({
        source: 'openclaw',
        available: true,
        enabled: true,
        detectedPath: 'ws://127.0.0.1:18789',
        sessions: [
          {
            id: 'oc-1',
            key: 'agent:main',
            name: 'Atlas',
            model: 'claude-opus-4-6',
            inputTokens: 1000,
            outputTokens: 300,
            totalTokens: 1300,
            contextTokens: 1300,
            channel: 'openclaw',
            behavior: 'working',
            isActive: true,
            isSubagent: false,
            lastActivity: fixedNow,
            updatedAt: fixedNow,
            aborted: false,
            runtimeSource: 'openclaw',
          },
        ],
      }),
    });

    const ocSummary = res.sources.find((s) => s.id === 'openclaw')!;
    expect(ocSummary.status).toBe('online');
    expect(ocSummary.sessionCount).toBe(1);
    expect(res.sessions?.some((s) => s.id === 'oc-1')).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 8. RuntimeSourcesPanel UI Component Tests
  // -------------------------------------------------------------------------

  it('18. renders all 5 runtime health pills, session/subagent counts, and toggles sources', async () => {
    const initialDiscovery = await discoverAllRuntimes({ now: fixedNow });
    // Seed 2 webhook sessions (1 main + 1 subagent) for rich count verification
    getWebhookTelemetryStore().ingest(
      { sessionId: 'ui-lead', name: 'Lead', inputTokens: 1200, outputTokens: 300 },
      fixedNow,
    );
    getWebhookTelemetryStore().ingest(
      {
        sessionId: 'ui-sub',
        parentSessionId: 'ui-lead',
        name: 'Sub',
        inputTokens: 400,
        outputTokens: 100,
      },
      fixedNow,
    );
    const seededDiscovery = await discoverAllRuntimes({ now: fixedNow });
    expect(initialDiscovery.sources).toHaveLength(5);

    const onToggle = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(seededDiscovery), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      createElement(RuntimeSourcesPanel, {
        initialData: seededDiscovery,
        pollIntervalMs: 0,
        onSourceToggle: onToggle,
      }),
    );

    expect(screen.getByTestId('health-pill-openclaw')).toBeInTheDocument();
    expect(screen.getByTestId('health-pill-claude-code')).toBeInTheDocument();
    expect(screen.getByTestId('health-pill-copilot-cli')).toBeInTheDocument();
    expect(screen.getByTestId('health-pill-codex')).toBeInTheDocument();
    expect(screen.getByTestId('health-pill-webhook')).toHaveTextContent('(2)');

    expect(screen.getByTestId('runtime-row-webhook')).toHaveTextContent(
      '1 main • 1 subagent',
    );

    const claudeToggle = screen.getByRole('switch', { name: 'Enable Claude Code' });
    expect(claudeToggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(claudeToggle);

    expect(onToggle).toHaveBeenCalledWith('claude-code', false);
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/runtimes',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('19. opens Remote Subagent Farm Ingest SDK drawer, switches curl/TS tabs, and copies snippet', async () => {
    const discovery = await discoverAllRuntimes({ now: fixedNow });
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: { writeText: writeTextMock },
    });

    render(
      createElement(RuntimeSourcesPanel, {
        initialData: discovery,
        pollIntervalMs: 0,
      }),
    );

    fireEvent.click(screen.getByText('Remote Subagent Farm Ingest SDK'));

    const codeBlock = screen.getByTestId('ingest-snippet-code');
    expect(codeBlock.textContent).toContain('/api/telemetry/ingest');
    expect(codeBlock.textContent).toContain('curl -X POST');

    // Switch to TypeScript SDK tab
    fireEvent.click(screen.getByRole('button', { name: 'TypeScript SDK' }));
    expect(screen.getByTestId('ingest-snippet-code').textContent).toContain(
      'pushSubagentTelemetry',
    );

    // 1-click copy
    fireEvent.click(screen.getByTestId('copy-ingest-snippet'));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('copy-ingest-snippet')).toHaveTextContent('Copied!');
    });
  });

  it('20. sends live Test Ping from RuntimeSourcesPanel to /api/telemetry/ingest', async () => {
    const discovery = await discoverAllRuntimes({ now: fixedNow });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/telemetry/ingest')) {
        return new Response(JSON.stringify({ ok: true, ingested: 2 }), { status: 200 });
      }
      return new Response(JSON.stringify(discovery), { status: 200 });
    });

    render(
      createElement(RuntimeSourcesPanel, {
        initialData: discovery,
        pollIntervalMs: 0,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Test Ping' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/telemetry/ingest',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('21. handles inline Claude Code isSidechain subagent events within a single transcript file', () => {
    const singleFile = join(claudeDir, 'proj', 'inline-sidechain.jsonl');
    writeJsonlFixture(
      singleFile,
      [
        {
          type: 'assistant',
          isSidechain: false,
          sessionId: 'inline-root',
          timestamp: '2026-12-26T11:59:00.000Z',
          message: {
            id: 'm_root',
            role: 'assistant',
            model: 'claude-opus-4-6',
            content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }],
            usage: { input_tokens: 200, output_tokens: 50 },
          },
        },
        {
          type: 'assistant',
          isSidechain: true,
          sessionId: 'inline-root',
          agentId: 'inline-sub-9',
          agentType: 'code-reviewer',
          timestamp: '2026-12-26T11:59:10.000Z',
          message: {
            id: 'm_sub',
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: {} }],
            usage: { input_tokens: 90, output_tokens: 25 },
          },
        },
      ],
      fixedNow - 15_000,
    );

    const res = discoverClaudeCodeSessions({ baseDir: claudeDir, now: fixedNow });
    expect(res.sessions).toHaveLength(2);
    const sub = res.sessions.find((s) => s.isSubagent)!;
    expect(sub.id).toBe('claude:inline-root:subagent:inline-sub-9');
    expect(sub.parentSessionId).toBe('claude:inline-root');
    expect(sub.lastMessagePreview).toContain('code-reviewer');
  });

  it('22. handles bounded reading of oversized JSONL files (> maxFileBytes) preserving head metadata and tail state', () => {
    const largeFile = join(copilotDir, 'big-sess', 'events.jsonl');
    const fillerEvents = Array.from({ length: 120 }, (_, idx) => ({
      type: 'assistant.message',
      timestamp: '2026-12-26T11:50:00.000Z',
      data: { content: `filler-${idx}-${'x'.repeat(300)}` },
    }));

    writeJsonlFixture(
      largeFile,
      [
        {
          type: 'session.start',
          timestamp: '2026-12-26T11:45:00.000Z',
          data: {
            sessionId: 'big-sess',
            selectedModel: 'claude-opus-4.6',
            context: { cwd: '/repo/large-project' },
          },
        },
        ...fillerEvents,
        {
          type: 'tool.execution_start',
          timestamp: '2026-12-26T11:59:45.000Z',
          data: { toolCallId: 'tail-call', toolName: 'powershell' },
        },
      ],
      fixedNow - 5_000,
    );

    // Force tiny maxFileBytes (8 KB) so head+tail bounded reader executes
    const res = discoverCopilotCliSessions({
      baseDir: copilotDir,
      maxFileBytes: 8 * 1024,
      now: fixedNow,
    });
    expect(res.sessions).toHaveLength(1);
    expect(res.sessions[0].projectName).toBe('large-project');
    expect(res.sessions[0].model).toBe('claude-opus-4.6');
    expect(res.sessions[0].currentToolName).toBe('powershell');
    expect(res.sessions[0].behavior).toBe('working');
  });

  it('23. supports DELETE /api/telemetry/ingest?workflowId=... and activeOnly=1 filtering', async () => {
    const store = getWebhookTelemetryStore();
    store.ingest(
      {
        sessionId: 'wf-a-1',
        workflowId: 'wf-alpha',
        status: 'working',
        inputTokens: 100,
        outputTokens: 20,
      },
      Date.now(),
    );
    store.ingest(
      {
        sessionId: 'wf-a-2',
        workflowId: 'wf-alpha',
        status: 'idle',
        inputTokens: 80,
        outputTokens: 10,
      },
      Date.now(),
    );
    store.ingest(
      {
        sessionId: 'wf-b-1',
        workflowId: 'wf-beta',
        status: 'working',
        inputTokens: 50,
        outputTokens: 10,
      },
      Date.now(),
    );

    const activeRes = await getTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest?activeOnly=1'),
    );
    const activeJson = await activeRes.json();
    expect(activeJson.count).toBe(2);

    const delWfRes = await deleteTelemetry(
      new Request('http://localhost:3000/api/telemetry/ingest?workflowId=wf-alpha', {
        method: 'DELETE',
      }),
    );
    const delWfJson = await delWfRes.json();
    expect(delWfJson.removed).toBe(2);
    expect(delWfJson.remaining).toBe(1);
  });

  it('24. invokes onSessionsChange when RuntimeSourcesPanel fetches merged sessions', async () => {
    getWebhookTelemetryStore().ingest(
      { sessionId: 'live-1', name: 'Live Worker', inputTokens: 300, outputTokens: 50 },
      fixedNow,
    );
    const discoveryWithSessions = await discoverAllRuntimes({
      includeSessions: true,
      now: fixedNow,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(discoveryWithSessions), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const onSessionsChange = vi.fn();
    render(
      createElement(RuntimeSourcesPanel, {
        includeSessions: true,
        pollIntervalMs: 0,
        onSessionsChange,
      }),
    );

    await waitFor(() => {
      expect(onSessionsChange).toHaveBeenCalledTimes(1);
      const [sessions] = onSessionsChange.mock.calls[0];
      expect(sessions).toHaveLength(1);
      expect(sessions[0].id).toBe('webhook:live-1');
    });
  });
});
