import { buildApp } from "./app";
import { loadConfig } from "./config";
import { runJobTick } from "./services/jobs";

const config = loadConfig();
const built = await buildApp({ config, runMigrationsOnStart: false });

try {
  await built.app.listen({ port: config.port, host: config.host });
  console.log(`Lume API ouvindo em http://${config.host}:${config.port} (db=${built.ctx.db.kind})`);
} catch (error) {
  console.error("Falha ao iniciar servidor", error);
  process.exit(1);
}

let workerTimer: NodeJS.Timeout | null = null;
if (process.env.LUME_WORKER_ENABLED !== "0") {
  let running = false;
  workerTimer = setInterval(
    () => {
      if (running) return;
      running = true;
      runJobTick(built.ctx)
        .catch((error) => built.app.log.error({ err: error }, "job_tick_failed"))
        .finally(() => {
          running = false;
        });
    },
    Number(process.env.LUME_WORKER_INTERVAL_MS ?? 5000),
  );
  workerTimer.unref?.();
}

const shutdown = async (signal: string) => {
  if (workerTimer) clearInterval(workerTimer);
  console.log(`Recebido ${signal}; encerrando graciosamente`);
  await built.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
