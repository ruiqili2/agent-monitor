# AgentMonitor v0.2.0 — Multi-Agent Architecture & Protocol Guide

This document specifies the internal architecture, normalized adapter schemas, 21-state semantic execution taxonomy, hierarchical FinOps cost attribution math, and bidirectional OpenTelemetry (W3C / OTLP) mapping powering **AgentMonitor v0.2.0** (`ruiqili2/agent-monitor`).

---

## Table of Contents

1. [End-to-End Multi-Agent Data Flow](#1-end-to-end-multi-agent-data-flow)
2. [Universal Runtime Adapter Schemas & Safety Bounds](#2-universal-runtime-adapter-schemas--safety-bounds)
3. [21-State Granular Semantic Execution Taxonomy & Span Waterfall](#3-21-state-granular-semantic-execution-taxonomy--span-waterfall)
4. [Subagent Hierarchy, Workflow DAG & Isometric Choreography](#4-subagent-hierarchy-workflow-dag--isometric-choreography)
5. [Prompt-Cache, Context Saturation & Subtree Cost Attribution Math](#5-prompt-cache-context-saturation--subtree-cost-attribution-math)
6. [Bidirectional OpenTelemetry W3C / OTLP Mapping Specification](#6-bidirectional-opentelemetry-w3c--otlp-mapping-specification)
7. [Guardrails, Workflow Playbooks & DVR Flight Recorder](#7-guardrails-workflow-playbooks--dvr-flight-recorder)

---

## 1. End-to-End Multi-Agent Data Flow

AgentMonitor decouples **multi-runtime telemetry ingestion** from **pure, deterministic domain engines** so live OpenClaw sessions, local CLI transcripts, remote webhook subagent farms, OTLP distributed traces, and offline swarm simulations all drive the exact same UI and FinOps pipelines.

```mermaid
flowchart TB
  subgraph Sources["Multi-Runtime Ingestion Layer"]
    OC["OpenClaw Gateway<br/>WS RPC + SSE (/api/gateway/events)"]
    CC["Claude Code JSONL<br/>~/.claude/projects/**/subagents"]
    GH["GitHub Copilot CLI JSONL<br/>~/.copilot/session-state/*/events.jsonl"]
    CX["OpenAI Codex CLI JSONL<br/>~/.codex/sessions/**/*.jsonl"]
    WH["REST Webhook Store<br/>POST /api/telemetry/ingest"]
    OT["Inbound OTLP/JSON Ring Buffer<br/>POST /api/telemetry/otlp"]
    SIM["Deterministic Swarm Simulator<br/>4 Built-in Multi-Agent Presets"]
  end

  subgraph Norm["Canonical Session & Lineage Normalization"]
    RSR["RuntimeSessionRecord / GatewaySessionInfo<br/>Cycle-safe parentSessionId & rootId linking"]
  end

  subgraph Engines["Pure Domain & Analytics Engines (src/lib/)"]
    TAX["Execution Taxonomy<br/>21 Granular States + MCP Parser"]
    TRC["TraceStore Ring Buffer<br/>240 Spans, p50/p95 & Loop Detector"]
    DAG["Workflow Graph Engine<br/>2D DAG Layout, 6 Stages & Handoffs"]
    FIN["Usage & FinOps Engine<br/>Prompt-Cache + Subtree Cost Rollup + Context Radar"]
    ARN["Model Efficiency Arena<br/>4-Axis Scorecards & Smart Routing Simulator"]
    GRD["Guardrails & 429 Engine<br/>Concurrency, Cooldowns & Anomaly Alerts"]
    DVR["DVR Flight Recorder<br/>180 Keyframes + Postmortem Exporter"]
  end

  subgraph Surfaces["Operator Command Surfaces & Outbound Export"]
    UI["Command Center UI + Pixel-Art Office<br/>Crowns, Satellites, Beams & 30 Overflow Pods"]
    CNL["AI Council Chamber (/council)<br/>12 Roles, Debate Rounds & Weighted Voting"]
    PBK["Workflow Playbook Studio<br/>Multi-Stage Role Prompt Dispatch"]
    EXP["Outbound OTLP/JSON Bundle<br/>GET /api/telemetry/otlp?format=otlp"]
  end

  OC & CC & GH & CX & WH & OT & SIM --> RSR
  RSR --> TAX & DAG & FIN & ARN & GRD & DVR
  TAX --> TRC
  TRC & DAG & FIN & ARN & GRD & DVR --> UI
  RSR --> EXP
  PBK --> OC
  CNL --> UI
```

### Backend HTTP & Streaming Endpoints

| Endpoint | Methods | Purpose |
| :--- | :--- | :--- |
| `/api/gateway` | `GET` | Queries OpenClaw `sessions.list` + live WebSocket session states and initializes the server-side autowork ticker. |
| `/api/gateway/events` | `GET` (SSE) | Long-lived `text/event-stream` pushing real-time `state` events (`sessionKey`, `behavior`, `toolName`, `toolPhase`, `statusSummary`) with 30s heartbeats. |
| `/api/gateway/action` | `POST` | Dispatches `send`, `broadcast`, `history`, `compact`, `reset`, and `delete` RPC calls over the persistent OpenClaw WebSocket singleton. |
| `/api/gateway/autowork` | `GET`, `POST`, `PUT` | Reads/updates per-session autowork directives and intervals (`POST`), or triggers an immediate autowork tick (`PUT`). |
| `/api/runtimes` | `GET`, `POST` | Discovers availability, active counts, and normalized sessions across all 5 `RuntimeSourceId` adapters (`?includeSessions=1&sources=claude-code,copilot-cli,codex&maxAgeMs=86400000`); toggles enabled sources via `POST`. |
| `/api/telemetry/ingest` | `POST`, `GET`, `DELETE` | Ingests single or batched (`<= 100`) remote worker/subagent events (`POST`), queries live sessions & recent event logs (`GET`), or clears by `sessionId` / `workflowId` (`DELETE`). Optional `TELEMETRY_INGEST_TOKEN` bearer/header auth. |
| `/api/telemetry/otlp` | `POST`, `GET`, `DELETE` | Bidirectional OTLP/HTTP JSON v1 endpoint: ingests `ExportTraceServiceRequest` (`POST`), queries normalized sessions (`GET`), exports Tempo/Jaeger/Phoenix/Langfuse bundles (`GET ?format=otlp&download=1`), or clears the ring buffer (`DELETE`). |
| `/api/agents/register` | `POST`, `GET`, `PUT` | Lightweight remote agent self-registration (`POST`), roster listing (`GET`), and authenticated heartbeat updates (`PUT`). |

---

## 2. Universal Runtime Adapter Schemas & Safety Bounds

All multi-runtime adapters in `src/lib/runtime-adapters/` normalize heterogeneous agent transcripts and network streams into `RuntimeSessionRecord` (an extension of `GatewaySessionInfo`).

### Adapter Discovery & Hierarchy Resolution Matrix

| `RuntimeSourceId` | Default Discovery Source | Env Override | Subagent Parent Linkage Rule | Token & Cache Fields Extracted |
| :--- | :--- | :--- | :--- | :--- |
| `openclaw` | `~/.openclaw/openclaw.json` + WS RPC | `OPENCLAW_WORKSPACE` | Session keys containing `:subagent:` resolve parent prefix before last `subagent` segment. | `inputTokens`, `outputTokens`, `totalTokens`, `contextTokens` |
| `claude-code` | `~/.claude/projects/**/*.jsonl` | `CLAUDE_CODE_PROJECTS_DIR` | Files inside `<sessionId>/subagents/*.jsonl` or stems matching `agent-*` link to `<sessionId>`. | Per-message deduplicated `input`, `output`, `cacheRead`, `cacheWrite`, `latestContextTokens` |
| `copilot-cli` | `~/.copilot/session-state/*/events.jsonl` | `COPILOT_SESSION_STATE_DIR` | `session.start` / subagent events carrying `agentId` or `parentSessionId` spawn child accumulators. | `assistant.usage` (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `contextTokens`) |
| `codex` | `~/.codex/sessions/**/*.jsonl` | `CODEX_SESSIONS_DIR` | `source.subagent.thread_spawn.parent_thread_id` or `parent_session_id` links rollout UUIDs. | Cumulative snapshots or incremental turn deltas (`input`, `output`, `cacheRead`, `contextWindow`) |
| `webhook` | `POST /api/telemetry/ingest` (in-memory) | `TELEMETRY_INGEST_TOKEN` | Explicit `parentSessionId`, `parentId`, or `parentAgentId` prefixed into `webhook:<id>` namespace. | `cumulative` (default) or `delta` `tokenMode` for `inputTokens`, `outputTokens`, `cacheReadTokens` |

### Memory, Filesystem & Privacy Guardrails

Local JSONL transcript scanners (`claude-code`, `copilot-cli`, `codex`) enforce strict operational safety invariants in `src/lib/runtime-adapters/types.ts`:
1. **Opt-In Home Scanning**: Default home directory scans only execute when enabled in runtime settings or explicitly requested via `LocalAdapterScanOptions`.
2. **Bounded File Walk (`walkRecentJsonlFiles`)**:
   - Skips all symbolic links (`entry.isSymbolicLink()`) to prevent directory traversal loops.
   - Caps recursion depth to `maxDepth = 5`, file recency to `DEFAULT_MAX_AGE_MS = 24h` (configurable `1m..7d`), and file count to the newest `DEFAULT_MAX_FILES = 60` files.
3. **Head + Tail Bounded Reader (`readJsonlLinesBounded`)**:
   - Caps reads per file at `DEFAULT_MAX_FILE_BYTES = 4 MB`.
   - When a transcript exceeds `4 MB`, reads the first `64 KB` (preserving `session.start`, git branch, project slug, and parent lineage headers) and the trailing `~3.94 MB` (preserving the latest active tool spans and token counters), discarding partial boundary lines cleanly.
4. **Prompt Prose Stripping**: Raw user/assistant message prose is never persisted into dashboard telemetry; adapters distill only short operational metadata (`toolName`, `projectName`, `gitBranch`, sanitized command hints).

### Canonical `RuntimeSessionRecord` Schema

```ts
export interface RuntimeSessionRecord extends GatewaySessionInfo {
  id: string;                        // Prefixed canonical ID (e.g. "claude:...", "copilot:...", "webhook:...")
  key: string;                       // Session routing key
  name: string;                      // Display name or role label
  emoji?: string;
  runtimeSource: 'openclaw' | 'claude-code' | 'copilot-cli' | 'codex' | 'webhook';
  modelProvider: string | null;      // e.g. "anthropic", "openai", "google", "ollama"
  model: string;                     // e.g. "claude-sonnet-4", "gpt-5-codex"
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  contextTokens: number;
  usageKnown?: boolean;
  isSubagent: boolean;
  parentSessionId?: string | null;   // Resolved parent session ID
  subagentIds?: string[];            // Populated via linkSessionHierarchy()
  behavior: AgentBehavior;           // Mapped 18-state animation behavior
  isActive: boolean;
  toolName: string | null;
  toolPhase: string | null;
  statusSummary: string;
  projectName?: string | null;
  gitBranch?: string | null;
  framework?: string | null;         // e.g. "langgraph", "crewai", "autogen"
  workflowId?: string | null;
  workflowName?: string | null;
  updatedAt: number;
  abortedLastRun: boolean;
}
```

### Webhook `TelemetryIngestEvent` Payload Contract

`POST /api/telemetry/ingest` accepts a single `TelemetryIngestEvent`, an array `TelemetryIngestEvent[]`, or `{ "events": TelemetryIngestEvent[] }` (up to `MAX_BATCH_SIZE = 100` events per call; store capacity defaults to `250` sessions and `500` recent log entries):

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `sessionId` / `agentId` / `id` | `string` | **Yes** (one of) | Unique worker or subagent session identifier (normalized to `webhook:<id>`). |
| `parentSessionId` / `parentId` / `parentAgentId` | `string \| null` | No | Links this session as a child subagent under the specified coordinator/parent. |
| `isSubagent` | `boolean` | No | Explicitly marks subagent status (automatically inferred `true` when parent ID is present). |
| `name` / `agentName`, `emoji` | `string` | No | Human-readable label and avatar emoji. |
| `framework`, `workflowId`, `workflowName` | `string \| null` | No | Framework tag (`langgraph`, `crewai`, `autogen`, `custom`) and workflow grouping key. |
| `eventType` | `TelemetryEventType` | No | `heartbeat`, `session_start`, `session_end`, `tool_start`, `tool_end`, `token_update`, `task_start`, `task_complete`, or `error`. |
| `behavior`, `toolName`, `toolPhase`, `statusSummary` | `string \| null` | No | Explicit `AgentBehavior` or tool invocation state (`running`, `completed`, `error`). |
| `model`, `modelProvider` | `string` | No | Model slug and provider (provider auto-inferred from model name when omitted). |
| `inputTokens`, `outputTokens`, `totalTokens`, `cacheReadTokens`, `contextTokens` | `number` | No | Token counters updated according to `tokenMode`. |
| `tokenMode` | `'cumulative' \| 'delta'` | No | `'cumulative'` (default) overwrites latest counters; `'delta'` increments existing session totals. |
| `timestamp`, `aborted` | `number \| string`, `boolean` | No | Epoch ms / ISO timestamp and abort flag. |

---

## 3. 21-State Granular Semantic Execution Taxonomy & Span Waterfall

While the pixel-art isometric office engine animates 18 classic `AgentBehavior` states (`working`, `thinking`, `researching`, `meeting`, `deploying`, `debugging`, `receiving_task`, `reporting`, `idle`, `coffee`, `snacking`, `toilet`, `sleeping`, `napping`, `panicking`, `dead`, `overloaded`, `reviving`), operators debugging multi-agent swarms need fine-grained visibility into *what* each agent is doing.

`src/lib/execution-taxonomy.ts` classifies live telemetry into **21 `GranularActivityKind` states** across **7 semantic categories**, returning an `ExecutionIntent` with `confidence: 'exact' | 'inferred'` and a deterministic `legacyBehavior` fallback:

| `GranularActivityKind` | Category | Icon | `legacyBehavior` | Primary Classification Signal |
| :--- | :--- | :--- | :--- | :--- |
| `planning` | `orchestration` | 🧭 | `thinking` | Todo/plan tools (`sql`, `todo_write`, `plan`), planning phase, or architectural decomposition. |
| `delegating` | `orchestration` | 🔀 | `meeting` | Subagent dispatch tools (`task`, `create_session`, `spawn_agent`, `delegate`, `handoff`). |
| `waiting_subagents` | `orchestration` | ⏳ | `meeting` | Coordinator idle/waiting while `activeSubagentCount > 0` (`read_agent` wait / barrier). |
| `synthesizing` | `orchestration` | 🧬 | `thinking` | Coordinator reasoning/merging immediately after child subagents complete. |
| `reporting` | `orchestration` | ✅ | `reporting` | Final response streaming or `task_complete` / handoff delivery to parent or user. |
| `code_reading` | `coding` | 📖 | `researching` | File/symbol inspection tools (`view`, `read_file`, `cat`, `lsp_hover`, `get_definition`). |
| `code_searching` | `coding` | 🔍 | `researching` | Repository query tools (`grep`, `glob`, `rg`, `ripgrep`, `semantic_code_search`, `find`). |
| `code_editing` | `coding` | ✏️ | `working` | Source mutation tools (`edit`, `create`, `write_file`, `apply_patch`, `multi_edit`). |
| `shell_executing` | `execution` | ⚡ | `working` | General CLI execution (`bash`, `powershell`, `terminal`, `exec`) not matching test/build/deploy. |
| `testing` | `execution` | 🧪 | `debugging` | Test runners (`vitest`, `jest`, `pytest`, `cargo test`, `go test`, `playwright`, `npm test`). |
| `building` | `execution` | 🏗️ | `working` | Compilers/bundlers/linters (`next build`, `tsc`, `eslint`, `cargo build`, `webpack`, `vite`). |
| `deploying` | `execution` | 🚀 | `deploying` | Release/infra commands (`docker push`, `kubectl`, `terraform`, `gh release`, `vercel`, `npm publish`). |
| `web_researching` | `research` | 🌐 | `researching` | External retrieval (`web_search`, `web_fetch`, `curl`, `browser`, `scrape`). |
| `mcp_calling` | `research` | 🔌 | `working` | Model Context Protocol tool invocations parsed via `extractMcpInfo()`. |
| `context_compacting` | `system` | 🗜️ | `overloaded` | `sessions.compact` active or context window summarization event in flight. |
| `awaiting_approval` | `system` | 🛡️ | `receiving_task` | Blocked on `ask_user`, tool permission prompt, or human plan review. |
| `retrying` | `anomaly` | 🔁 | `reviving` | Transient failure recovery (`retryAttempt > 0` or backoff retry in progress). |
| `loop_warning` | `anomaly` | ⚠️ | `panicking` | `TraceStore` flagged active `LoopAnomaly` (`hasLoopAnomaly === true`). |
| `rate_limited` | `anomaly` | 🚦 | `overloaded` | HTTP `429` / `Too Many Requests` / quota exhaustion / provider cooldown wait. |
| `blocked_error` | `anomaly` | ⛔ | `panicking` | Unrecovered tool/runtime error or `aborted === true`. |
| `idle` | `idle` | ☕ | `idle` | Standing by between turns with no active tool span or child barrier. |

### Multi-Runtime MCP Server & Tool Extraction (`extractMcpInfo`)

`extractMcpInfo(rawToolName, eventData)` normalizes MCP invocations across all supported CLI and SDK conventions:
1. Explicit event metadata fields (`mcpServer` / `serverName` / `mcp_server` + `mcpTool` / `tool` / `method`).
2. Double-underscore convention (Claude Code / Copilot CLI / OpenClaw): `mcp__github__search_code` → `{ mcpServer: "github", mcpTool: "search_code" }`.
3. Colon/slash/dot convention: `mcp:linear:create_issue` or `mcp/slack/post_message` → `{ mcpServer: "linear", mcpTool: "create_issue" }`.
4. Server-suffix convention: `github-mcp-server-list_prs` → `{ mcpServer: "github", mcpTool: "list_prs" }`.
5. Single-underscore convention: `mcp_postgres_query` → `{ mcpServer: "postgres", mcpTool: "query" }`.

### Span Waterfall & Loop Anomaly Detection (`src/lib/trace-store.ts`)

- **Running-Aware Ring Buffer (`trimSpanRingBuffer`)**: Retains up to `DEFAULT_MAX_TRACE_SPANS = 240` spans. When capacity is exceeded, completed (`ok` / `error` / `aborted`) spans are evicted FIFO first so long-running `running` coordinator/subagent spans remain visible in `ExecutionWaterfall`.
- **Latency & Token Aggregation**: Computes live window `p50DurationMs`, `p95DurationMs`, `maxDurationMs`, and per-span `tokensDelta` across agents and categories.
- **3 Automated Loop Anomaly Detectors (`LoopAnomalyPattern`)**:
  1. `repeated_tool_failure`: Same tool failing consecutively (`>= 3` errors) on an agent without an intervening successful progression.
  2. `target_oscillation`: Alternating edits/reads bouncing back and forth across the exact same target path/resource without net progress.
  3. `identical_retry_storm`: Rapid Burst of identical `(kind, toolName, target)` invocations within a tight rolling window.

---

## 4. Subagent Hierarchy, Workflow DAG & Isometric Choreography

### Cycle-Safe Lineage & Workflow DAG (`src/lib/workflow-graph.ts`)

`buildWorkflowTopology()` reconstructs multi-depth trees (`Coordinator` → `Subagent` → `Sub-subagent` / `Verifier`) from `parentId`, `parentSessionKey`, `subagentIds`, and `rootId`:
1. **Cycle Detection & Orphan Recovery**: Walks ancestor chains with a `visited` set; cyclic pointers are severed cleanly, and subagents referencing an expired/unseen parent are tagged `role: 'orphan_subagent'` rather than dropped.
2. **Workflow Pattern Inference (`WorkflowPattern`)**:
   - `single`: Standalone agent with no child subagents.
   - `parallel_fanout`: Coordinator with `>= 2` concurrent depth-1 subagents.
   - `sequential_pipeline`: Ordered single-child handoff chain.
   - `hierarchical_swarm`: Multi-tier delegation with `maxDepth >= 2`.
   - `review_loop`: Presence of dedicated verifier/reviewer nodes or error-escalation retry edges.
3. **6-Stage Pipeline (`WorkflowStage`)**: Maps live swarm state onto `plan` (15%) → `delegate` (35%) → `execute` (60%) → `verify` (82%) → `synthesize` (96%), plus `blocked` when error cascades or critical overload halt progress.
4. **Typed Handoff Protocol (`HandoffKind`)**: Edges animate `spawn`, `delegation`, `barrier_wait`, `barrier_complete`, `report_back`, and `error_escalation` transitions with Bezier SVG paths (`WorkflowEdge.pathD`).

### Isometric Pixel-Art Office Choreography (`src/office/choreography.ts`)

`buildOfficeChoreography()` scales the isometric office seamlessly from 1 agent to 36+ concurrent swarm agents:
- **Primary Desks (`desk_0`..`desk_5`)**: Prioritized for primary Coordinators so lead orchestrators anchor predictable stations.
- **30 Walkable Overflow Stations (`OVERFLOW_STATIONS`)**: Additional agents and subagents are deterministically assigned to collision-verified tiles across 4 collaborative zones:
  - `collab_pod` (11 stations across Collab Pods Alpha, Beta, and C in `lounge`)
  - `library_table` (8 research stations in `library`)
  - `whiteboard_station` (5 war-room stations around `whiteboard`)
  - `server_console` (6 rack consoles in `server_room`)
- **Visual Hierarchy Cues**: Coordinators render gold crowns and active child badges; subagents render color-linked satellite rings and **live animated `DelegationBeam` vectors** (`outbound` during task dispatch/work, `inbound` when `reporting` results back to their coordinator).

---

## 5. Prompt-Cache, Context Saturation & Subtree Cost Attribution Math

All FinOps calculations live in pure, deterministic functions inside `src/lib/usage-economics.ts`.

### 5.1 Prompt-Cache Token & Savings Equations (`calculatePromptCacheEconomics`)

For each agent session resolved to a `ModelPricingProfile` with per-1M-token USD rates $(R_{\text{in}}, R_{\text{out}}, R_{\text{read}}, R_{\text{write}})$:

1. **Token Bucket Normalization**:
   - When only `totalTokens` is reported without an input/output split (`rawIn == 0 && rawOut == 0 && totalTokens > 0`), input/output are estimated as $75\%$ input and $25\%$ output.
   - **Reported Cache (`cacheDataSource = 'reported'`)**:
     - If `inputIncludesCache === true` (OpenAI `prompt_tokens` style):
       $$U_{\text{in}} = \max(0,\; T_{\text{in,raw}} - C_{\text{read}} - C_{\text{write}})$$
     - If `inputIncludesCache === false` (Anthropic / OpenClaw separate bucket style, default):
       $$U_{\text{in}} = T_{\text{in,raw}}$$
   - **Heuristic Cache Estimation (`cacheEstimationMode = 'heuristic'` when unreported and $T_{\text{in,raw}} > 4{,}000$)**:
     $$A_{\text{prompt}} = \begin{cases} T_{\text{in,raw}} / T_{\text{out}} & \text{if } T_{\text{out}} > 0 \\ 6 & \text{otherwise} \end{cases}$$
     $$h_{\text{est}} = \min\!\left(0.72,\; \max\!\left(0.25,\; \frac{A_{\text{prompt}} - 1.5}{10}\right)\right), \quad w_{\text{est}} = \min\!\left(0.12,\; 0.25(1 - h_{\text{est}})\right)$$
     $$C_{\text{read}} = \text{round}(T_{\text{in,raw}} \cdot h_{\text{est}}), \quad C_{\text{write}} = \text{round}(T_{\text{in,raw}} \cdot w_{\text{est}}), \quad U_{\text{in}} = \max(0,\; T_{\text{in,raw}} - C_{\text{read}} - C_{\text{write}})$$

2. **Prompt Totals & Cache Hit Ratio**:
   $$T_{\text{prompt}} = U_{\text{in}} + C_{\text{read}} + C_{\text{write}}, \qquad \text{CacheHitRatioPct} = \frac{C_{\text{read}}}{T_{\text{prompt}}} \times 100\%$$

3. **Actual Cost vs. Uncached Counterfactual Cost**:
   $$\text{ActualCostUsd} = \frac{U_{\text{in}} \cdot R_{\text{in}} + C_{\text{read}} \cdot R_{\text{read}} + C_{\text{write}} \cdot R_{\text{write}} + T_{\text{out}} \cdot R_{\text{out}}}{10^6}$$
   $$\text{UncachedCounterfactualUsd} = \frac{T_{\text{prompt}} \cdot R_{\text{in}} + T_{\text{out}} \cdot R_{\text{out}}}{10^6}$$
   $$\text{NetCacheSavingsUsd} = \begin{cases} 0 & \text{if } \text{isLocalZeroCost} \\ \text{UncachedCounterfactualUsd} - \text{ActualCostUsd} & \text{otherwise} \end{cases}$$
   $$\text{NetCacheSavingsPct} = \frac{\text{NetCacheSavingsUsd}}{\text{UncachedCounterfactualUsd}} \times 100\%$$

   *(Note: When a cold session writes more expensive cache creation tokens $C_{\text{write}}$ at $R_{\text{write}} > R_{\text{in}}$ than it reads from cache, $\text{NetCacheSavingsUsd}$ accurately reflects the negative write-warmth investment.)*

4. **Advisory Potential Savings (Unreported Multi-Turn Workloads, $T_{\text{in,raw}} > 8{,}000$)**:
   $$\text{PotentialCacheSavingsUsd} = \max\!\left(0,\; \frac{0.55 \cdot T_{\text{in,raw}}}{10^6} \cdot (R_{\text{in}} - R_{\text{read}})\right)$$

### 5.2 Recursive Hierarchical Subtree Cost Attribution (`buildSubtreeCostAttribution`)

After cycle-breaking parent pointers into a forest of directed trees, every node $u$ with child set $\text{children}(u)$ computes both **self** and **delegated descendant** rollups bottom-up:

$$\text{DelegatedCostUsd}(u) = \sum_{v \in \text{children}(u)} \text{SubtreeTotalCostUsd}(v)$$

$$\text{SubtreeTotalCostUsd}(u) = \text{SelfCostUsd}(u) + \text{DelegatedCostUsd}(u)$$

$$\text{SubtreeTotalTokens}(u) = \text{SelfTokens}(u) + \sum_{v \in \text{children}(u)} \text{SubtreeTotalTokens}(v)$$

$$\text{FleetTotalCostUsd} = \sum_{u \in V} \text{SelfCostUsd}(u), \qquad \text{CostSharePct}(u) = \frac{\text{SubtreeTotalCostUsd}(u)}{\text{FleetTotalCostUsd}} \times 100\%$$

$$\text{DelegatedCostSharePct} = \frac{\sum_{u \in V,\; \text{isSubagent}(u)} \text{SelfCostUsd}(u)}{\text{FleetTotalCostUsd}} \times 100\%$$

#### Worked Numerical Example

Suppose Coordinator `C` (**Claude Sonnet 4**: $R_{\text{in}}=\$3.00, R_{\text{read}}=\$0.30, R_{\text{write}}=\$3.75, R_{\text{out}}=\$15.00$) delegates to two subagents:
- **`C` (Coordinator)**: $U_{\text{in}}=20{,}000$, $C_{\text{read}}=80{,}000$, $C_{\text{write}}=0$, $T_{\text{out}}=4{,}000$
  - $\text{SelfCostUsd}(C) = (20\text{k}\times 3.0 + 80\text{k}\times 0.3 + 4\text{k}\times 15.0)/10^6 = \$0.060 + \$0.024 + \$0.060 = \mathbf{\$0.144}$
  - Counterfactual uncached cost $= (100\text{k}\times 3.0 + 4\text{k}\times 15.0)/10^6 = \$0.360 \implies \text{NetCacheSavings} = \mathbf{\$0.216}\;(60.0\%)$
- **`S1` (API Subagent — OpenAI Codex**: $R_{\text{in}}=\$1.50, R_{\text{out}}=\$6.00$): $U_{\text{in}}=40{,}000$, $T_{\text{out}}=5{,}000$
  - $\text{SelfCostUsd}(S_1) = (40\text{k}\times 1.5 + 5\text{k}\times 6.0)/10^6 = \$0.060 + \$0.030 = \mathbf{\$0.090}$
- **`S2` (Indexer Subagent — Local Ollama Qwen**: `isLocalZeroCost = true`): $U_{\text{in}}=120{,}000$, $T_{\text{out}}=10{,}000$
  - $\text{SelfCostUsd}(S_2) = \mathbf{\$0.000}$

**Subtree Attribution Result for Coordinator `C`**:
- $\text{DelegatedCostUsd}(C) = \$0.090 + \$0.000 = \mathbf{\$0.090}$
- $\text{SubtreeTotalCostUsd}(C) = \$0.144 + \$0.090 = \mathbf{\$0.234}$ ($100\%$ of fleet spend; $\text{DelegatedCostSharePct} = 38.46\%$)
- $\text{SubtreeTotalTokens}(C) = 104{,}000 + 45{,}000 + 130{,}000 = \mathbf{279{,}000\text{ tokens}}$

### 5.3 Context Window Saturation & Compaction Forecast (`evaluateContextHealth`)

*OpenClaw Mirror Disambiguation*: OpenClaw's `sessions.list` reports the configured window capacity in `contextTokens`. When `contextTokens === maxContextTokens && contextTokens >= 32,000 && totalTokens < contextTokens`, `buildAgentTelemetryFromDashboard()` substitutes `totalTokens` so fresh sessions do not falsely trigger overflow alerts.

$$\text{FillRatio} = \frac{T_{\text{context}}}{T_{\text{max}}}, \qquad T_{\text{trigger}} = \text{round}(T_{\text{max}} \cdot r_{\text{compact}}) \quad (\text{default } r_{\text{compact}} = 0.92)$$

$$\text{EstimatedTurnsRemaining} = \begin{cases} 0 & \text{if } T_{\text{context}} \ge T_{\text{trigger}} \\ \left\lfloor \dfrac{T_{\text{trigger}} - T_{\text{context}}}{g_{\text{turn}}} \right\rfloor & \text{if } g_{\text{turn}} > 0 \\ \text{null} & \text{otherwise} \end{cases}$$

| `ContextHealthTier` | `FillRatio` Range | `CompactionRecommendation` |
| :--- | :--- | :--- |
| `healthy` | $< 0.60$ ($< 60\%$) | `none` |
| `elevated` | $0.60 \le \text{ratio} < 0.80$ | `monitor` |
| `compaction_imminent` | $0.80 \le \text{ratio} \le 0.92$ | `compact_soon` |
| `critical_overflow` | $> 0.92$ ($> 92\%$) | `compact_or_reset_now` |

---

## 6. Bidirectional OpenTelemetry W3C / OTLP Mapping Specification

`src/lib/otel-exporter.ts` implements an isomorphic, zero-dependency OpenTelemetry bridge supporting both **outbound export** (AgentMonitor → Tempo / Jaeger / Honeycomb / Arize Phoenix / Langfuse) and **inbound ingestion** (external GenAI frameworks → AgentMonitor).

### 6.1 Deterministic W3C `traceId` & `spanId` Derivation

Because polling/JSONL runtimes do not natively emit W3C hex IDs, AgentMonitor hashes canonical hierarchy keys with a 32-bit MurmurHash3-inspired avalanche finalizer (`hashLane32`) across seeded lanes:
- **`traceId` (32 lowercase hex chars, non-zero)**:
  - Preserves existing valid 32-hex IDs; otherwise hashes `otlp:trace:v1:<rootSessionKey>` across 4 seeds (`0x243f6a88`, `0x85a308d3`, `0x13198a2e`, `0x03707344`).
  - **Key property**: A root Coordinator and *all* of its nested Subagents, Tasks, and Tool Calls resolve the **exact same `traceId`**, assembling into a single distributed trace tree in Jaeger/Tempo/Langfuse.
- **`spanId` (16 lowercase hex chars, non-zero)**:
  - Hashes `otlp:span:v1:<namespace>:<entityKey>` across 2 seeds (`0x9e3779b9`, `0x7f4a7c15`) with namespaces `'session'`, `'task'`, and `'tool'`.
- **W3C `traceparent` Header**: `00-<traceId>-<activeLeafSpanId>-01` (parsed and validated bidirectionally via `parseTraceparent` / `formatTraceparent`).

### 6.2 Outbound OTLP Span Hierarchy & GenAI Attributes

```text
agent.session <Coordinator>          [INTERNAL, openinference.span.kind="AGENT", gen_ai.operation.name="invoke_agent"]
 ├── agent.task <Task Title>         [INTERNAL, openinference.span.kind="CHAIN", gen_ai.operation.name="execute_task"]
 │    └── execute_tool <ToolName>    [CLIENT,   openinference.span.kind="TOOL",  gen_ai.operation.name="execute_tool"]
 └── subagent.session <Subagent>     [INTERNAL, parentSpanId = Coordinator sessionSpanId, gen_ai.agent.is_subagent=true]
      └── execute_tool <ToolName>    [CLIENT,   openinference.span.kind="TOOL",  gen_ai.tool.name="<ToolName>"]
```

**Outbound OTLP Metrics (`ExportMetricsServiceRequest`)**:
- `gen_ai.client.token.usage` (`Sum`, cumulative monotonic, unit `token`, partitioned by `gen_ai.token.type = input | output`)
- `gen_ai.agent.active_count` (`Gauge`, unit `{agent}`, partitioned by `gen_ai.agent.is_subagent = false | true`)
- `gen_ai.agent.task.count` (`Sum`, cumulative monotonic, unit `{task}`, partitioned by `task.status = completed | failed | active`)
- `gen_ai.agent.context.tokens` (`Gauge`, unit `token`, per active session)

### 6.3 Inbound OTLP Framework Normalization Matrix (`parseOtlpTracePayload`)

When external SDKs `POST` `ExportTraceServiceRequest` (`{ resourceSpans: [...] }`) to `/api/telemetry/otlp`, AgentMonitor auto-detects the framework and maps attributes using the following precedence rules:

| Semantic Concept | Accepted Inbound OTLP Attribute Keys (First Match Wins) | Special Handling |
| :--- | :--- | :--- |
| **Framework (`DetectedAgentFramework`)** | `scope.name`, `gen_ai.system`, `service.name`, attribute key prefixes | Classifies `langgraph`, `crewai`, `autogen`, `openai-agents`, `semantic-kernel`, `openclaw`, or `generic-otlp`. |
| **Agent Identity** | `gen_ai.agent.id`, `crewai.agent.id`, `autogen.agent.id`, `agent.id` | Falls back to `<traceId>:<agentName>` or root `service.name`. |
| **Agent Name / Role** | `gen_ai.agent.name`, `crewai.agent.role`, `autogen.agent.name`, `recipient_agent.name`, `semantic_kernel.agent.name`, `sk.agent.name`, `langchain.agent.name`, `langgraph.node`, `metadata.langgraph_node`, `agent.name`, `agent.role` | Automatically ignores synthetic LangGraph `__start__` and `__end__` bookend nodes. |
| **Coordinator → Subagent Link** | `gen_ai.agent.is_subagent`, `agent_monitor.parent.id`, `graph.node.parent_id`, **or cross-agent `parentSpanId` walk** | Walking `parentSpanId` upward to an ancestor span owned by a different `agentKey` automatically links parent Coordinator → child Subagent! |
| **Model Name** | `gen_ai.request.model`, `gen_ai.response.model`, `llm.model_name`, `ai.model.id` | Passed into `inferGenAiSystem` & `resolveModelPricing`. |
| **Input / Output Tokens** | `gen_ai.usage.input_tokens`, `gen_ai.usage.prompt_tokens`, `llm.token_count.prompt`, `ai.usage.promptTokens` (and corresponding `output_tokens` / `completion_tokens`) | Avoids double-counting anchor agent span totals vs. child LLM call spans. |
| **Tool Invocations** | `gen_ai.tool.name`, `tool.name`, `llm.tool.name`, `traceloop.entity.name` (when `openinference.span.kind == "TOOL"` or `gen_ai.operation.name == "execute_tool"`) | Maps active/latest tool into `AgentBehavior` (`researching`, `debugging`, `deploying`, `working`). |

---

## 7. Guardrails, Workflow Playbooks & DVR Flight Recorder

### Guardrails & 429 Throughput Engine (`src/lib/guardrails.ts`)
Evaluates fleet telemetry against `GuardrailPolicy` (`DEFAULT_GUARDRAIL_POLICY`: `maxSafeConcurrency = 4`, `rateLimitWindowMs = 5m`, `rateLimitCooldownMs = 60s`, `contextWarningPercent = 75%`, `contextCriticalPercent = 90%`, `tokenAlertCap = 100k`, `zombieStaleMs = 3m`, `errorCascadeMinFailedChildren = 2`) to compute a `0..100` `swarmHealthScore` and actionable alerts across 6 categories:
- `rate_limit` (tracks per-provider 429 hits, cooldown countdowns, and safe fan-out headroom)
- `concurrency_saturation`, `context_cliff`, `runaway_tokens`, `zombie_subagent`, and `error_cascade`
- Paired with 1-click remediations: `compact`, `restart`, `pause_autowork`, `throttle_fanout`, and `inspect`.

### Multi-Stage Workflow Playbook Studio (`src/lib/workflow-playbooks.ts`)
Compiles structured multi-agent runs across 4 built-in playbooks (`feature-swarm`, `bug-hunt`, `red-team-audit`, `context-hygiene`), matching live agents to `lead`, `worker`, and `reviewer` role rules across `sequential`, `parallel_fanout`, and `review_gate` stages with enforced per-stage token ceilings.

### DVR Flight Recorder & Postmortem Exporter (`src/lib/flight-recorder.ts`)
Captures compact `SwarmKeyframe` snapshots every `2,000 ms` into a `180`-frame ring buffer (`~6 minutes` of continuous activity, extended significantly by **idle-frame deduplication**), indexing automatic milestone bookmarks (`subagent_spawn`, `task_complete`, `error_spike`, `broadcast`). Operators can scrub backward in time to reconstruct exact historical `agents`, `agentStates`, and `systemStats`, or export a complete Markdown/JSON postmortem report with hierarchy trees, token shares, and bottleneck summaries.
