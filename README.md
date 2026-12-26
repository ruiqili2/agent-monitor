# AgentMonitor v0.2.0 — Multi-Agent Subagent Flow, Workflow DAG & FinOps Command Center

Real-time observability, subagent topology DAG, semantic span tracing, prompt-cache & subtree FinOps economics, bidirectional OpenTelemetry (W3C/OTLP) bridge, and isometric pixel-art command center for multi-agent swarms across **OpenClaw**, **Claude Code**, **GitHub Copilot CLI**, **OpenAI Codex**, and **OTLP / Webhook** frameworks.

[![CI](https://github.com/ruiqili2/agent-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/ruiqili2/agent-monitor/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-0.2.0-00BCD4)
![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?logo=typescript)
![OpenTelemetry](https://img.shields.io/badge/OTLP%2FW3C-GenAI-7E57C2?logo=opentelemetry)
![Tests](https://img.shields.io/badge/tests-393%2B%20passed-brightgreen)
![License](https://img.shields.io/badge/license-MIT-green)

<img width="2538" height="1262" alt="AgentMonitor Screenshot" src="https://github.com/user-attachments/assets/908f2447-ec91-4d17-93b1-3d327cafe478" />

---

## 中文概览 (Chinese Overview)

**AgentMonitor v0.2.0** 是面向多智能体与子智能体集群（Coordinator → Subagents）的实时可视化编排、全链路追踪与成本治理（FinOps）指挥中心：

1. **21 态细粒度语义执行引擎与 Span 瀑布流（Execution Waterfall）**：精准识别每个主/子智能体当前动作——代码读写、AST/正则检索、运行测试、构建发布、MCP 工具调用、上下文压缩（Compacting）、等待子智能体汇聚，或陷入重试风暴/死循环告警（Loop Warning）。
2. **实时子智能体拓扑树与工作流 DAG + 4 套交互式集群仿真预设**：自动还原父子委派链路与交接事件（Handoffs），内置 `Full-Stack PR Swarm`、`Parallel Deep Research`、`Incident War-Room`、`Hybrid Cloud + Local Fleet` 四套多步可回放仿真场景（支持单步、暂停、0.5×–2× 倍速）。
3. **Token、Prompt 缓存与子树成本归因（FinOps）+ 上下文窗口饱和雷达 + 多模型效率竞技场**：递归汇总整棵 Coordinator 子树的真实花费与缓存净节省（USD/%），预测距离自动压缩剩余轮次，并基于吞吐/可靠性/Token 效率/成本四维评分给出子智能体降本路由建议（含 Ollama/vLLM 零成本本地模型）。
4. **全运行时多源观测与双向 OpenTelemetry（W3C/OTLP）**：原生支持 OpenClaw Gateway、Claude Code（`~/.claude`）、GitHub Copilot CLI（`~/.copilot`）、OpenAI Codex（`~/.codex`）、REST Webhook（`/api/telemetry/ingest`）以及双向 OTLP/JSON（`/api/telemetry/otlp`，无缝对接 LangGraph、CrewAI、AutoGen、OpenAI Agents SDK 与 Grafana Tempo / Jaeger / Arize Phoenix / Langfuse）。
5. **升级版像素等距办公室与操控套件**：主控皇冠（Coordinator Crowns）、子智能体卫星环、实时动态委派光束（Delegation Beams）、超过 6 个智能体自动扩展至 30 个协作舱/图书馆/白板/机房工位；同时配备 **AI 议会大厅（`/council`）**、**多阶段工作流剧本工坊（Playbook Studio）**、**安全护栏与 429 限流监控**、**DVR 黑匣子回放与复盘报告导出** 以及 **`Ctrl+K` 全局命令面板**。

> 📘 深入了解数据流、适配器 Schema、21 态分类法、子树成本归因数学公式与 OTLP 映射规范，请参阅 **[`docs/MULTI-AGENT-ARCHITECTURE.md`](docs/MULTI-AGENT-ARCHITECTURE.md)**。

---

## What's New in v0.2.0 — Five Core Pillars

### 1. 21-State Granular Semantic Execution Engine & Span Waterfall
Know **exact operator-level intent** for every primary coordinator and spawned subagent while preserving 100% backward compatibility with the 18 legacy `AgentBehavior` animations:
- **7 Semantic Categories & 21 Granular States**:
  - *Orchestration*: `planning`, `delegating`, `waiting_subagents`, `synthesizing`, `reporting`
  - *Coding*: `code_reading`, `code_searching`, `code_editing`
  - *Execution*: `shell_executing`, `testing`, `building`, `deploying`
  - *Research & MCP*: `web_researching`, `mcp_calling` (auto-parses `mcp__<server>__<tool>`, `mcp:<server>:<tool>`, and `<server>-mcp-server-<tool>`)
  - *System*: `context_compacting`, `awaiting_approval`
  - *Anomaly*: `retrying`, `loop_warning`, `rate_limited`, `blocked_error`
  - *Idle*: `idle`
- **Bounded Ring-Buffer Span Waterfall (`TraceStore`)**: Captures up to 240 live/completed spans with `p50` / `p95` latency percentiles, per-span token deltas, search/category filters, and automatic **Loop Anomaly Detection** (`repeated_tool_failure`, `target_oscillation`, `identical_retry_storm`).

### 2. Live Subagent Hierarchy Tree, Workflow DAG & 4 Swarm Simulation Presets
- **Deterministic 2D Workflow DAG (`workflow-graph.ts`)**: Reconstructs Coordinator → Subagent → Verifier lineages with cycle-safe parent resolution, 5 detected workflow patterns (`single`, `parallel_fanout`, `sequential_pipeline`, `hierarchical_swarm`, `review_loop`), 6 pipeline stages (`plan` → `delegate` → `execute` → `verify` → `synthesize` + `blocked`), and live animated handoff edges (`spawn`, `delegation`, `barrier_wait`, `barrier_complete`, `report_back`, `error_escalation`).
- **Agent Subtree Inspector Drawer**: Click any node or agent card to inspect full ancestor lineage breadcrumbs, sibling subagent token share %, context saturation, and 1-click quick-nudge directives.
- **4 Interactive Swarm Simulation Presets (`scenario-simulator.ts`)** — explore full multi-agent choreography immediately without a live gateway:
  1. **`Full-Stack PR Swarm` (`pr-swarm`)**: Lead Coordinator decomposes a feature across 3 concurrent API, UI, and DB subagents, gated by Test Verifier & Security Reviewer before synthesis.
  2. **`Parallel Deep Research` (`deep-research`)**: Lead Researcher dispatches 4 parallel Web, Paper, Code, and Benchmark scouts into a Fact-Checker and Executive Synthesizer.
  3. **`Incident War-Room` (`incident-warroom`)**: Incident Commander coordinates Log Hound, Repro Runner, and Root-Cause Debugger (with transient error escalation & retry) into Canary Hotfix Deployer.
  4. **`Hybrid Cloud + Local Fleet` (`hybrid-fleet`)**: Depth-2 hierarchical swarm pairing a Claude Opus Planner and GPT Codex Implementers with a Local Router driving zero-marginal-cost Qwen & Ollama batch indexers.

### 3. Token, Prompt-Cache & Subtree Cost Economics + Context Radar + Model Arena
- **Prompt-Cache & Subtree Cost Ledger (`usage-economics.ts`)**:
  - Built-in pricing & context profiles for Anthropic (Claude Opus 4 / Sonnet 4 / Haiku), OpenAI (GPT-5, GPT-5 Mini, Codex, o3, o4-mini, GPT-4o), Google Gemini 2.5 Pro/Flash, DeepSeek R1/V3, Qwen, Zhipu GLM, MiniMax, Moonshot Kimi, xAI Grok, and **$0 Local Runtimes** (`ollama`, `lmstudio`, `vllm`, `llama.cpp`, `mlx`), plus custom per-model overrides.
  - Computes cache hit ratio %, actual billed USD vs. uncached counterfactual USD, net cache savings ($ and %), and conservative potential savings for unreported multi-turn workloads.
  - **Recursive Subtree Cost Attribution**: Rolls up all descendant subagent tokens and USD spend into each parent and root Coordinator (`selfCostUsd + delegatedCostUsd = subtreeTotalCostUsd`), alongside rolling burn rate ($/hr, $/day), soft budget alerts, and automated FinOps waste diagnostics (`frontier_subagent_fanout`, `high_prompt_amplification`, `context_compaction_risk`, `failed_task_burn`).
- **Context Window Saturation Radar**: Tracks `healthy` (<60%), `elevated` (60–80%), `compaction_imminent` (80–92%), and `critical_overflow` (>92%) tiers, system vs. conversation history split, token growth per turn, and estimated turns remaining before auto-compaction.
- **Multi-Model Efficiency Arena & Smart Routing Advisor (`model-arena.ts`)**: Benchmarks models across 4 axes (`throughput`, `reliability`, `tokenEfficiency`, `costEfficiency`, `composite`), splits Coordinator vs. Subagent role performance, and includes an interactive **What-If Routing Simulator** quantifying projected USD savings and throughput gains when shifting lookup/worker subagents to economy or local models.

### 4. Universal Multi-Runtime Observability & Bidirectional OTLP Bridge
Observe every agent fleet from a single pane of glass (`/api/runtimes`, `/api/telemetry/ingest`, `/api/telemetry/otlp`):
- **OpenClaw Gateway**: Auto-discovers `~/.openclaw/openclaw.json`, maintains a persistent device-authenticated WebSocket, and streams real-time state patches via SSE (`/api/gateway/events`).
- **Claude Code (`~/.claude/projects`)**: Opt-in bounded scanner (`<= 24h`, head+tail 4 MB cap) parsing main transcripts and `subagents/` JSONL streams into privacy-safe operational summaries.
- **GitHub Copilot CLI (`~/.copilot/session-state/*/events.jsonl`)**: Extracts `session.start`, `assistant.usage`, `tool.execution_start`/`complete`, and spawned subagent lineages.
- **OpenAI Codex CLI (`~/.codex/sessions/**/*.jsonl`)**: Parses rollout transcripts, `thread_spawn` subagent parent links, reasoning status, and cumulative/incremental token usage.
- **REST Webhook Farm Ingest (`/api/telemetry/ingest`)**: Push single or batched (`<= 100`) heartbeats, tool spans, and `cumulative`/`delta` token updates from custom Python/TypeScript workers.
- **Bidirectional OpenTelemetry W3C/OTLP (`/api/telemetry/otlp`)**:
  - **Inbound**: Ingests standard OTLP/HTTP JSON `ExportTraceServiceRequest` (`resourceSpans`) from **LangGraph**, **CrewAI**, **AutoGen**, **OpenAI Agents SDK**, and **Semantic Kernel**, reconstructing Coordinator → Subagent trees automatically.
  - **Outbound**: Exports dashboard sessions, tasks, tool calls, and GenAI metrics as W3C-compliant OTLP/JSON (`?format=otlp&download=1`) ready for **Grafana Tempo**, **Jaeger**, **Honeycomb**, **Arize Phoenix**, and **Langfuse**.

### 5. Upgraded Isometric Pixel-Art Office & Operator Command Suite
- **Swarm-Ready Pixel-Art Office (`office/choreography.ts`)**: Coordinator gold crowns, Subagent color-matched satellite badges, live animated outbound/inbound **delegation beams**, HUD micro-pills, view filters (`all`, `coordinators`, `active_subtree`), and **30 collision-free overflow workstations** (Collab Pods, Library Research Tables, Whiteboard War-Room Stations, Server Room Consoles) when fleets scale past 6 agents.
- **AI Council Chamber (`/council`)**: Structured 12-role multi-agent deliberation (`Speaker`, `Technocrat`, `Ethicist`, `Pragmatist`, `Skeptic`, `Sentinel`, `Economist`, `Legal`, `UserAdvocate`, `Researcher`, `Optimizer`, `Innovator`) with multi-round rebuttals, stance-shift tracking, consensus meter, and weighted voting/veto matrix. See [`AI-COUNCIL-ARCHITECTURE.md`](AI-COUNCIL-ARCHITECTURE.md).
- **Workflow Playbook Studio (`workflow-playbooks.ts`)**: Multi-stage orchestration templates (`feature-swarm`, `bug-hunt`, `red-team-audit`, `context-hygiene`) with `lead` / `worker` / `reviewer` role matching and guardrail budgets (`maxSubagents`, `maxTokensBudget`, `timeoutMinutes`).
- **Guardrails & 429 Rate-Limit Monitor (`guardrails.ts`)**: Swarm health score, concurrency gauge, per-provider 429 Retry-After/cooldown tracker, zombie subagent & error cascade detection, and 1-click remediations (`compact`, `restart`, `pause_autowork`, `throttle_fanout`).
- **DVR Flight Recorder & Postmortem Exporter (`flight-recorder.ts`)**: 180-frame ring-buffer DVR scrubber with idle-frame deduplication, milestone bookmarks (`subagent_spawn`, `task_complete`, `error_spike`, `broadcast`), historical swarm state reconstruction, and 1-click Markdown/JSON postmortem export.
- **`Ctrl+K` / `Cmd+K` Command Palette**: Instant keyboard navigation across live agents/subagents, 7 dashboard views, 4 swarm simulation presets, 4 themes, and broadcast/recovery actions.

---

## Quick Start

### Standalone Dashboard

```bash
git clone https://github.com/ruiqili2/agent-monitor.git
cd agent-monitor
npm install
npm run dev
```

Open `http://localhost:3000` (and `http://localhost:3000/office` for the full-screen isometric office, or `http://localhost:3000/council` for the AI Council Chamber).

If OpenClaw is running locally, AgentMonitor automatically reads `~/.openclaw/openclaw.json`, discovers the gateway port, signs the device-authenticated handshake, and streams live agent & subagent state over SSE. No live gateway yet? Toggle **Demo / Swarm Simulator** or press **`Ctrl+K`** to launch any of the 4 multi-agent swarm presets immediately.

### Startup Scripts

Windows:

```bat
install.bat
startup.bat
```

Linux / macOS:

```bash
chmod +x install.sh startup.sh
./install.sh
./startup.sh
```

### OpenClaw Plugin Mode

```bash
openclaw plugins install @openclaw/agent-monitor
openclaw gateway restart
```

The packaged plugin serves the dashboard on port `3200` by default.

---

## Telemetry API & Copy-Paste `curl` Examples

### 1. REST Webhook Telemetry Ingest (`/api/telemetry/ingest`)

Push single events or batches (`<= 100` events) from remote Python/Node workers or subagent farms. If `TELEMETRY_INGEST_TOKEN` is set on the server, pass `Authorization: Bearer <token>` or `X-Telemetry-Token: <token>`.

**Ingest a Coordinator + Subagent batch:**

```bash
curl -X POST http://localhost:3000/api/telemetry/ingest \
  -H "Content-Type: application/json" \
  -d '{
    "events": [
      {
        "sessionId": "coord-pr-42",
        "name": "Lead Coordinator",
        "emoji": "🧭",
        "framework": "langgraph",
        "workflowId": "wf-auth-overhaul",
        "workflowName": "Auth v2 Rollout",
        "eventType": "task_start",
        "behavior": "meeting",
        "model": "claude-sonnet-4",
        "inputTokens": 18400,
        "outputTokens": 2100,
        "cacheReadTokens": 12000,
        "contextTokens": 20500,
        "statusSummary": "Delegating API & test workstreams to 2 subagents"
      },
      {
        "sessionId": "sub-api-worker-1",
        "parentSessionId": "coord-pr-42",
        "isSubagent": true,
        "name": "API Patch Subagent",
        "emoji": "🛠️",
        "framework": "langgraph",
        "workflowId": "wf-auth-overhaul",
        "eventType": "tool_start",
        "toolName": "edit_file",
        "toolPhase": "running",
        "model": "gpt-5-codex",
        "inputTokens": 6200,
        "outputTokens": 950,
        "tokenMode": "cumulative",
        "statusSummary": "Patching src/auth/jwt.ts"
      }
    ]
  }'
```

**Query live normalized webhook sessions (with recent event log):**

```bash
curl "http://localhost:3000/api/telemetry/ingest?activeOnly=true&includeEvents=true&limit=20"
```

### 2. Bidirectional OpenTelemetry W3C / OTLP Bridge (`/api/telemetry/otlp`)

Ingest standard OTLP/HTTP JSON `ExportTraceServiceRequest` payloads from **LangGraph**, **CrewAI**, **AutoGen**, **OpenAI Agents SDK**, or **OpenTelemetry Collector**, and export unified W3C traces + GenAI metrics.

**Ingest an OTLP/JSON Coordinator → Subagent distributed trace:**

```bash
curl -X POST http://localhost:3000/api/telemetry/otlp \
  -H "Content-Type: application/json" \
  -d '{
    "resourceSpans": [
      {
        "resource": {
          "attributes": [
            { "key": "service.name", "value": { "stringValue": "crewai-release-swarm" } },
            { "key": "telemetry.sdk.language", "value": { "stringValue": "python" } }
          ]
        },
        "scopeSpans": [
          {
            "scope": { "name": "openinference.instrumentation.crewai", "version": "0.2.0" },
            "spans": [
              {
                "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
                "spanId": "00f067aa0ba902b7",
                "name": "agent.session Release Lead",
                "kind": 1,
                "startTimeUnixNano": "1735200000000000000",
                "endTimeUnixNano": "1735200008500000000",
                "attributes": [
                  { "key": "gen_ai.system", "value": { "stringValue": "anthropic" } },
                  { "key": "gen_ai.operation.name", "value": { "stringValue": "invoke_agent" } },
                  { "key": "gen_ai.agent.id", "value": { "stringValue": "crew-lead" } },
                  { "key": "gen_ai.agent.name", "value": { "stringValue": "Release Lead" } },
                  { "key": "gen_ai.request.model", "value": { "stringValue": "claude-sonnet-4" } },
                  { "key": "gen_ai.usage.input_tokens", "value": { "intValue": "14200" } },
                  { "key": "gen_ai.usage.output_tokens", "value": { "intValue": "1850" } }
                ],
                "status": { "code": 1 }
              },
              {
                "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
                "spanId": "b9c7c989f97918e1",
                "parentSpanId": "00f067aa0ba902b7",
                "name": "subagent.session Security Auditor",
                "kind": 1,
                "startTimeUnixNano": "1735200001000000000",
                "endTimeUnixNano": "0",
                "attributes": [
                  { "key": "gen_ai.system", "value": { "stringValue": "openai" } },
                  { "key": "gen_ai.agent.id", "value": { "stringValue": "crew-sec-sub" } },
                  { "key": "gen_ai.agent.name", "value": { "stringValue": "Security Auditor" } },
                  { "key": "gen_ai.agent.is_subagent", "value": { "boolValue": true } },
                  { "key": "gen_ai.request.model", "value": { "stringValue": "o4-mini" } },
                  { "key": "gen_ai.tool.name", "value": { "stringValue": "semgrep_scan" } },
                  { "key": "gen_ai.usage.input_tokens", "value": { "intValue": "5400" } },
                  { "key": "gen_ai.usage.output_tokens", "value": { "intValue": "620" } }
                ],
                "status": { "code": 1 }
              }
            ]
          }
        ]
      }
    ]
  }'
```

**Export normalized OTLP/JSON Traces + GenAI Metrics bundle (Tempo / Jaeger / Phoenix / Langfuse compatible):**

```bash
curl "http://localhost:3000/api/telemetry/otlp?format=otlp&download=1" -o agent-monitor-otlp-bundle.json
```

---

## Architecture & Repository Layout

See **[`docs/MULTI-AGENT-ARCHITECTURE.md`](docs/MULTI-AGENT-ARCHITECTURE.md)** for complete data-flow diagrams, runtime adapter schemas, the 21-state taxonomy table, subtree FinOps math, and OTLP GenAI attribute mappings.

```text
plugin.ts                            OpenClaw plugin entry point
openclaw.plugin.json                 Plugin manifest
docs/
  MULTI-AGENT-ARCHITECTURE.md        v0.2.0 Data flow, schemas, FinOps math & OTLP spec
src/
  app/
    page.tsx                         Multi-agent command center dashboard
    office/page.tsx                  Full-screen isometric pixel-art office
    council/page.tsx                 12-role AI Council deliberation chamber
    agent/[id]/page.tsx              Per-agent & subagent deep-dive view
    api/
      gateway/                       OpenClaw WS proxy, actions, autowork & SSE stream
      runtimes/route.ts              Multi-runtime discovery & source toggles
      telemetry/ingest/route.ts      REST webhook batch/stream telemetry ingest
      telemetry/otlp/route.ts        Bidirectional OpenTelemetry W3C/OTLP endpoint
      agents/register/route.ts       Remote agent registration & heartbeats
  components/
    trace/                           ExecutionWaterfall & LiveIntentBadge
    workflow/                        SubagentTopologyView, WorkflowStageBar, HandoffTimeline
    inspector/                       AgentSubtreeDrawer (lineage & quick-nudge)
    usage/                           UsageEconomicsDashboard, SubtreeCostLedger, ContextWindowRadar
    arena/                           ModelEfficiencyArena & routing simulator
    runtimes/ & telemetry/           RuntimeSourcesPanel & OtlpBridgePanel
    playbooks/                       WorkflowPlaybookStudio
    alerts/                          GuardrailsAlertCenter & RateLimitHealthStrip
    replay/                          FlightRecorderBar & RunSummaryExporter
    council/                         CouncilChamber, RoundTableStage, VotingMatrix, ConsensusMeter
    shortcuts/                       CommandPalette (Ctrl+K) & ShortcutHelp
    office/                          OfficeCanvas, MiniOffice, OfficeControls
  lib/
    execution-taxonomy.ts            21-state semantic activity & MCP classifier
    trace-store.ts                   Bounded span waterfall & loop anomaly detector
    workflow-graph.ts                DAG topology builder, stages & handoff engine
    scenario-simulator.ts            4 deterministic multi-agent swarm presets
    usage-economics.ts               Prompt-cache, context radar & subtree cost math
    model-arena.ts                   4-axis model scorecards & smart routing advisor
    runtime-adapters/                Claude Code, Copilot CLI, Codex & Webhook adapters
    otel-exporter.ts                 Deterministic W3C IDs & bidirectional OTLP bridge
    workflow-playbooks.ts            Multi-stage playbooks & role prompt compiler
    guardrails.ts                    429 cooldowns, concurrency & anomaly policies
    flight-recorder.ts               180-keyframe DVR time-travel & postmortem exporter
  office/
    choreography.ts                  Crowns, satellites, delegation beams & 30 overflow pods
```

---

## Development & Verification

```bash
npm run lint          # ESLint flat-config static analysis
npm test              # Vitest unit & integration suite (393+ tests)
npm run build         # Next.js 16 standalone build + static asset bundling
npm run dev           # Local development server on http://localhost:3000
```

Continuous Integration runs automatically on **Node.js 24** across all pushes and pull requests via [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

---

## License

[MIT](LICENSE)

