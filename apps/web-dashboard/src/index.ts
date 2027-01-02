import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";

// Resolve `public/` whether this module runs from `src/` (vitest) or
// `dist/` (built output): walk up until a `public` sibling directory exists.
function resolvePublicDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 3; i += 1) {
    const candidate = path.join(dir, "public");
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "public");
}

const publicDir = resolvePublicDir();

/**
 * Builds the dashboard static-file server (no listener started).
 *
 * Serves `public/` (vanilla JS SPA) at `/` and proxies nothing — the SPA
 * expects the API server (or a reverse proxy) to expose `/health`,
 * `/sessions` and `/ws` on the same origin.
 */
export function buildStaticApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  void app.register(fastifyStatic, { root: publicDir });
  return app;
}

/**
 * Entry point: serve the dashboard on `PORT` (default 4173).
 * Side-effect free on import so tests can use `buildStaticApp` directly.
 */
export async function main(): Promise<void> {
  const app = buildStaticApp();
  const port = Number.parseInt(process.env.PORT ?? "4173", 10);
  await app.listen({ port, host: "0.0.0.0" });
  process.stdout.write(`web-dashboard listening on port ${port}\n`);
}

if (process.argv[1]?.includes("web-dashboard")) {
  void main();
}
