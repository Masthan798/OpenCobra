import type { ProviderId } from "@opencobra/protocol";
import type { ProviderAdapter } from "./types.js";

/**
 * Central registry mapping provider IDs to their `ProviderAdapter` instances.
 */
export class ProviderRegistry {
  private readonly adapters = new Map<ProviderId, ProviderAdapter>();

  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: ProviderId): ProviderAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) {
      throw new Error(`Provider "${id}" is not registered.`);
    }
    return adapter;
  }

  has(id: ProviderId): boolean {
    return this.adapters.has(id);
  }

  list(): ProviderId[] {
    return Array.from(this.adapters.keys());
  }
}
