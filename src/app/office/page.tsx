"use client";

import { useState } from "react";
import { useAgents } from "@/hooks/useAgents";
import { useOffice } from "@/hooks/useOffice";
import OfficeCanvasInner from "@/components/office/OfficeCanvas";
import OfficeControls from "@/components/office/OfficeControls";
import ChatWindow from "@/components/chat/ChatWindow";
import type { AgentBehavior } from "@/lib/types";
import type { OfficeFilterMode } from "@/office/choreography";
import { loadConfig, DEFAULT_OWNER } from "@/lib/config";

export default function OfficePage() {
  const [chatAgent, setChatAgent] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<OfficeFilterMode>("all");
  const [showBeams, setShowBeams] = useState<boolean>(true);
  const [showHudLabels, setShowHudLabels] = useState<boolean>(true);

  const {
    agents,
    agentStates,
    demoMode,
    connected,
    chatMessages,
    sendChat,
    setBehavior,
    loadChatHistory,
  } = useAgents();

  const { officeState, tick } = useOffice(agents, agentStates);

  const [initialConfig] = useState(() => {
    if (typeof window !== "undefined") {
      const cfg = loadConfig();
      return { owner: cfg.owner, theme: cfg.theme };
    }
    return { owner: DEFAULT_OWNER, theme: "default" as const };
  });

  const openAgent = chatAgent ? agents.find((a) => a.id === chatAgent) : null;

  return (
    <div
      className="h-screen flex flex-col bg-[var(--bg-primary)] overflow-hidden"
      data-theme={initialConfig.theme}
    >
      <div className="flex-1 relative flex items-center justify-center overflow-auto p-2">
        <OfficeCanvasInner
          officeState={officeState}
          agents={agents}
          agentStates={agentStates}
          owner={initialConfig.owner}
          onTick={tick}
          width={1100}
          height={620}
          connected={connected}
          demoMode={demoMode}
          selectedAgentId={selectedAgentId}
          onSelectAgent={setSelectedAgentId}
          filterMode={filterMode}
          onFilterModeChange={setFilterMode}
          showBeams={showBeams}
          onToggleBeams={setShowBeams}
          showHudLabels={showHudLabels}
          onToggleHudLabels={setShowHudLabels}
          onOpenChat={(id) => setChatAgent(id)}
        />
      </div>

      <OfficeControls
        agents={agents}
        agentStates={agentStates}
        demoMode={demoMode}
        onSetBehavior={(id: string, b: AgentBehavior) => setBehavior(id, b)}
        selectedAgentId={selectedAgentId}
        onSelectAgent={setSelectedAgentId}
        filterMode={filterMode}
        onFilterModeChange={setFilterMode}
        showBeams={showBeams}
        onToggleBeams={setShowBeams}
        showHudLabels={showHudLabels}
        onToggleHudLabels={setShowHudLabels}
        onOpenChat={(id) => setChatAgent(id)}
      />

      {openAgent && (
        <ChatWindow
          agentId={openAgent.id}
          agentName={openAgent.name}
          agentEmoji={openAgent.emoji}
          agentColor={openAgent.color}
          messages={chatMessages[openAgent.id] ?? []}
          onSend={sendChat}
          onClose={() => setChatAgent(null)}
          onOpen={() => loadChatHistory(openAgent.id)}
        />
      )}
    </div>
  );
}

