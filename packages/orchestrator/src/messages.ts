import {
  AgentMessageSchema,
  OrchestratorError,
  type AgentMessage,
  type AgentMessageKind
} from "./types.js";

/** Callback invoked when a message is published to a subscriber. */
export type MessageHandler = (message: AgentMessage) => void;

/**
 * In-memory pub/sub bus for typed, schema-validated AgentMessages.
 * Supports point-to-point (`toAgent` = agent id) and `broadcast` delivery,
 * plus an append-only history with filtering.
 */
export class MessageBus {
  private readonly handlers = new Map<string, Set<MessageHandler>>();
  private readonly history: AgentMessage[] = [];
  private counter = 0;

  /**
   * Subscribe to messages addressed to `agentId` (or all messages when
   * subscribing as `"broadcast"`).
   */
  subscribe(agentId: string, handler: MessageHandler): () => void {
    const set = this.handlers.get(agentId) ?? new Set<MessageHandler>();
    set.add(handler);
    this.handlers.set(agentId, set);
    return () => {
      this.handlers.get(agentId)?.delete(handler);
    };
  }

  /**
   * Validate and publish a message. Returns the stored message.
   * Delivery: broadcast goes to all subscribers except the sender;
   * direct messages go only to the `toAgent` subscriber.
   */
  publish(input: Omit<AgentMessage, "id" | "timestamp">): AgentMessage {
    const message: AgentMessage = {
      ...input,
      id: this.nextId(),
      timestamp: new Date().toISOString()
    };
    const parsed = AgentMessageSchema.parse(message);
    this.history.push(parsed);

    if (parsed.toAgent === "broadcast") {
      for (const [agentId, handlers] of this.handlers) {
        if (agentId === parsed.fromAgent) continue;
        for (const handler of handlers) handler(parsed);
      }
    } else {
      for (const handler of this.handlers.get(parsed.toAgent) ?? []) {
        handler(parsed);
      }
    }
    return parsed;
  }

  /**
   * Query history: filter by kind, sender, recipient and/or taskId.
   * Returns messages in publication order.
   */
  query(filter: {
    kind?: AgentMessageKind;
    fromAgent?: string;
    toAgent?: string;
    taskId?: string;
  } = {}): AgentMessage[] {
    return this.history.filter(
      (message) =>
        (filter.kind === undefined || message.kind === filter.kind) &&
        (filter.fromAgent === undefined || message.fromAgent === filter.fromAgent) &&
        (filter.toAgent === undefined || message.toAgent === filter.toAgent) &&
        (filter.taskId === undefined || message.taskId === filter.taskId)
    );
  }

  /** Total number of published messages. */
  size(): number {
    return this.history.length;
  }

  private nextId(): string {
    this.counter += 1;
    return `msg-${this.counter.toString().padStart(6, "0")}`;
  }
}

/**
 * Validate a raw object as an AgentMessage; throws a structured
 * `invalid_message` error on failure instead of a raw Zod error.
 */
export function validateMessage(raw: unknown): AgentMessage {
  const result = AgentMessageSchema.safeParse(raw);
  if (!result.success) {
    throw new OrchestratorError(
      "invalid_message",
      `Invalid agent message: ${result.error.message}`
    );
  }
  return result.data;
}
