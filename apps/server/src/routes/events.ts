import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../deps.js";

/**
 * Registers event streaming routes on the app.
 *
 * - `GET /events?since=<cursor>` — lists outbox events after the cursor,
 *   enabling clients to detect gaps, dedupe, and replay missed events.
 * - `GET /ws?since=<cursor>` — WebSocket endpoint: on connect it replays
 *   outbox events since the `since` cursor, then streams live `AgentEvent`s
 *   from the in-process `EventBus`.
 */
export function registerEventRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get("/events", async (request) => {
    const query = request.query as { since?: string };
    const since = Number.parseInt(query.since ?? "0", 10);
    const events = await deps.outbox.list(Number.isNaN(since) ? 0 : since);
    return { events, nextCursor: events.length > 0 ? events[events.length - 1]?.cursor : (since || 0) };
  });

  app.get("/ws", { websocket: true }, (socket, request) => {
    const query = request.query as { since?: string };
    const since = Number.parseInt(query.since ?? "0", 10);

    void (async () => {
      // Replay missed durable events first, then attach the live subscription.
      const missed = await deps.outbox.list(Number.isNaN(since) ? 0 : since);
      for (const evt of missed) {
        socket.send(JSON.stringify(evt));
      }
      const unsubscribe = deps.bus.subscribe((evt) => {
        socket.send(JSON.stringify(evt));
      });
      socket.on("close", unsubscribe);
    })();
  });
}
