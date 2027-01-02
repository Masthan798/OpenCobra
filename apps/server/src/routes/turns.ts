import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ProviderIdSchema } from "@opencobra/protocol";
import type { AppDeps } from "../deps.js";

const CreateTurnBody = z.object({ prompt: z.string().min(1) });

/**
 * Registers turn routes on the app.
 *
 * - `POST /sessions/:id/turns` — validates the session exists, enqueues a
 *   turn via the durable outbox pattern (job queued; worker processes it
 *   asynchronously) and returns 202 with a `turnId`.
 * - `GET /sessions/:id/turns/:turnId` — returns the current turn status.
 */
export function registerTurnRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post("/sessions/:id/turns", async (request, reply) => {
    const { id } = request.params as { id: string };
    const parsed = CreateTurnBody.safeParse(request.body);
    if (!parsed.success) {
      return await reply.code(400).send({
        error: "INVALID_TURN_REQUEST",
        message: "Body must contain a non-empty `prompt` string."
      });
    }

    const sessions = await deps.store.listSessions();
    const session = sessions.find((s) => s.id === id);
    if (!session) {
      return await reply.code(404).send({
        error: "SESSION_NOT_FOUND",
        message: `Session "${id}" does not exist.`
      });
    }

    const parsedProvider = ProviderIdSchema.safeParse(session.provider);
    if (!parsedProvider.success) {
      return await reply.code(409).send({
        error: "UNSUPPORTED_PROVIDER",
        message: `Session provider "${session.provider}" is not a known provider id.`
      });
    }

    const config = {
      workspaceRoot: session.workspaceRoot,
      provider: parsedProvider.data,
      model: session.model,
      maxSteps: 50,
      permissions: { fileRead: "allow", fileWrite: "ask", shell: "ask", network: "ask" }
    } as const;

    const job = deps.queue.enqueue(id, parsed.data.prompt, config);

    return await reply.code(202).send({ turnId: job.turnId, status: "queued" });
  });

  app.get("/sessions/:id/turns/:turnId", async (request, reply) => {
    const { turnId } = request.params as { id: string; turnId: string };
    const status = deps.queue.status(turnId);
    if (!status) {
      return await reply.code(404).send({
        error: "TURN_NOT_FOUND",
        message: `Turn "${turnId}" is unknown.`
      });
    }
    return { turnId, status };
  });
}
