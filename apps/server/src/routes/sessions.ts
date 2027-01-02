import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { SessionConfigSchema } from "@opencobra/protocol";
import { z } from "zod";
import type { AppDeps } from "../deps.js";

/** Body schema for session creation (wraps the shared `SessionConfigSchema`). */
const CreateSessionBody = SessionConfigSchema.and(
  z.object({ title: z.string().min(1).optional() })
);

/**
 * Registers session CRUD routes on the app.
 *
 * - `POST /sessions` — create a session (validated against `SessionConfigSchema`).
 * - `GET /sessions` — list session summaries.
 * - `GET /sessions/:id` — full stored history for one session.
 */
export function registerSessionRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post("/sessions", async (request, reply) => {
    const parsed = CreateSessionBody.safeParse(request.body);
    if (!parsed.success) {
      return await reply.code(400).send({
        error: "INVALID_SESSION_CONFIG",
        message: "Request body failed SessionConfigSchema validation.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)
      });
    }

    const id = randomUUID();
    await deps.store.createSession({
      id,
      workspaceRoot: parsed.data.workspaceRoot,
      provider: parsed.data.provider,
      model: parsed.data.model,
      ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {})
    });

    return await reply.code(201).send({ id, config: parsed.data });
  });

  app.get("/sessions", async () => {
    return { sessions: await deps.store.listSessions() };
  });

  app.get("/sessions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!(await deps.store.hasSession(id))) {
      return await reply.code(404).send({ error: "SESSION_NOT_FOUND", message: `Session "${id}" does not exist.` });
    }
    return {
      session: {
        id,
        messages: await deps.store.loadMessages(id),
        usage: await deps.store.sessionUsage(id)
      }
    };
  });
}
