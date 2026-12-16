import fs from "node:fs";
import path from "node:path";
import type { DbClient } from "./client";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export async function runMigrations(db: DbClient, migrationsDir: string): Promise<MigrationResult> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => /^\d+_.*\.sql$/.test(file) && !file.endsWith(".down.sql"))
    .sort();
  const existing = await db.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version");
  const appliedSet = new Set(existing.rows.map((row) => row.version));
  const applied: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    if (appliedSet.has(file)) {
      skipped.push(file);
      continue;
    }
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
    });
    applied.push(file);
  }
  return { applied, skipped };
}

/** Reverts the latest applied migration using its `.down.sql` companion (reversibility requirement). */
export async function rollbackLatestMigration(db: DbClient, migrationsDir: string): Promise<string | null> {
  const existing = await db.query<{ version: string }>(
    "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1",
  );
  const version = existing.rows[0]?.version;
  if (!version) return null;
  const downFile = path.join(migrationsDir, version.replace(/\.sql$/, ".down.sql"));
  if (!fs.existsSync(downFile)) throw new Error(`Migration ${version} não possui arquivo de rollback`);
  const sql = fs.readFileSync(downFile, "utf8");
  await db.transaction(async (tx) => {
    await tx.exec(sql);
    await tx.query("DELETE FROM schema_migrations WHERE version = $1", [version]);
  });
  return version;
}
