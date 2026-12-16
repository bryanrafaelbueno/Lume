import { buildApp } from "./app";
import { loadConfig } from "./config";

const config = loadConfig();
const built = await buildApp({ config, runMigrationsOnStart: false });

try {
  await built.app.listen({ port: config.port, host: config.host });
  console.log(`Lume API ouvindo em http://${config.host}:${config.port} (db=${built.ctx.db.kind})`);
} catch (error) {
  console.error("Falha ao iniciar servidor", error);
  process.exit(1);
}

const shutdown = async (signal: string) => {
  console.log(`Recebido ${signal}; encerrando graciosamente`);
  await built.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
