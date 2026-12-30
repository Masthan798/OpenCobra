import { describe, expect, it } from "vitest";
import { AgentEventSchema, SessionConfigSchema } from "../src/index.js";

describe("@opencobra/protocol", () => {
  it("validates a text_delta AgentEvent", () => {
    const parsed = AgentEventSchema.parse({
      type: "text_delta",
      sessionId: "sess_123",
      delta: "Hello from OpenCobra"
    });

    expect(parsed.type).toBe("text_delta");
  });

  it("validates approval_required AgentEvent", () => {
    const parsed = AgentEventSchema.parse({
      type: "approval_required",
      sessionId: "sess_123",
      requestId: "req_1",
      toolCall: {
        id: "tc_1",
        name: "shell",
        arguments: { command: "pnpm test" }
      },
      riskLevel: "execute",
      reason: "Shell execution requires approval"
    });

    expect(parsed.type).toBe("approval_required");
  });

  it("applies default permissions in SessionConfigSchema", () => {
    const config = SessionConfigSchema.parse({
      workspaceRoot: "/repo/opencobra",
      provider: "anthropic",
      model: "claude-sonnet-4-5"
    });

    expect(config.maxSteps).toBe(50);
    expect(config.permissions.fileRead).toBe("allow");
    expect(config.permissions.fileWrite).toBe("ask");
    expect(config.permissions.shell).toBe("ask");
  });

  it("rejects invalid provider ids", () => {
    const result = SessionConfigSchema.safeParse({
      workspaceRoot: "/repo/opencobra",
      provider: "unknown-provider",
      model: "test"
    });

    expect(result.success).toBe(false);
  });
});
