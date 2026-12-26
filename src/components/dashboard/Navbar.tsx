"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import ConnectionStatus from "../shared/ConnectionStatus";

export interface NavbarProps {
  connected: boolean;
  demoMode: boolean;
  onSettingsClick: () => void;
  onOpenCommandPalette?: () => void;
  swarmHealthScore?: number;
  activeSubagentsCount?: number;
  autoSimulating?: boolean;
}

interface NavItem {
  href: string;
  label: string;
  testId: string;
  matches: (pathname: string) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "📊 Command Center",
    testId: "nav-link-command-center",
    matches: (pathname) => pathname === "/",
  },
  {
    href: "/office",
    label: "🏢 Pixel Office",
    testId: "nav-link-office",
    matches: (pathname) => pathname === "/office" || pathname.startsWith("/office/"),
  },
  {
    href: "/council",
    label: "🏛️ AI Council",
    testId: "nav-link-council",
    matches: (pathname) => pathname === "/council" || pathname.startsWith("/council/"),
  },
];

function resolveHealthColor(score: number): string {
  if (score >= 80) return "var(--accent-success)";
  if (score >= 50) return "var(--accent-warning)";
  return "var(--accent-danger)";
}

export function Navbar({
  connected,
  demoMode,
  onSettingsClick,
  onOpenCommandPalette,
  swarmHealthScore,
  activeSubagentsCount,
  autoSimulating,
}: NavbarProps) {
  const pathname = usePathname() ?? "/";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const clampedHealth =
    typeof swarmHealthScore === "number" && Number.isFinite(swarmHealthScore)
      ? Math.round(Math.max(0, Math.min(100, swarmHealthScore)))
      : null;
  const healthColor = clampedHealth !== null ? resolveHealthColor(clampedHealth) : null;

  return (
    <nav
      aria-label="Global Navigation"
      className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-2 sm:px-4 py-2 border-b"
      style={{
        backgroundColor: "var(--bg-primary)",
        borderColor: "var(--border)",
        backdropFilter: "blur(12px)",
      }}
    >
      {/* Left side: Brand + Desktop Navigation */}
      <div className="flex items-center gap-2 sm:gap-4 min-w-0">
        <Link
          href="/"
          data-testid="navbar-brand"
          className="flex items-center gap-2 hover:opacity-85 transition-opacity shrink-0"
        >
          <span className="text-xl" aria-hidden="true">
            🛰️
          </span>
          <span
            className="font-pixel text-xs sm:text-sm tracking-tight"
            style={{ color: "var(--text-primary)" }}
          >
            AgentMonitor
          </span>
          <span
            data-testid="navbar-subtitle-badge"
            className="hidden sm:inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-mono border"
            style={{
              backgroundColor: "var(--bg-secondary)",
              borderColor: "var(--border)",
              color: "var(--accent-primary)",
            }}
          >
            Multi-Agent Studio
          </span>
        </Link>

        {/* Navigation Links - Desktop */}
        <div className="hidden lg:flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const active = item.matches(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                data-testid={item.testId}
                aria-current={active ? "page" : undefined}
                className="px-3 py-1.5 rounded-md text-xs font-mono transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: active
                    ? "color-mix(in srgb, var(--accent-primary) 16%, transparent)"
                    : "transparent",
                  color: active ? "var(--accent-primary)" : "var(--text-secondary)",
                  border: active
                    ? "1px solid color-mix(in srgb, var(--accent-primary) 35%, transparent)"
                    : "1px solid transparent",
                }}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Right side - Desktop */}
      <div className="hidden md:flex items-center gap-2">
        {autoSimulating && (
          <span
            data-testid="navbar-simulating-pill"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-mono border"
            style={{
              backgroundColor: "color-mix(in srgb, var(--accent-info, #B388FF) 14%, transparent)",
              borderColor: "color-mix(in srgb, var(--accent-info, #B388FF) 38%, transparent)",
              color: "var(--accent-primary)",
            }}
            title="Scenario simulator is streaming synthetic multi-agent events"
          >
            <span
              className="h-1.5 w-1.5 rounded-full animate-ping"
              style={{ backgroundColor: "var(--accent-primary)" }}
            />
            Simulating
          </span>
        )}

        {typeof activeSubagentsCount === "number" && (
          <span
            data-testid="navbar-subagents-pill"
            className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-mono border"
            style={{
              backgroundColor:
                activeSubagentsCount > 0
                  ? "color-mix(in srgb, var(--accent-warning) 14%, transparent)"
                  : "var(--bg-secondary)",
              borderColor:
                activeSubagentsCount > 0
                  ? "color-mix(in srgb, var(--accent-warning) 40%, transparent)"
                  : "var(--border)",
              color:
                activeSubagentsCount > 0 ? "var(--accent-warning)" : "var(--text-secondary)",
            }}
            title="Active delegated subagent sessions"
          >
            <span>🛰️</span>
            <span>
              {activeSubagentsCount} subagent{activeSubagentsCount === 1 ? "" : "s"}
            </span>
          </span>
        )}

        {clampedHealth !== null && healthColor && (
          <span
            data-testid="navbar-swarm-health-pill"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-mono font-semibold border"
            style={{
              backgroundColor: `color-mix(in srgb, ${healthColor} 14%, transparent)`,
              borderColor: `color-mix(in srgb, ${healthColor} 40%, transparent)`,
              color: healthColor,
            }}
            title={`Swarm Health Score: ${clampedHealth}%`}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: healthColor }}
            />
            <span>Swarm {clampedHealth}%</span>
          </span>
        )}

        {onOpenCommandPalette && (
          <button
            type="button"
            data-testid="navbar-command-palette-trigger"
            onClick={onOpenCommandPalette}
            className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1 text-xs font-mono border transition-colors hover:brightness-110 cursor-pointer"
            style={{
              backgroundColor: "var(--bg-secondary)",
              borderColor: "var(--border)",
              color: "var(--text-secondary)",
            }}
            title="Open Command Palette (⌘K / Ctrl+K)"
          >
            <span>🔍</span>
            <span className="hidden xl:inline">Search</span>
            <kbd
              className="rounded px-1.5 py-0.5 text-[10px] font-mono"
              style={{
                backgroundColor: "var(--bg-primary)",
                border: "1px solid var(--border)",
                color: "var(--text-primary)",
              }}
            >
              ⌘K / Ctrl+K
            </kbd>
          </button>
        )}

        <ConnectionStatus connected={connected} demoMode={demoMode} compact />

        <button
          type="button"
          onClick={onSettingsClick}
          className="p-1.5 rounded-md text-sm hover:bg-white/5 transition-colors cursor-pointer"
          style={{ color: "var(--text-secondary)" }}
          title="Settings"
          aria-label="Settings"
        >
          ⚙️
        </button>
      </div>

      {/* Mobile Right Controls */}
      <div className="flex md:hidden items-center gap-1.5">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="px-2 py-1.5 rounded-lg text-xs font-mono border"
            style={{
              backgroundColor: "var(--bg-secondary)",
              borderColor: "var(--border)",
              color: "var(--text-primary)",
            }}
            aria-label="Open Command Palette"
          >
            🔍 ⌘K
          </button>
        )}
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-white/10 transition-colors"
          style={{ color: "var(--text-secondary)" }}
          aria-label="Toggle menu"
          aria-expanded={mobileMenuOpen}
        >
          {mobileMenuOpen ? "✕" : "☰"}
        </button>
      </div>

      {/* Mobile Dropdown Menu */}
      {mobileMenuOpen && (
        <div className="absolute top-full left-0 right-0 md:hidden bg-[var(--bg-primary)] border-b border-[var(--border)] p-4 space-y-3 shadow-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <ConnectionStatus connected={connected} demoMode={demoMode} compact />
            {clampedHealth !== null && healthColor && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-mono border"
                style={{
                  backgroundColor: `color-mix(in srgb, ${healthColor} 14%, transparent)`,
                  borderColor: `color-mix(in srgb, ${healthColor} 40%, transparent)`,
                  color: healthColor,
                }}
              >
                Swarm {clampedHealth}%
              </span>
            )}
            {typeof activeSubagentsCount === "number" && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-mono border"
                style={{
                  backgroundColor: "var(--bg-secondary)",
                  borderColor: "var(--border)",
                  color: "var(--text-secondary)",
                }}
              >
                🛰️ {activeSubagentsCount} subagent{activeSubagentsCount === 1 ? "" : "s"}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            {NAV_ITEMS.map((item) => {
              const active = item.matches(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="px-4 py-2.5 rounded-lg text-sm font-mono transition-colors touch-manipulation"
                  style={{
                    backgroundColor: active
                      ? "color-mix(in srgb, var(--accent-primary) 18%, transparent)"
                      : "transparent",
                    color: active ? "var(--accent-primary)" : "var(--text-secondary)",
                  }}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onSettingsClick();
            }}
            className="w-full px-4 py-2.5 rounded-lg text-sm font-mono transition-colors touch-manipulation flex items-center gap-2"
            style={{ backgroundColor: "var(--bg-secondary)", color: "var(--text-secondary)" }}
          >
            ⚙️ Settings
          </button>
        </div>
      )}
    </nav>
  );
}

export default Navbar;
