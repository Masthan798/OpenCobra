import { describe, expect, it } from "vitest";
import {
  McpServerConfigSchema,
  mcpError,
  McpToolDefinitionSchema
} from "../src/types.js";
import {
  McpServerRegistry,
  namespacedToolName,
  sanitizeName,
  splitNamespacedTool
} from "../src/registry.js";
import { McpClient } from "../src/client.js";
import type { McpToolDefinition } from "../src/types.js";

describe("McpServerConfigSchema", () => {
  it("parses a stdio config with defaults", () => {
    const parsed = McpServerConfigSchema.parse({
      name: "local",
      transport: "stdio",
      command: "node",
      args: ["server.js"]
    });
    expect(parsed.enabled).toBe(true);
    expect(parsed.transport).toBe("stdio");
  });

  it("parses an http config", () => {
    const parsed = McpServerConfigSchema.parse({
      name: "remote",
      transport: "http",
      url: "https://example.invalid/mcp",
      enabled: false
    });
    expect(parsed.enabled).toBe(false);
    if (parsed.transport === "http") {
      expect(parsed.url).toBe("https://example.invalid/mcp");
    }
  });

  it("rejects invalid configs", () => {
    expect(() =>
      McpServerConfigSchema.parse({
        name: "",
        transport: "stdio",
        command: "node"
      })
    ).toThrow();
    expect(() =>
      McpServerConfigSchema.parse({
        name: "x",
        transport: "http",
        url: "not a url"
      })
    ).toThrow();
  });
});

describe("namespacing helpers", () => {
  it("sanitizes and namespaces tool names", () => {
    expect(namespacedToolName("fs", "read_file")).toBe("mcp_fs_read_file");
    expect(namespacedToolName("my server!", "tool")).toBe(
      "mcp_my_server__tool"
    );
    expect(sanitizeName("a b/c")).toBe("a_b_c");
  });

  it("round-trips names back into parts", () => {
    const parts = splitNamespacedTool("mcp_fs_read_file");
    expect(parts.serverName).toBe("fs");
    expect(parts.toolName).toBe("read_file");
  });
});

describe("McpServerRegistry aggregation", () => {
  it("bridges discovered tools into OpenCobra-shaped definitions", async () => {
    const registry = new McpServerRegistry();
    const tool: McpToolDefinition = McpToolDefinitionSchema.parse({
      name: "echo",
      description: "Echoes input",
      inputSchema: { type: "object", properties: {} }
    });
    const bridged = registry.bridgeTool("fs", {} as McpClient, tool);
    expect(bridged.name).toBe("mcp_fs_echo");
    expect(bridged.description).toBe("Echoes input");
    expect(bridged.riskLevel).toBe("network");
    expect(bridged.jsonSchema).toMatchObject({ type: "object" });
    expect(typeof bridged.execute).toBe("function");
  });

  it("isolates failing servers during discovery", async () => {
    const registry = new McpServerRegistry();
    registry.register({
      name: "broken",
      transport: "stdio",
      command: "definitely-not-a-real-command-xyz",
      args: [],
      enabled: true
    });
    const report = await registry.connectAndDiscover();
    expect(report.connected).toEqual([]);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]?.serverName).toBe("broken");
    expect(report.tools).toEqual([]);
    await registry.closeAll();
  });

  it("register/list/unregister manage server lifecycle", async () => {
    const registry = new McpServerRegistry();
    registry.register({
      name: "a",
      transport: "stdio",
      command: "node",
      args: [],
      enabled: false
    });
    registry.register({
      name: "b",
      transport: "http",
      url: "https://example.invalid/mcp"
    });
    expect(registry.listServerNames().sort()).toEqual(["a", "b"]);
    expect(registry.getClient("a")?.serverName).toBe("a");
    await registry.unregister("a");
    expect(registry.listServerNames()).toEqual(["b"]);
    await registry.closeAll();
  });
});

describe("mcpError helper", () => {
  it("builds a structured error result", () => {
    const result = mcpError("MCP_TIMEOUT", "timed out", {
      serverName: "x"
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("MCP_TIMEOUT");
      expect(result.error.serverName).toBe("x");
    }
  });
});
