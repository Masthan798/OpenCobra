import { useEffect } from "react";
import { Sidebar } from "./components/Sidebar";
import { AgentTimeline } from "./components/AgentTimeline";
import { StatusBar } from "./components/StatusBar";
import { useSessionStore } from "./stores/session";

/** Top-level shell: sidebar + agent timeline + status bar. */
export function App(): JSX.Element {
  const loadSessions = useSessionStore((s) => s.loadSessions);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <AgentTimeline />
      </main>
      <StatusBar />
    </div>
  );
}
