import readline from "node:readline/promises";
import {
  defaultConfigHome,
  loadCredentials,
  saveApiKey
} from "@opencobra/config";
import { PostgresSessionStore } from "@opencobra/storage";

const DB_CREDENTIAL_KEY = "databaseUrl";

/**
 * Resolves PostgreSQL URL from `~/.opencobra/credentials.json` or `DATABASE_URL`.
 */
export async function resolveDatabaseUrl(
  configHome: string = defaultConfigHome()
): Promise<string | undefined> {
  const { credentials } = await loadCredentials(configHome);
  const stored = credentials?.[DB_CREDENTIAL_KEY];
  if (stored && stored.trim().length > 0) return stored.trim();
  const fromEnv = process.env.DATABASE_URL;
  return fromEnv && fromEnv.trim().length > 0 ? fromEnv.trim() : undefined;
}

/**
 * Opens a `PostgresSessionStore` if a database URL is configured.
 */
export async function openPostgresStore(
  configHome: string = defaultConfigHome()
): Promise<PostgresSessionStore | undefined> {
  const url = await resolveDatabaseUrl(configHome);
  if (!url) return undefined;
  return new PostgresSessionStore(url);
}

/**
 * Handles `opencobra db <set|migrate|status|sessions>`.
 */
export async function runDbCommand(
  args: readonly string[],
  configHome: string = defaultConfigHome()
): Promise<void> {
  const sub = args[0] ?? "status";

  if (sub === "set") {
    let url = args[1];
    if (!url) {
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
      });
      try {
        url = (
          await rl.question(
            "PostgreSQL URL (stored in ~/.opencobra/credentials.json): "
          )
        ).trim();
      } finally {
        rl.close();
      }
    }
    if (!url) {
      process.stderr.write("No PostgreSQL URL provided.\n");
      process.exitCode = 1;
      return;
    }

    await saveApiKey(DB_CREDENTIAL_KEY, url, configHome);
    const store = new PostgresSessionStore(url);
    try {
      await store.ping();
      await store.migrate();
      process.stdout.write(
        "Database URL saved, connection verified, and schema migrated.\n"
      );
    } finally {
      await store.close();
    }
    return;
  }

  const url = await resolveDatabaseUrl(configHome);
  if (!url) {
    process.stderr.write(
      "No PostgreSQL URL configured. Run:\n  opencobra db set postgresql://...\n"
    );
    process.exitCode = 1;
    return;
  }

  const store = new PostgresSessionStore(url);
  try {
    if (sub === "migrate") {
      await store.migrate();
      process.stdout.write("PostgreSQL schema migrated.\n");
      return;
    }
    if (sub === "status") {
      await store.ping();
      const sessions = await store.listSessions(undefined, 5);
      process.stdout.write(
        `PostgreSQL connected. Recent sessions: ${sessions.length}\n`
      );
      return;
    }
    if (sub === "sessions") {
      const sessions = await store.listSessions(undefined, 20);
      if (sessions.length === 0) {
        process.stdout.write("No sessions stored in PostgreSQL yet.\n");
        return;
      }
      for (const s of sessions) {
        process.stdout.write(
          `${s.id} | ${s.provider}/${s.model} | msgs=${s.messageCount} | ${s.workspaceRoot}\n`
        );
      }
      return;
    }

    process.stderr.write(
      `Unknown db subcommand "${sub}". Use: set | migrate | status | sessions\n`
    );
    process.exitCode = 1;
  } finally {
    await store.close();
  }
}
