import { defaultConfigHome } from "@opencobra/config";
import { fetchProviderModels } from "@opencobra/providers";
import { discoverSkills } from "@opencobra/skills";
import { openPostgresStore } from "./db-cmd.js";
import { resolveProviderFromStore } from "./provider-cmd.js";

/**
 * Runs `opencobra doctor` to verify Node, workspace skills, provider API, and PostgreSQL.
 */
export async function runDoctorCommand(
  workspaceRoot: string,
  configHome: string = defaultConfigHome()
): Promise<void> {
  process.stdout.write("OpenCobra Doctor\n");
  process.stdout.write(`  Node.js:      ${process.version} (${process.platform}/${process.arch})\n`);
  process.stdout.write(`  Workspace:    ${workspaceRoot}\n`);
  process.stdout.write(`  Config home:  ${configHome}\n`);

  const skills = await discoverSkills(workspaceRoot).catch(() => []);
  process.stdout.write(`  Skills found: ${skills.length}\n`);

  const resolved = await resolveProviderFromStore(
    undefined,
    undefined,
    undefined,
    configHome
  );
  process.stdout.write(
    `  Provider:     ${resolved.displayName} (${resolved.baseUrl}) | model=${resolved.model}\n`
  );

  try {
    const models = await fetchProviderModels(resolved.baseUrl, resolved.apiKey);
    process.stdout.write(`  Provider API: OK (${models.length} model(s) reachable)\n`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stdout.write(`  Provider API: ERROR (${msg})\n`);
  }

  const pg = await openPostgresStore(configHome).catch(() => undefined);
  if (!pg) {
    process.stdout.write("  PostgreSQL:   not configured (run `opencobra db set`)\n");
  } else {
    try {
      await pg.ping();
      await pg.migrate();
      process.stdout.write("  PostgreSQL:   OK (connected & migrated)\n");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stdout.write(`  PostgreSQL:   ERROR (${msg})\n`);
    } finally {
      await pg.close();
    }
  }
}
