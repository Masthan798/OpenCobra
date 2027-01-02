import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import cors from "@fastify/cors";
import { type AppDeps, createDefaultDeps } from "./deps.js";
import { registerSessionRoutes } from "./routes/sessions.js";
import { registerTurnRoutes } from "./routes/turns.js";
import { registerEventRoutes } from "./routes/events.js";

/**
 * Builds the OpenCobra API Fastify application without starting a listener.
 *
 * Routes:
 * - `GET /health` — liveness probe.
 * - `POST /sessions`, `GET /sessions`, `GET /sessions/:id`
 * - `POST /sessions/:id/turns` (202 + turnId), `GET /sessions/:id/turns/:turnId`
 * - `GET /events?since=<cursor>` — outbox listing/replay.
 * - `GET /ws` — live AgentEvent streaming (replays outbox since `since` query).
 */
export function buildApp(options: { storageDir?: string; deps?: AppDeps } = {}): {
  app: FastifyInstance;
  deps: AppDeps;
} {
  const deps =
    options.deps ?? createDefaultDeps(options.storageDir ?? path.join(os.tmpdir(), "opencobra-sessions"));

  const app = Fastify({ logger: false });

  void app.register(cors, { origin: true });
  void app.register(websocket);

  app.get("/health", async () => ({ status: "ok", service: "@opencobra/server" }));

  registerSessionRoutes(app, deps);
  registerTurnRoutes(app, deps);
  registerEventRoutes(app, deps);

  return { app, deps };
}
