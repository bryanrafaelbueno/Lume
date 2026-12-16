import { loadConfig } from "../config";
import { createDbClient } from "./client";
import { runMigrations } from "./migrator";

const config = loadConfig();
const db = await createDbClient({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
try {
  const result = await runMigrations(db, config.migrationsDir);
  console.log(JSON.stringify({ kind: db.kind, applied: result.applied, skipped: result.skipped }));
} finally {
  await db.close();
}
