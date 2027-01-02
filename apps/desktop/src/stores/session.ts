/**
 * Zustand store for session list, streamed agent events, and
 * core connection state of the desktop app.
 */
import { create } from "zustand";
import type { AgentEvent } from "@opencobra/protocol";
import {
  connectEventStream,
  fetchSessions,
  type ConnectionState,
  type SessionInfo,
} from "../lib/ipc";

export interface SessionStore {
  /** Sessions fetched from the core server. */
  sessions: SessionInfo[];
  /** Currently selected session id (or null). */
  activeSessionId: string | null;
  /** Streamed agent events for the active session. */
  events: AgentEvent[];
  /** WebSocket connection state to the core event stream. */
  connection: ConnectionState;
  /** Load the session list from GET /sessions. */
  loadSessions: () => Promise<void>;
  /** Select a session and (re)connect its event stream. */
  selectSession: (id: string) => void;
}

/** Internal disposer for the active WS subscription. */
let disconnect: (() => void) | null = null;

export const useSessionStore = create<SessionStore>((set, get) => ({
  sessions: [],
  activeSessionId: null,
  events: [],
  connection: "disconnected",

  loadSessions: async () => {
    try {
      const sessions = await fetchSessions();
      set({ sessions });
    } catch {
      set({ sessions: [] });
    }
  },

  selectSession: (id: string) => {
    disconnect?.();
    disconnect = connectEventStream(
      id,
      (event) => set({ events: [...get().events, event] }),
      (connection) => set({ connection }),
    );
    set({ activeSessionId: id, events: [] });
  },
}));
