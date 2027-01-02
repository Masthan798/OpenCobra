/**
 * Typed bridge between the desktop webview frontend and the
 * OpenCobra core runtime (REST + WebSocket) plus a guarded
 * Tauri IPC `invoke` passthrough for future native commands.
 */
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { AgentEventSchema, type AgentEvent } from "@opencobra/protocol";

/** Minimal session descriptor returned by GET /sessions. */
export interface SessionInfo {
  id: string;
  name?: string;
  createdAt?: string;
}

/** Connection state shared with the zustand store. */
export type ConnectionState = "disconnected" | "connecting" | "connected";

/** True when running inside a Tauri webview (window.__TAURI_INTERNALS__). */
function isTauri(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window
  );
}

/**
 * Typed passthrough to a Tauri v2 Rust command. No-ops (returns undefined)
 * when not running inside a Tauri webview, so the UI can be developed in a
 * plain browser via `pnpm dev`.
 */
export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  if (!isTauri()) return undefined;
  return tauriInvoke<T>(command, args);
}

/** Fetch the list of sessions from the local core server. */
export async function fetchSessions(): Promise<SessionInfo[]> {
  const res = await fetch("/sessions");
  if (!res.ok) throw new Error(`GET /sessions failed: ${res.status}`);
  const body: unknown = await res.json();
  return Array.isArray(body) ? (body as SessionInfo[]) : [];
}

/** Fetch core health status. */
export async function fetchHealth(): Promise<boolean> {
  try {
    const res = await fetch("/health");
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Open a WebSocket to the core event stream (`/events`) and forward each
 * parsed {@link AgentEvent} to `onEvent`. Returns a disposer.
 * Invalid messages are ignored rather than throwing.
 */
export function connectEventStream(
  sessionId: string,
  onEvent: (event: AgentEvent) => void,
  onStateChange: (state: ConnectionState) => void,
): () => void {
  onStateChange("connecting");
  const url = `/events?session=${encodeURIComponent(sessionId)}`;
  const ws = new WebSocket(url.startsWith("http") ? url.replace(/^http/, "ws") : url);

  ws.onopen = () => onStateChange("connected");
  ws.onclose = () => onStateChange("disconnected");
  ws.onerror = () => onStateChange("disconnected");
  ws.onmessage = (msg: MessageEvent<string>) => {
    try {
      const parsed: unknown = JSON.parse(msg.data);
      const event = AgentEventSchema.safeParse(parsed);
      if (event.success) onEvent(event.data);
    } catch {
      // Ignore malformed frames; the stream stays open.
    }
  };

  return () => ws.close();
}
