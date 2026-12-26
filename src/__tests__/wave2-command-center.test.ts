import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
  act,
} from "@testing-library/react";
import DashboardPage from "@/app/page";

// Mock Next.js navigation & Link for App Router page rendering in Vitest JSDOM
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...rest }, children),
}));

class MockEventSource {
  static readonly CLOSED = 2;
  readyState = 1;
  url: string;
  onerror: (() => void) | null = null;
  constructor(url: string) {
    this.url = url;
  }
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  close = vi.fn(() => {
    this.readyState = MockEventSource.CLOSED;
  });
}

function createMockCanvasContext(): CanvasRenderingContext2D {
  const gradientMock = { addColorStop: vi.fn() };
  return {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 6 })),
    createLinearGradient: vi.fn(() => gradientMock),
    createRadialGradient: vi.fn(() => gradientMock),
    setLineDash: vi.fn(),
    drawImage: vi.fn(),
    imageSmoothingEnabled: false,
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineDashOffset: 0,
    globalAlpha: 1,
    font: "10px monospace",
    textAlign: "left",
    textBaseline: "alphabetic",
    shadowColor: "#000000",
    shadowBlur: 0,
  } as unknown as CanvasRenderingContext2D;
}

interface MockGatewayOptions {
  gatewaySessions?: Array<Record<string, unknown>>;
}

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
  };
}

function installEnvironmentMocks(options: MockGatewayOptions = {}) {
  const storage = createMemoryStorage();
  vi.stubGlobal("localStorage", storage);
  Object.defineProperty(window, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });

  Element.prototype.scrollIntoView = vi.fn();

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => createMockCanvasContext() as unknown as RenderingContext,
  );

  vi.stubGlobal("EventSource", MockEventSource);

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();

    if (url.startsWith("/api/gateway/autowork")) {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      return {
        ok: true,
        json: async () => ({
          ok: true,
          config: {
            maxSendsPerTick: body.maxSendsPerTick ?? 0,
            defaultDirective:
              body.defaultDirective ?? "Continue highest-impact task.",
            policies: body.sessionKey
              ? {
                  [body.sessionKey]: {
                    enabled: body.enabled ?? true,
                    intervalMs: body.intervalMs ?? 600000,
                    directive: body.directive ?? "Sync directive",
                    lastSentAt: 0,
                  },
                }
              : {},
          },
        }),
      } as Response;
    }

    if (url.startsWith("/api/gateway/action")) {
      return {
        ok: true,
        json: async () => ({ ok: true, result: { messages: [] } }),
      } as Response;
    }

    if (url.startsWith("/api/gateway")) {
      const sessions = options.gatewaySessions ?? [];
      return {
        ok: true,
        json: async () => ({
          ok: sessions.length > 0,
          sessions,
        }),
      } as Response;
    }

    if (url.startsWith("/api/runtimes")) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          sources: [
            {
              id: "openclaw",
              label: "OpenClaw Gateway",
              emoji: "🦞",
              description: "Local OpenClaw WebSocket gateway",
              available: false,
              enabled: true,
              status: "unavailable",
              sessionCount: 0,
              mainSessionCount: 0,
              subagentCount: 0,
              activeSessionCount: 0,
              totalTokens: 0,
              detectedPath: null,
              lastUpdatedAt: null,
            },
            {
              id: "copilot-cli",
              label: "GitHub Copilot",
              emoji: "🐙",
              description: "Local Copilot CLI sessions",
              available: true,
              enabled: true,
              status: "online",
              sessionCount: 2,
              mainSessionCount: 1,
              subagentCount: 1,
              activeSessionCount: 1,
              totalTokens: 18400,
              detectedPath: "~/.copilot/session-state",
              lastUpdatedAt: Date.now(),
            },
          ],
          totals: {
            availableSources: 1,
            enabledSources: 2,
            totalSessions: 2,
            mainSessions: 1,
            subagentSessions: 1,
            activeSessions: 1,
            totalTokens: 18400,
          },
        }),
      } as Response;
    }

    if (url.startsWith("/api/telemetry/otlp")) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          buffer: {
            bufferedSpans: 12,
            maxSpans: 1000,
            evictedSpans: 0,
            totalSpansReceived: 12,
            totalBatchesReceived: 2,
            activeTraces: 1,
            lastIngestedAt: Date.now(),
          },
          sessions: [],
        }),
      } as Response;
    }

    return {
      ok: true,
      json: async () => ({ ok: true }),
    } as Response;
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function renderCommandCenter() {
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(React.createElement(DashboardPage));
  });
  return rendered;
}

