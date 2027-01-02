/**
 * Keys whose values must never appear in logs, error messages, or debug output.
 */
const SENSITIVE_KEY_PATTERN =
  /(api[-_]?key|authorization|token|secret|password|credential|cookie)/i;

/**
 * Redacts values of sensitive keys in a flat or nested record, replacing them
 * with `[REDACTED]`. Never mutates the input.
 */
export function redact<T>(value: T): T {
  return redactValue(value, 0) as T;
}

const MAX_REDACT_DEPTH = 8;

function redactValue(value: unknown, depth: number): unknown {
  if (depth > MAX_REDACT_DEPTH) {
    return "[MAX_DEPTH]";
  }
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(
      value as Record<string, unknown>
    )) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? "[REDACTED]"
        : redactValue(item, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Redacts env/headers before embedding them in a human-readable description
 * such as an error message. Returns a compact JSON string.
 */
export function describeRedacted(value: unknown): string {
  return JSON.stringify(redact(value));
}
