import type { ChatMessage } from "@opencobra/providers";

const DEFAULT_MAX_CHARS = 120_000;
const PRESERVE_RECENT_MESSAGES = 6;

/**
 * Estimates total character footprint of a message array.
 */
export function estimateMessageChars(messages: readonly ChatMessage[]): number {
  return messages.reduce((sum, msg) => sum + msg.content.length, 0);
}

/**
 * Compacts older tool outputs and turns when conversation history exceeds
 * `maxChars`, while preserving the system prompt and the most recent messages.
 */
export function compactMessages(
  messages: readonly ChatMessage[],
  maxChars: number = DEFAULT_MAX_CHARS
): ChatMessage[] {
  if (estimateMessageChars(messages) <= maxChars) {
    return [...messages];
  }

  const systemMessages = messages.filter((m) => m.role === "system");
  const nonSystem = messages.filter((m) => m.role !== "system");

  if (nonSystem.length <= PRESERVE_RECENT_MESSAGES) {
    return [...messages];
  }

  const cutoff = nonSystem.length - PRESERVE_RECENT_MESSAGES;
  const older = nonSystem.slice(0, cutoff);
  const recent = nonSystem.slice(cutoff);

  const compactedOlder = older.map((msg) => {
    if (msg.role === "tool" && msg.content.length > 400) {
      return {
        ...msg,
        content: `${msg.content.slice(0, 200)}\n...[compacted earlier tool output]`
      };
    }
    return msg;
  });

  const result = [...systemMessages, ...compactedOlder, ...recent];
  if (estimateMessageChars(result) <= maxChars) {
    return result;
  }

  const summaryNote: ChatMessage = {
    role: "user",
    content: `[Context compacted: ${older.length} earlier messages summarized to stay within context budget.]`
  };
  return [...systemMessages, summaryNote, ...recent];
}
