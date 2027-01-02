import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { InMemoryEventOutbox, InvalidEventError } from "../src/outbox.js";
import { TurnQueue } from "../src/turnQueue.js";
import type { SessionConfig } from "@opencobra/protocol";

function validSessionBody(): Record<string, unknown> {
  return {
    workspaceRoot: "C:\\work\\demo",
    provider: "openai",
    model: "gpt-4o-mini"
  };
}

describe("GET /health", () => {
  it("returns ok", async () => {
    const { app } = buildApp({ storageDir: `./test/tmp-health-${Date.now()}` });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok" });
    await app.close();
  });
});

describe("sessions routes", () => {
  it("creates a session and lists it", async () => {
    const dir = `./test/tmp-sessions-${Date.now()}`;
    const { app } = buildApp({ storageDir: dir });
    const create = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: validSessionBody()
    });
    expect(create.statusCode).toBe(201);
    const body = create.json() as { id: string };
    expect(typeof body.id).toBe("string");

    const list = await app.inject({ method: "GET", url: "/sessions" });
    expect(list.statusCode).toBe(200);
    const listed = list.json() as { sessions: Array<{ id: string }> };
    expect(listed.sessions.some((s) => s.id === body.id)).toBe(true);

    const detail = await app.inject({ method: "GET", url: `/sessions/${body.id}` });
    expect(detail.statusCode).toBe(200);
    await app.close();
  });

  it("rejects an invalid session config with 400", async () => {
    const { app } = buildApp({ storageDir: `./test/tmp-invalid-${Date.now()}` });
    const res = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: { workspaceRoot: "", provider: "nope", model: "" }
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe("INVALID_SESSION_CONFIG");
    await app.close();
  });

  it("returns 404 for an unknown session", async () => {
    const { app } = buildApp({ storageDir: `./test/tmp-404-${Date.now()}` });
    const res = await app.inject({ method: "GET", url: "/sessions/does-not-exist" });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe("turns routes", () => {
  it("enqueues a turn returning 202 and lists outbox events", async () => {
    const dir = `./test/tmp-turns-${Date.now()}`;
    const { app, deps } = buildApp({ storageDir: dir });
    const create = await app.inject({
      method: "POST",
      url: "/sessions",
      payload: validSessionBody()
    });
    const { id } = create.json() as { id: string };

    const turn = await app.inject({
      method: "POST",
      url: `/sessions/${id}/turns`,
      payload: { prompt: "Hello agent" }
    });
    expect(turn.statusCode).toBe(202);
    const turnBody = turn.json() as { turnId: string; status: string };
    expect(turnBody.status).toBe("queued");
    expect(typeof turnBody.turnId).toBe("string");

    const status = await app.inject({
      method: "GET",
      url: `/sessions/${id}/turns/${turnBody.turnId}`
    });
    expect(status.statusCode).toBe(200);
    expect((status.json() as { status: string }).status).toBe("queued");

    // Simulate worker appending events to the durable outbox.
    await deps.outbox.append({
      type: "text_delta",
      sessionId: id,
      delta: "hi"
    });
    const events = await app.inject({ method: "GET", url: "/events" });
    expect(events.statusCode).toBe(200);
    const body = events.json() as { events: Array<{ cursor: number; event: { type: string } }> };
    expect(body.events.length).toBe(1);
    expect(body.events[0]?.event.type).toBe("text_delta");

    const since1 = await app.inject({ method: "GET", url: "/events?since=1" });
    expect(((since1.json() as { events: unknown[] }).events).length).toBe(0);
    await app.close();
  });

  it("returns 404 enqueueing a turn for an unknown session", async () => {
    const { app } = buildApp({ storageDir: `./test/tmp-turn404-${Date.now()}` });
    const res = await app.inject({
      method: "POST",
      url: "/sessions/missing/turns",
      payload: { prompt: "x" }
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe("ws route registration", () => {
  it("registers the /ws websocket route", async () => {
    const { app } = buildApp({ storageDir: `./test/tmp-ws-${Date.now()}` });
    expect(app.printRoutes()).toContain("ws");
    await app.close();
  });
});

describe("InMemoryEventOutbox", () => {
  it("appends, lists since cursor, and validates events", async () => {
    const outbox = new InMemoryEventOutbox();
    const a = await outbox.append({ type: "text_delta", sessionId: "s1", delta: "a" });
    const b = await outbox.append({ type: "text_delta", sessionId: "s1", delta: "b" });
    expect(b.cursor).toBe(a.cursor + 1);
    const listed = await outbox.list(a.cursor);
    expect(listed.length).toBe(1);
    expect(listed[0]?.event.type).toBe("text_delta");
    expect(outbox.cursorOf(listed[0]!)).toBe(b.cursor);

    await expect(outbox.append({ type: "bogus" } as never)).rejects.toBeInstanceOf(InvalidEventError);
  });
});

describe("TurnQueue", () => {
  it("enqueues, dequeues and tracks status", () => {
    const queue = new TurnQueue();
    const config: SessionConfig = {
      workspaceRoot: "C:\\work\\demo",
      provider: "openai",
      model: "gpt-4o-mini",
      maxSteps: 50,
      permissions: { fileRead: "allow", fileWrite: "ask", shell: "ask", network: "ask" }
    };
    const job = queue.enqueue("s1", "do work", config);
    expect(queue.status(job.turnId)).toBe("queued");
    const popped = queue.dequeue();
    expect(popped?.turnId).toBe(job.turnId);
    expect(queue.status(job.turnId)).toBe("running");
    queue.complete(job.turnId, "completed");
    expect(queue.status(job.turnId)).toBe("completed");
    expect(queue.dequeue()).toBeUndefined();
  });
});
