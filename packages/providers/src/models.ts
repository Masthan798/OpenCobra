import { ProviderError } from "./types.js";

/**
 * Metadata for a model returned by an OpenAI-compatible `/models` endpoint.
 */
export interface RemoteModelInfo {
  id: string;
  ownedBy?: string;
  created?: number;
}

/**
 * Fetches available models from an OpenAI-compatible `GET <baseUrl>/models` endpoint.
 */
export async function fetchProviderModels(
  baseUrl: string,
  apiKey?: string,
  signal?: AbortSignal
): Promise<RemoteModelInfo[]> {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  let response: Response;
  try {
    response = await fetch(`${cleanBase}/models`, {
      method: "GET",
      headers,
      ...(signal ? { signal } : {})
    });
  } catch (err) {
    throw new ProviderError(
      `Failed to connect to ${cleanBase}/models: ${err instanceof Error ? err.message : String(err)}`,
      "NETWORK_ERROR",
      true
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError(
        `Authentication failed (${response.status}) fetching models.`,
        "AUTH_ERROR",
        false,
        response.status
      );
    }
    throw new ProviderError(
      `HTTP ${response.status} fetching models: ${text}`,
      "PROVIDER_ERROR",
      response.status >= 500,
      response.status
    );
  }

  const json = (await response.json()) as {
    data?: Array<{ id?: unknown; owned_by?: unknown; created?: unknown }>;
  };

  const rawList = Array.isArray(json.data) ? json.data : [];
  const models: RemoteModelInfo[] = [];

  for (const item of rawList) {
    if (typeof item.id !== "string" || !item.id.trim()) continue;
    models.push({
      id: item.id,
      ...(typeof item.owned_by === "string" && item.owned_by.trim()
        ? { ownedBy: item.owned_by.trim() }
        : {}),
      ...(typeof item.created === "number" ? { created: item.created } : {})
    });
  }

  return models.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Groups models by their upstream owner/vendor (using `id` prefix like
 * `anthropic/claude-sonnet-4` or `ownedBy` metadata) for clear display.
 */
export function groupModelsByOwner(
  models: readonly RemoteModelInfo[]
): Map<string, RemoteModelInfo[]> {
  const groups = new Map<string, RemoteModelInfo[]>();

  for (const model of models) {
    const slashIdx = model.id.indexOf("/");
    const prefix = slashIdx > 0 ? model.id.slice(0, slashIdx) : undefined;
    const owner =
      prefix ??
      (model.ownedBy && model.ownedBy !== "system" ? model.ownedBy : undefined) ??
      "other";

    const bucket = groups.get(owner);
    if (bucket) {
      bucket.push(model);
    } else {
      groups.set(owner, [model]);
    }
  }

  return new Map(
    Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b))
  );
}
