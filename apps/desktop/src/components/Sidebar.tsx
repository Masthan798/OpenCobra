import { useSessionStore } from "../stores/session";

/** Sessions list fetched from the core server's GET /sessions. */
export function Sidebar(): JSX.Element {
  const sessions = useSessionStore((s) => s.sessions);
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const selectSession = useSessionStore((s) => s.selectSession);

  return (
    <aside className="sidebar">
      <h2>Sessions</h2>
      <ul>
        {sessions.length === 0 && <li className="empty">No sessions yet</li>}
        {sessions.map((s) => (
          <li key={s.id}>
            <button
              className={s.id === activeSessionId ? "active" : ""}
              onClick={() => selectSession(s.id)}
            >
              {s.name ?? s.id}
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
