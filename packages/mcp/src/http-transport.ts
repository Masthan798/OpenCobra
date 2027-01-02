import {
  encodeJsonRpcMessage,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse
} from "./jsonrpc.js";
import { jsonRpcErrorToMcpError } from "./transport.js";
import type { HttpTransportConfig, McpResult } from "./types.js";
import type { McpTransport, McpTransportEvent } from "./transport.js";

/**
 * Streamable HTTP / SSE transport for remote MCP servers, using global
 * `fetch`. Server->client messages arrive on a long-lived SSE-style stream
 * (`text/event-stream`), while client->server requests are POSTed.
 */
export class HttpTransport implements McpTransport {
  private nextId = 1;
  private started = false;
  private abort: AbortController | null = null;
  private sessionHeader: string | null = null;
  private handlers: Array<(event: McpTransportEvent) => void> = [];

  /**
   * @param config The http/sse portion of the server config (url/headers).
   */
  constructor(private readonly config: HttpTransportConfig) {}

  async start(): Promise<McpResult<null>> {
    if (this.started) {
      return { ok: true, value: null };
    }
    this.started = true;
    this.abort = new AbortController();
    return { ok: true, value: null };
  }

  async request(
    message: JsonRpcRequest,
    timeoutMs: number
  ): Promise<McpResult<JsonRpcResponse>> {
    if (!this.started || !this.abort) {
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: "Transport is not started"
        }
      };
    }
    const id = this.nextId++;
    const wire: JsonRpcRequest = { ...message, id };
    const timer = new AbortController();
    const timeout = setTimeout(() => timer.abort(), timeoutMs);
    const signal = AbortSignal.any
      ? AbortSignal.any([this.abort.signal, timer.signal])
      : this.abort.signal;
    try {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(this.config.headers ?? {})
      };
      if (this.sessionHeader) {
        headers["mcp-session-id"] = this.sessionHeader;
      }
      const response = await fetch(this.config.url, {
        method: "POST",
        headers,
        body: encodeJsonRpcMessage(wire).trim(),
        signal
      });
      const sessionId = response.headers.get("mcp-session-id");
      if (sessionId) {
        this.sessionHeader = sessionId;
      }
      if (!response.ok) {
        return {
          ok: false,
          error: {
            code: "MCP_TRANSPORT_ERROR",
            message: `HTTP ${response.status} from MCP endpoint`
          }
        };
      }
      // The response may be a single JSON object or an SSE stream whose
      // first event carries the response for our request id.
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/event-stream")) {
        return await this.readFirstEventFor(id, response);
      }
      const bodyText = await response.text();
      const payload = JSON.parse(bodyText) as JsonRpcResponse;
      if ("error" in payload) {
        return { ok: false, error: jsonRpcErrorToMcpError(payload) };
      }
      return { ok: true, value: payload };
    } catch (err) {
      if (timer.signal.aborted) {
        return {
          ok: false,
          error: {
            code: "MCP_TIMEOUT",
            message: `Request "${message.method}" timed out after ${timeoutMs}ms`
          }
        };
      }
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: errMessage(err)
        }
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async notify(message: JsonRpcNotification): Promise<McpResult<null>> {
    if (!this.started || !this.abort) {
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: "Transport is not started"
        }
      };
    }
    try {
      const headers: Record<string, string> = {
        "content-type": "application/json",
        ...(this.config.headers ?? {})
      };
      if (this.sessionHeader) {
        headers["mcp-session-id"] = this.sessionHeader;
      }
      const response = await fetch(this.config.url, {
        method: "POST",
        headers,
        body: encodeJsonRpcMessage(message).trim(),
        signal: this.abort.signal
      });
      if (!response.ok) {
        return {
          ok: false,
          error: {
            code: "MCP_TRANSPORT_ERROR",
            message: `HTTP ${response.status} from MCP endpoint`
          }
        };
      }
      return { ok: true, value: null };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: errMessage(err)
        }
      };
    }
  }

  async close(): Promise<null> {
    this.started = false;
    this.abort?.abort();
    this.abort = null;
    this.emit({ kind: "close" });
    return null;
  }

  onEvent(handler: (event: McpTransportEvent) => void): void {
    this.handlers.push(handler);
  }

  /**
   * Reads an SSE-style response stream until the first `data:` event whose
   * JSON-RPC id matches, resolving the request.
   */
  private async readFirstEventFor(
    id: number,
    response: Response
  ): Promise<McpResult<JsonRpcResponse>> {
    if (!response.body) {
      return {
        ok: false,
        error: {
          code: "MCP_TRANSPORT_ERROR",
          message: "SSE response has no body"
        }
      };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const event = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const data = parseSseData(event);
          if (data !== null) {
            const payload = data as JsonRpcResponse;
            if ("id" in payload && payload.id === id) {
              if ("error" in payload) {
                return { ok: false, error: jsonRpcErrorToMcpError(payload) };
              }
              return { ok: true, value: payload };
            }
            // Other ids: surface server-initiated traffic to listeners.
            if (!("result" in payload) && "method" in payload) {
              this.emit({
                kind: "notification",
                method: (payload as unknown as { method: string }).method
              });
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      return {
        ok: false,
        error: {
          code: "MCP_TIMEOUT",
          message: "SSE stream ended before a matching response arrived"
        }
      };
    } finally {
      reader.releaseLock();
    }
  }

  private emit(event: McpTransportEvent): void {
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}

/**
 * Builds an HttpTransport from an http/sse server config.
 */
export function httpTransportFromConfig(config: HttpTransportConfig): HttpTransport {
  return new HttpTransport(config);
}

/** Extracts concatenated `data:` lines from one SSE event block. */
function parseSseData(block: string): unknown {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (data.length === 0) {
    return null;
  }
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return null;
  }
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
