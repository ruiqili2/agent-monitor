"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import CouncilChamber from '@/components/council/CouncilChamber';
import { loadConfig, saveConfig } from '@/lib/config';
import type { DashboardConfig, ThemeName } from '@/lib/types';

const THEMES: { id: ThemeName; label: string }[] = [
  { id: 'default', label: 'Midnight' },
  { id: 'dark', label: 'Void' },
  { id: 'cozy', label: 'Cozy' },
  { id: 'cyberpunk', label: 'Cyberpunk' },
];

export default function CouncilPage() {
  const [config, setConfig] = useState<DashboardConfig>(() => loadConfig());

  const handleThemeChange = (theme: ThemeName) => {
    const next = { ...config, theme };
    setConfig(next);
    saveConfig(next);
  };

  return (
    <div
      className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]"
      data-theme={config.theme}
    >
      {/* Standalone Top Bar with clean links back to / and /office */}
      <header
        className="sticky top-0 z-40 border-b border-[var(--border)] px-4 py-3"
        style={{
          backgroundColor: 'var(--bg-primary)',
          backdropFilter: 'blur(12px)',
        }}
      >
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-5">
            <div className="flex items-center gap-2">
              <span className="text-xl" aria-hidden="true">
                🏛️
              </span>
              <h1 className="font-pixel text-xs sm:text-sm text-[var(--text-primary)]">
                AI Council Chamber
              </h1>
            </div>

            <nav
              aria-label="Primary Navigation"
              className="flex items-center gap-1.5"
            >
              <Link
                href="/"
                data-testid="nav-link-dashboard"
                className="px-3 py-1.5 rounded-md text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/5 transition-colors"
              >
                ← 📊 Dashboard
              </Link>
              <Link
                href="/office"
                data-testid="nav-link-office"
                className="px-3 py-1.5 rounded-md text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-white/5 transition-colors"
              >
                🏢 Office View
              </Link>
            </nav>
          </div>

          {/* Theme Switcher */}
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-mono text-[var(--text-secondary)] hidden sm:inline">
              Theme:
            </span>
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => handleThemeChange(t.id)}
                className={`px-2 py-1 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                  config.theme === t.id
                    ? 'border-[var(--accent-primary)] text-[var(--accent-primary)] bg-[var(--accent-primary)]/15'
                    : 'border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Chamber Stage */}
      <main className="mx-auto max-w-7xl px-4 py-6">
        <CouncilChamber mode="standalone" agents={config.agents} />
      </main>
    </div>
  );
}
