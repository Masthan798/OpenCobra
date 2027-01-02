import { describe, expect, it } from "vitest";
import {
  decodeJsonRpcMessage,
  encodeJsonRpcMessage,
  isResponseFor,
  makeErrorResponse,
  makeNotification,
  makeRequest,
  makeResponse
} from "../src/jsonrpc.js";
import { redact, describeRedacted } from "../src/redact.js";

describe("jsonrpc framing round-trip", () => {
  it("round-trips a request through encode/decode", () => {
    const request = makeRequest("tools/list", {});
    const decoded = decodeJsonRpcMessage(encodeJsonRpcMessage(request));
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({
      jsonrpc: "2.0",
      method: "tools/list"
    });
    if (decoded && "id" in decoded) {
      expect(request.id).toBe(decoded.id);
    }
  });

  it("round-trips a notification (no id)", () => {
    const notification = makeNotification("notifications/initialized");
    const decoded = decodeJsonRpcMessage(encodeJsonRpcMessage(notification));
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({
      jsonrpc: "2.0",
      method: "notifications/initialized"
    });
    expect(decoded && "id" in decoded).toBe(false);
  });

  it("round-trips success and error responses with id matching", () => {
    const request = makeRequest("tools/call", { name: "echo" });
    const success = makeResponse(request.id, { ok: true });
    expect(isResponseFor(success, request.id)).toBe(true);

    const failure = makeErrorResponse(request.id, -32000, "boom");
    expect(isResponseFor(failure, request.id)).toBe(true);
    expect(isResponseFor(failure, request.id + 1)).toBe(false);

    const decoded = decodeJsonRpcMessage(encodeJsonRpcMessage(failure));
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({
      jsonrpc: "2.0",
      error: { code: -32000, message: "boom" }
    });
  });

  it("rejects invalid payloads", () => {
    expect(decodeJsonRpcMessage("not json")).toBeNull();
    expect(decodeJsonRpcMessage('{"jsonrpc":"1.0","method":"x"}')).toBeNull();
    expect(decodeJsonRpcMessage('{"jsonrpc":"2.0"}')).toBeNull();
  });
});

describe("redact", () => {
  it("redacts sensitive keys recursively without mutating input", () => {
    const input = {
      apiKey: "sk-secret",
      headers: { Authorization: "Bearer tok" },
      nested: [{ password: "hunter2", safe: "visible" }]
    };
    const output = redact(input);
    expect(output.apiKey).toBe("[REDACTED]");
    expect(output.headers.Authorization).toBe("[REDACTED]");
    expect(output.nested[0]?.password).toBe("[REDACTED]");
    expect(output.nested[0]?.safe).toBe("visible");
    expect(input.apiKey).toBe("sk-secret");
  });

  it("describeRedacted never leaks secrets", () => {
    const text = describeRedacted({ token: "abc", name: "server" });
    expect(text).not.toContain("abc");
    expect(text).toContain("[REDACTED]");
    expect(text).toContain("server");
  });
});
