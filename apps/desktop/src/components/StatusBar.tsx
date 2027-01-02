import { useSessionStore } from "../stores/session";

/** Connection status bar at the bottom of the shell. */
export function StatusBar(): JSX.Element {
  const connection = useSessionStore((s) => s.connection);

  return (
    <footer className="status-bar">
      <span className={`status status-${connection}`} />
      <span>{connection}</span>
    </footer>
  );
}
