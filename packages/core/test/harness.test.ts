import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AgentEvent } from "@opencobra/protocol";
import { MockProvider, ProviderRegistry } from "@opencobra/providers";
import { createDefaultToolRegistry } from "@opencobra/tools";
import { describe, expect, it } from "vitest";
import { AgentHarness, compactMessages } from "../src/index.js";

describe("@opencobra/core AgentHarness", () => {
  it("executes a multi-step tool loop with approval and checkpoint rollback", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-core-"));
    try {
      const providers = new ProviderRegistry();
      providers.register(
        new MockProvider(
          [
            [
              {
                type: "tool_call",
                toolCall: {
                  id: "tc_1",
                  name: "write_file",
                  arguments: { path: "hello.txt", content: "v1" }
                }
              },
              { type: "usage", usage: { inputTokens: 20, outputTokens: 10 } }
            ],
            [
              { type: "text_delta", delta: "Created hello.txt." },
              { type: "usage", usage: { inputTokens: 30, outputTokens: 5 } }
            ]
          ],
          "openai"
        )
      );

      const harness = new AgentHarness({
        sessionId: "sess_test",
        config: {
          workspaceRoot: tmp,
          provider: "openai",
          model: "mock-model",
          maxSteps: 10,
          permissions: {
            fileRead: "allow",
            fileWrite: "ask",
            shell: "ask",
            network: "ask"
          }
        },
        providers,
        tools: createDefaultToolRegistry(),
        approvalHandler: async () => true
      });

      const events: AgentEvent[] = [];
      for await (const ev of harness.runTurn("Create hello.txt")) {
        events.push(ev);
      }

      expect(events.some((e) => e.type === "approval_required")).toBe(true);
      expect(events.some((e) => e.type === "tool_result" && e.result.ok)).toBe(true);
      expect(events.at(-1)?.type).toBe("turn_complete");
      expect(fs.readFileSync(path.join(tmp, "hello.txt"), "utf8")).toBe("v1");

      await harness.rollbackCheckpoints();
      expect(fs.existsSync(path.join(tmp, "hello.txt"))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("compacts older tool outputs when exceeding character budget", () => {
    const compacted = compactMessages(
      [
        { role: "system", content: "sys" },
        { role: "tool", content: "x".repeat(1000) },
        { role: "user", content: "1" },
        { role: "assistant", content: "2" },
        { role: "user", content: "3" },
        { role: "assistant", content: "4" },
        { role: "user", content: "5" },
        { role: "assistant", content: "6" }
      ],
      500
    );

    expect(compacted.some((m) => m.content.includes("compacted"))).toBe(true);
  });
});