describe("Wave 2C — Unified Multi-Agent Command Center (DashboardPage)", () => {
  beforeEach(() => {
    installEnvironmentMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. renders out-of-the-box with the 6-agent Swarm Simulator, Telemetry Ribbon, and Overview widgets", async () => {
    await renderCommandCenter();

    // Top control strip & Simulator pill ON by default when offline
    const simPill = screen.getByTestId("simulator-toggle-pill");
    expect(simPill).toHaveTextContent(/Interactive Swarm Simulator:\s*ON/i);

    // Always-on Telemetry & Time-Travel Ribbon
    expect(screen.getByTestId("rate-limit-health-strip")).toBeInTheDocument();
    expect(screen.getByTestId("flight-recorder-bar")).toBeInTheDocument();

    // Overview tab active with WorkflowStageBar, MiniOffice, AgentGrid (6 agents), ContextWindowRadar & RuntimeSourcesPanel
    expect(screen.getByTestId("tab-panel-overview")).toBeInTheDocument();
    expect(screen.getByTestId("workflow-stage-bar")).toBeInTheDocument();
    expect(screen.getByTestId("office-canvas")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /Context Window Radar/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /Multi-Runtime Sources/i }),
    ).toBeInTheDocument();

    // Verify 6-agent Coordinator + Subagent Swarm in AgentGrid
    expect(screen.getAllByText("Lead Coordinator").length).toBeGreaterThan(0);
    expect(screen.getAllByText("API Architect").length).toBeGreaterThan(0);
    expect(screen.getAllByText("UI Builder").length).toBeGreaterThan(0);
    expect(screen.getAllByText("DB Migrator").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Test Verifier").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Security Reviewer").length).toBeGreaterThan(0);
  });

  it("2. seamlessly prioritizes real connected Gateway sessions when online while allowing manual Simulator toggle", async () => {
    installEnvironmentMocks({
      gatewaySessions: [
        {
          id: "live-coord-1",
          key: "agent:live-coord-1:main",
          name: "LiveGatewayLead",
          emoji: "🚀",
          model: "claude-opus-4-6",
          modelProvider: "anthropic",
          channel: "openclaw",
          kind: "direct",
          behavior: "working",
          isActive: true,
          isSubagent: false,
          childSessionIds: ["live-sub-1"],
          inputTokens: 12000,
          outputTokens: 3400,
          totalTokens: 15400,
          contextTokens: 200000,
          lastActivity: Date.now(),
          updatedAt: Date.now() - 10000,
        },
        {
          id: "live-sub-1",
          key: "agent:live-coord-1:subagent:live-sub-1",
          name: "LiveSubWorker",
          emoji: "⚙️",
          model: "gpt-5.3-codex",
          modelProvider: "openai",
          channel: "openclaw",
          kind: "direct",
          behavior: "researching",
          isActive: true,
          isSubagent: true,
          parentSessionId: "live-coord-1",
          parentSessionKey: "agent:live-coord-1:main",
          depth: 1,
          inputTokens: 5000,
          outputTokens: 1200,
          totalTokens: 6200,
          contextTokens: 128000,
          lastActivity: Date.now(),
          updatedAt: Date.now() - 5000,
        },
      ],
    });

    await renderCommandCenter();

    await waitFor(() => {
      expect(screen.getAllByText("LiveGatewayLead").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("LiveSubWorker").length).toBeGreaterThan(0);
    expect(screen.getByTestId("simulator-toggle-pill")).toHaveTextContent(
      /Interactive Swarm Simulator:\s*OFF/i,
    );
    expect(screen.getByText(/Live Gateway \(2 sessions\)/i)).toBeInTheDocument();

    // User can still toggle Interactive Swarm Simulator ON manually from the top bar
    fireEvent.click(screen.getByTestId("simulator-toggle-pill"));
    expect(screen.getByTestId("simulator-toggle-pill")).toHaveTextContent(
      /Interactive Swarm Simulator:\s*ON/i,
    );
    expect(screen.getAllByText("Lead Coordinator").length).toBeGreaterThan(0);
  });

  it("3. switches Simulator presets (pr-swarm, deep-research, incident-warroom, hybrid-fleet) and playback controls", async () => {
    await renderCommandCenter();

    // Switch to Deep Research preset
    fireEvent.click(screen.getByTestId("preset-btn-deep-research"));
    expect(screen.getAllByText("Lead Researcher").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Web Scout").length).toBeGreaterThan(0);

    // Switch to Incident War-Room preset
    fireEvent.click(screen.getByTestId("preset-btn-incident-warroom"));
    expect(screen.getAllByText("Incident Commander").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Root-Cause Debugger").length).toBeGreaterThan(0);

    // Switch to Hybrid Fleet (Depth-2 Cloud + Ollama)
    fireEvent.click(screen.getByTestId("preset-btn-hybrid-fleet"));
    expect(screen.getAllByText("Opus Planner").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Qwen AST Indexer").length).toBeGreaterThan(0);
    expect(screen.getByTestId("kpi-depth")).toHaveTextContent("Depth 2");

    // Test Pause / Play, Speed 2x, Step, and Reset controls
    const pauseBtn = screen.getByTestId("playback-toggle-btn");
    fireEvent.click(pauseBtn);
    expect(pauseBtn).toHaveTextContent(/Play/i);

    fireEvent.click(screen.getByTestId("playback-speed-2"));
    expect(screen.getByTestId("scenario-step-indicator")).toHaveTextContent("Step 3/7");

    fireEvent.click(screen.getByTestId("playback-step-btn"));
    expect(screen.getByTestId("scenario-step-indicator")).toHaveTextContent("Step 4/7");

    fireEvent.click(screen.getByTestId("playback-reset-btn"));
    expect(screen.getByTestId("scenario-step-indicator")).toHaveTextContent("Step 1/7");
  });

  it("4. switches to Subagent Flow & DAG tab and opens AgentSubtreeDrawer when clicking a DAG node", async () => {
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("tab", { name: /Subagent Flow/i }));

    expect(screen.getByTestId("tab-panel-topology")).toBeInTheDocument();
    expect(screen.getByTestId("workflow-stage-bar")).toBeInTheDocument();
    expect(screen.getByTestId("subagent-topology-view")).toBeInTheDocument();
    expect(screen.getByTestId("handoff-timeline")).toBeInTheDocument();

    // Click API Architect node in the DAG -> opens global AgentSubtreeDrawer
    fireEvent.click(screen.getByTestId("topology-node-api-architect"));

    const drawer = screen.getByRole("dialog", {
      name: /Agent Subtree Inspector: API Architect/i,
    });
    expect(drawer).toBeInTheDocument();
    expect(within(drawer).getByTestId("lineage-breadcrumb")).toHaveTextContent(
      "Lead Coordinator",
    );
    expect(within(drawer).getByTestId("lineage-breadcrumb")).toHaveTextContent(
      "API Architect",
    );
  });

  it("5. switches to Live Trace & OTLP tab and renders ExecutionWaterfall + OtlpBridgePanel", async () => {
    await renderCommandCenter();

    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: /Live Trace/i }));
    });

    expect(screen.getByTestId("tab-panel-trace")).toBeInTheDocument();
    expect(screen.getByTestId("execution-waterfall")).toBeInTheDocument();
    expect(screen.getByTestId("waterfall-latency-stats")).toHaveTextContent(/p50/i);
    expect(screen.getByTestId("waterfall-latency-stats")).toHaveTextContent(/p95/i);
    expect(
      screen.getByRole("region", { name: /OpenTelemetry OTLP Bridge/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("otlp-endpoint-url")).toHaveTextContent(
      "/api/telemetry/otlp",
    );
  });

  it("6. switches to Token & Cost Economics tab and opens AgentSubtreeDrawer from SubtreeCostLedger", async () => {
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("tab", { name: /Token & Cost Economics/i }));

    expect(screen.getByTestId("tab-panel-economics")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Usage Economics Dashboard"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /Subtree Cost Ledger/i }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("model-efficiency-arena")).toBeInTheDocument();

    // Clicking a row in SubtreeCostLedger opens AgentSubtreeDrawer
    fireEvent.click(screen.getByTestId("ledger-row-swarm-lead"));
    expect(
      screen.getByRole("dialog", {
        name: /Agent Subtree Inspector: Lead Coordinator/i,
      }),
    ).toBeInTheDocument();
  });

  it("7. switches to Playbooks & Autowork tab and dispatches stage prompts & syncs autowork", async () => {
    const fetchMock = installEnvironmentMocks();
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("tab", { name: /Playbooks/i }));

    expect(screen.getByTestId("tab-panel-workflows")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: /Workflow Playbook Studio/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Auto Work")).toBeInTheDocument();

    // Launch playbook stage -> dispatches prompt to swarm agents
    fireEvent.click(screen.getByTestId("launch-stage-btn"));
    expect(screen.getByTestId("dispatch-notice")).toHaveTextContent(/Dispatched/i);

    // Sync Autowork -> persists directive to /api/gateway/autowork
    fireEvent.click(screen.getByTestId("sync-autowork-btn"));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).includes("/api/gateway/autowork") &&
            (init as RequestInit | undefined)?.method === "POST",
        ),
      ).toBe(true);
    });
  });

  it("8. jumps from RateLimitHealthStrip alert pill to Guardrails & 429 tab and focuses affected agent", async () => {
    await renderCommandCenter();

    // Switch to Incident War-Room to trigger active incident / error alerts
    fireEvent.click(screen.getByTestId("preset-btn-incident-warroom"));

    // Click alert count pill in top RateLimitHealthStrip -> navigates directly to Guardrails tab
    fireEvent.click(screen.getByTestId("active-alert-pill"));

    const center = screen.getByTestId("guardrails-alert-center");
    expect(center).toBeInTheDocument();
    expect(screen.getByTestId("guardrail-thresholds-panel")).toBeInTheDocument();

    // Click affected agent chip inside GuardrailsAlertCenter -> opens AgentSubtreeDrawer
    const debuggerChip = within(center).getAllByRole("button", {
      name: /Root-Cause Debugger/i,
    })[0];
    fireEvent.click(debuggerChip);

    expect(
      screen.getByRole("dialog", {
        name: /Agent Subtree Inspector: Root-Cause Debugger/i,
      }),
    ).toBeInTheDocument();
  });

  it("9. switches to AI Council tab and renders embedded CouncilChamber with connected swarm count", async () => {
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("tab", { name: /AI Council/i }));

    expect(screen.getByTestId("tab-panel-council")).toBeInTheDocument();
    const chamber = screen.getByTestId("council-chamber");
    expect(chamber).toBeInTheDocument();
    expect(chamber).toHaveTextContent("Embedded Stage");
    expect(chamber).toHaveTextContent(/6 Connected Swarm Agents/i);

    // Switch council preset inside embedded CouncilChamber
    fireEvent.click(screen.getByTestId("preset-btn-release-gate"));
    expect(screen.getByTestId("deliberation-topic-heading")).toBeInTheDocument();
  });

  it("10. switches to Achievements & XP tab and preserves Achievements, Leaderboards, and PerformanceMetrics", async () => {
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("tab", { name: /Achievements/i }));

    expect(screen.getByTestId("tab-panel-achievements")).toBeInTheDocument();
    expect(screen.getByText("Achievement XP")).toBeInTheDocument();
    expect(screen.getByText("Level Progress")).toBeInTheDocument();
    expect(screen.getByText("Top Agents by Tokens")).toBeInTheDocument();
    expect(screen.getByText("Top Agents by Completed Actions")).toBeInTheDocument();
  });

  it("11. opens CommandPalette via Ctrl+K and top button to switch tabs, themes, scenarios, and inspect agents", async () => {
    const { container } = await renderCommandCenter();

    // Open via top Command Palette button and switch theme to cyberpunk
    fireEvent.click(screen.getByTestId("open-command-palette-btn"));
    expect(
      screen.getByRole("dialog", { name: /Command Palette/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("palette-item-operator-theme-cyberpunk"));
    expect(container.querySelector('[data-theme="cyberpunk"]')).toBeInTheDocument();

    // Re-open via Ctrl+K and switch to Hybrid Fleet scenario
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.click(screen.getByTestId("palette-item-scenario-hybrid-fleet"));
    expect(screen.getAllByText("Opus Planner").length).toBeGreaterThan(0);

    // Re-open via Cmd+K and switch view to AI Council
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.click(screen.getByTestId("palette-item-view-council"));
    expect(screen.getByTestId("council-chamber")).toBeInTheDocument();

    // Re-open via Ctrl+K and inspect an agent directly
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.click(screen.getByTestId("palette-item-agent-opus-planner"));
    expect(
      screen.getByRole("dialog", {
        name: /Agent Subtree Inspector: Opus Planner/i,
      }),
    ).toBeInTheDocument();
  });

  it("12. opens ShortcutHelp via '?' key and navigates into CommandPalette", async () => {
    await renderCommandCenter();

    fireEvent.keyDown(window, { key: "?" });
    const helpDialog = screen.getByRole("dialog", {
      name: /Keyboard Shortcuts Help/i,
    });
    expect(helpDialog).toBeInTheDocument();

    fireEvent.click(
      within(helpDialog).getByRole("button", { name: /Open Command Palette/i }),
    );
    expect(
      screen.queryByRole("dialog", { name: /Keyboard Shortcuts Help/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("dialog", { name: /Command Palette/i }),
    ).toBeInTheDocument();
  });

  it("13. opens RunSummaryExporter modal from FlightRecorderBar and switches Markdown/JSON previews", async () => {
    await renderCommandCenter();

    fireEvent.click(screen.getByRole("button", { name: /Export Report/i }));

    const exporter = screen.getByTestId("run-summary-exporter");
    expect(exporter).toBeInTheDocument();
    expect(screen.getByTestId("report-preview-content")).toHaveTextContent(
      /Executive Summary/i,
    );

    fireEvent.click(within(exporter).getByRole("button", { name: /JSON Payload/i }));
    expect(screen.getByTestId("report-preview-content")).toHaveTextContent(
      /"concurrency"/i,
    );

    fireEvent.click(within(exporter).getByLabelText("Close exporter"));
    expect(screen.queryByTestId("run-summary-exporter")).not.toBeInTheDocument();
  });

  it("14. supports DVR time-travel scrubbing in FlightRecorderBar and AgentSubtreeDrawer direct chat handoff", async () => {
    vi.useFakeTimers();
    try {
      await renderCommandCenter();

      // Advance initial capture timer and step scenario to record multiple keyframes
      await act(async () => {
        vi.advanceTimersByTime(50);
      });
      fireEvent.click(screen.getByTestId("playback-step-btn"));
      await act(async () => {
        vi.advanceTimersByTime(2100);
      });

      expect(screen.getByTestId("dvr-mode-badge")).toHaveTextContent("LIVE");

      // Step backward into historical replay frame
      const stepBackBtn = screen.getByLabelText("Step previous frame");
      expect(stepBackBtn).not.toBeDisabled();
      fireEvent.click(stepBackBtn);

      expect(screen.getByTestId("dvr-mode-badge")).toHaveTextContent(/REPLAY/i);

      // Return to Live
      fireEvent.click(screen.getByRole("button", { name: /Return to Live/i }));
      expect(screen.getByTestId("dvr-mode-badge")).toHaveTextContent("LIVE");

      // Open AgentSubtreeDrawer from ContextWindowRadar row and launch Direct Chat
      fireEvent.click(screen.getAllByText("UI Builder")[0]);
      // Open via CommandPalette to deterministically inspect UI Builder
      fireEvent.click(screen.getByTestId("open-command-palette-btn"));
      fireEvent.click(screen.getByTestId("palette-item-agent-ui-builder"));

      const drawer = screen.getByRole("dialog", {
        name: /Agent Subtree Inspector: UI Builder/i,
      });
      fireEvent.click(
        within(drawer).getByRole("button", { name: /Open Direct Chat/i }),
      );

      expect(
        screen.getByPlaceholderText("Message UI Builder..."),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
