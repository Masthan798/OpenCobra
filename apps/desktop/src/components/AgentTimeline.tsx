import { useSessionStore } from "../stores/session";

/** Renders the streamed AgentEvent names for the active session. */
export function AgentTimeline(): JSX.Element {
  const events = useSessionStore((s) => s.events);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);

  if (!activeSessionId) {
    return <div className="timeline empty">Select a session to start streaming.</div>;
  }

  return (
    <ol className="timeline">
      {events.map((event, i) => (
        <li key={i}>{event.type}</li>
      ))}
    </ol>
  );
}
